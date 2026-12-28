//go:build windows

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"github.com/winfsp/cgofuse/fuse"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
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
func lock(root string) (func(), error) { return lockFile(filepath.Join(root, "instance.lock")) }
func lockFile(name string) (func(), error) {
	p, e := syscall.UTF16PtrFromString(name)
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
	return mountDrive(root, letter, false)
}

func mountDrive(root, letter string, requireConfig bool) error {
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
	if requireConfig && c.Repo == "" {
		return errors.New("Ổ này đã được gỡ. Hãy chọn một ổ đã lưu.")
	}
	if requireConfig {
		letter = c.Letter
	}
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
	case "mount", "mount-saved":
		e := mountDrive(root, letter, action == "mount-saved")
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
		cmd := exec.Command(exe, "mount-saved")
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
	case "forget":
		var expected config
		if err := json.NewDecoder(os.Stdin).Decode(&expected); err != nil {
			return errors.New("Hãy chọn lại ổ cần gỡ.")
		}
		return forgetMount(root, expected, clearMountStartup)
	case "recover", "connect":
		unlock, e := lock(root)
		if e != nil {
			return errors.New("Hãy chờ đồng bộ xong rồi chọn Tắt ổ trước khi thay đổi cấu hình.")
		}
		defer unlock()
		if action == "recover" {
			return backupPending(root)
		}
		base := root
		if os.Getenv("CLOUDNEST_MOUNT_ID") != "" {
			base = filepath.Dir(filepath.Dir(root))
		}
		return connectRepoWithSave(root, requireFreeLetter, func(c config) error { return saveAssignment(base, root, c) })
	default:
		return errors.New("Lệnh không hợp lệ")
	}
}

var slotID = regexp.MustCompile("^[a-f0-9]{32}$")

func forgetMount(root string, expected config, clearStartup func() error) error {
	unlock, err := lock(root)
	if err != nil {
		return errors.New("Hãy chọn Tắt ổ, chờ đồng bộ kết thúc rồi gỡ ổ.")
	}
	defer unlock()
	c, err := readConfig(root)
	if err != nil {
		return err
	}
	if c.Repo == "" || c != expected {
		return errors.New("Cấu hình ổ đã thay đổi. Hãy mở lại danh sách ổ.")
	}
	if err = checkSynced(root, c); err != nil {
		return err
	}
	if err = clearStartup(); err != nil {
		return errors.New("Chưa tắt được tự khởi động. Hãy kiểm tra quyền Windows rồi gỡ lại.")
	}
	return os.Remove(filepath.Join(root, "repo.json"))
}

func clearMountStartup() error {
	keyPath, _ := syscall.UTF16PtrFromString(`Software\Microsoft\Windows\CurrentVersion\Run`)
	var key syscall.Handle
	err := syscall.RegOpenKeyEx(syscall.HKEY_CURRENT_USER, keyPath, 0, syscall.KEY_SET_VALUE, &key)
	if err == syscall.ERROR_FILE_NOT_FOUND {
		return nil
	}
	if err != nil {
		return err
	}
	defer syscall.RegCloseKey(key)
	name := "CloudNest Unified"
	if id := os.Getenv("CLOUDNEST_MOUNT_ID"); id != "" {
		name += " " + id
	}
	value, _ := syscall.UTF16PtrFromString(name)
	code, _, _ := syscall.NewLazyDLL("advapi32.dll").NewProc("RegDeleteValueW").Call(uintptr(key), uintptr(unsafe.Pointer(value)))
	if code != 0 && syscall.Errno(code) != syscall.ERROR_FILE_NOT_FOUND {
		return syscall.Errno(code)
	}
	return nil
}

func slotRoot(base, id string) (string, error) {
	if id == "" {
		return base, nil
	}
	if !slotID.MatchString(id) {
		return "", errors.New("Mã ổ đã lưu không hợp lệ.")
	}
	return filepath.Join(base, "mounts", id), nil
}

// Serialize local assignments, including stopped drives whose letters are reserved for startup.
func saveAssignment(base, root string, c config) error {
	release, err := lockFile(filepath.Join(base, "assignments.lock"))
	if err != nil {
		return errors.New("Một cửa sổ khác đang lưu ổ. Hãy thử lại.")
	}
	defer release()
	roots := []string{base}
	dirs, err := os.ReadDir(filepath.Join(base, "mounts"))
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	for _, d := range dirs {
		if d.IsDir() && slotID.MatchString(d.Name()) {
			roots = append(roots, filepath.Join(base, "mounts", d.Name()))
		}
	}
	for _, other := range roots {
		if strings.EqualFold(root, other) {
			continue
		}
		old, err := readConfig(other)
		if err != nil {
			return err
		}
		if old.Repo == "" {
			continue
		}
		if old.Letter == c.Letter {
			return fmt.Errorf("Ký tự %s đã dành cho một ổ khác. Hãy chọn ký tự còn trống.", c.Letter)
		}
		if old.ID == c.ID && old.Branch == c.Branch {
			return fmt.Errorf("Nhánh này đã được cấu hình tại ổ %s. Hãy chọn ổ đó hoặc chọn nhánh khác.", old.Letter)
		}
	}
	return putJSON(filepath.Join(root, "repo.json"), c)
}
func main() {
	root := filepath.Join(os.Getenv("LOCALAPPDATA"), "CloudNest Unified")
	root, err := slotRoot(root, os.Getenv("CLOUDNEST_MOUNT_ID"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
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
