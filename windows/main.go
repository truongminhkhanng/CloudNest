//go:build windows

package main

import (
	"errors"
	"fmt"
	"github.com/winfsp/cgofuse/fuse"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"
)

var kernel = syscall.NewLazyDLL("kernel32.dll")

func requireFreeLetter(letter string) error {
	if len(letter) != 2 || letter[0] < 'D' || letter[0] > 'Z' || letter[1] != ':' {
		return errors.New("Chọn ký tự ổ từ D đến Z")
	}
	mask, _, err := kernel.NewProc("GetLogicalDrives").Call()
	if mask == 0 {
		return fmt.Errorf("Chưa đọc được danh sách ổ Windows: %w", err)
	}
	if mask&(1<<(letter[0]-'A')) != 0 {
		return fmt.Errorf("Windows đang dùng %s. Hãy chọn ký tự ổ còn trống.", letter)
	}
	return nil
}

func space(p string) (free, total uint64) {
	ptr, e := syscall.UTF16PtrFromString(p)
	if e == nil {
		kernel.NewProc("GetDiskFreeSpaceExW").Call(uintptr(unsafe.Pointer(ptr)), uintptr(unsafe.Pointer(&free)), uintptr(unsafe.Pointer(&total)), 0)
	}
	return
}
func lock(root string) (func(), error) {
	p, e := syscall.UTF16PtrFromString(filepath.Join(root, "instance.lock"))
	if e != nil {
		return nil, e
	}
	h, e := syscall.CreateFile(p, syscall.GENERIC_READ|syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_ALWAYS, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if e != nil {
		return nil, e
	}
	return func() { syscall.CloseHandle(h) }, nil
}

func mount(root, letter string) error {
	unlock, e := lock(root)
	if e != nil {
		return fmt.Errorf("Ổ đang chạy hoặc chưa thể khóa phiên: %w", e)
	}
	defer unlock()
	stop := filepath.Join(root, "stop")
	os.Remove(stop)
	var d *drive
	c, e := readConfig(root)
	if e != nil {
		return e
	}
	label := "NAS Demo"
	if c.Repo != "" {
		label = "GitHub NAS"
	}
	for {
		if _, e := os.Stat(stop); e == nil {
			status(root, "Đã tắt.")
			return nil
		}
		if e := requireFreeLetter(letter); e != nil {
			return e
		}
		d, e = attach(root, c, letter)
		if e == nil {
			break
		}
		if c.Repo == "" {
			return e
		}
		status(root, "Đang chờ kết nối. "+e.Error())
		for i := 0; i < 30; i++ {
			if _, e := os.Stat(stop); e == nil {
				status(root, "Đã tắt.")
				return nil
			}
			time.Sleep(time.Second)
		}
	}
	host := fuse.NewFileSystemHost(d)
	host.SetCapCaseInsensitive(true)
	host.SetCapReaddirPlus(true)
	done := make(chan struct{})
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		tick := time.NewTicker(time.Second)
		defer tick.Stop()
		step := 0
		for {
			select {
			case <-done:
				return
			case <-tick.C:
				if _, err := os.Stat(stop); err == nil {
					if host.Unmount() {
						return
					}
					continue
				}
				step++
				if step == 1 || step%10 == 0 {
					if err := d.syncRemote(); err != nil {
						status(root, label+" — "+err.Error())
					} else {
						status(root, label+" "+letter+" — "+d.describe())
					}
				}
			}
		}
	}()
	ok := host.Mount(letter, []string{"-o", "volname=" + label, "-o", "FileSystemName=PCNAS", "-o", "uid=-1,gid=-1"})
	close(done)
	<-finished
	if !ok {
		return errors.New("WinFsp không gắn được ổ. Kiểm tra ký tự ổ và driver.")
	}
	if err := d.syncRemote(); err != nil {
		status(root, "Đã tắt. Bản chờ gửi được giữ lại. "+err.Error())
	} else {
		status(root, "Đã tắt. "+d.describe())
	}
	return nil
}
func run(root, letter, action string) error {
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	switch action {
	case "branches", "branches-saved", "branch-kind", "create-branch":
		return branchCommand(action)
	case "mount":
		e := mount(root, letter)
		if e != nil {
			status(root, e.Error())
		}
		return e
	case "start":
		c, e := readConfig(root)
		if e != nil {
			return e
		}
		if c.Repo == "" {
			return errors.New("Hãy kết nối repo trước khi bật ổ")
		}
		if unlock, e := lock(root); e != nil {
			fmt.Println("Tiến trình gắn ổ đang chạy.")
			return nil
		} else {
			unlock()
		}
		if e := requireFreeLetter(letter); e != nil {
			return e
		}
		exe, e := os.Executable()
		if e != nil {
			return e
		}
		cmd := exec.Command(exe, "mount")
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
		if e = cmd.Start(); e != nil {
			return e
		}
		cmd.Process.Release()
		for i := 0; i < 50; i++ {
			if _, e := os.Stat(letter + "\\"); e == nil {
				fmt.Println("Ổ đã sẵn sàng:", letter)
				return nil
			}
			time.Sleep(100 * time.Millisecond)
		}
		if unlock, e := lock(root); e == nil {
			unlock()
			b, _ := os.ReadFile(filepath.Join(root, "status.txt"))
			return fmt.Errorf("Chưa gắn được ổ. %s", b)
		}
		return run(root, letter, "status")
	case "stop":
		if unlock, e := lock(root); e == nil {
			unlock()
			fmt.Println("Ổ đã tắt.")
			return nil
		}
		if e := atomic(filepath.Join(root, "stop"), []byte("stop")); e != nil {
			return e
		}
		for i := 0; i < 150; i++ {
			if unlock, e := lock(root); e == nil {
				unlock()
				return run(root, letter, "status")
			}
			time.Sleep(200 * time.Millisecond)
		}
		fmt.Println("Đang tắt sau khi hoàn tất thao tác hiện tại.")
		return nil
	case "status":
		b, e := os.ReadFile(filepath.Join(root, "status.txt"))
		if e == nil {
			fmt.Print(string(b))
		}
		if unlock, e := lock(root); e == nil {
			unlock()
			fmt.Println("Tiến trình đang tắt.")
		} else {
			fmt.Println("Tiến trình đang chạy.")
		}
		return nil
	case "recover", "connect":
		unlock, e := lock(root)
		if e != nil {
			return errors.New("Hãy chờ đồng bộ xong rồi chọn Tắt ổ trước khi thay đổi cấu hình.")
		}
		defer unlock()
		if action == "recover" {
			return backupPending(root)
		}
		return connectRepo(root, requireFreeLetter)
	default:
		return errors.New("Lệnh không hợp lệ")
	}
}
func main() {
	root := filepath.Join(os.Getenv("LOCALAPPDATA"), "CloudNest Unified")
	letter := "U:"
	if c, e := readConfig(root); e == nil && len(c.Letter) == 2 {
		letter = c.Letter
	}
	action := "status"
	if len(os.Args) > 1 {
		action = os.Args[1]
	}
	if e := run(root, letter, action); e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
