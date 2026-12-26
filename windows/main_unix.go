//go:build linux || darwin

package main

import (
	"errors"
	"fmt"
	"github.com/winfsp/cgofuse/fuse"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
)

func space(p string) (uint64, uint64) {
	var s syscall.Statfs_t
	if syscall.Statfs(p, &s) != nil {
		return 0, 0
	}
	return uint64(s.Bavail) * uint64(s.Bsize), uint64(s.Blocks) * uint64(s.Bsize)
}
func unixRun() error {
	if len(os.Args) < 2 {
		return errors.New("cloudnest connect | mount <thư-mục-trống> | status | recover")
	}
	configDir, e := os.UserConfigDir()
	if e != nil {
		return e
	}
	root := filepath.Join(configDir, "CloudNest Unified")
	if e = os.MkdirAll(root, 0700); e != nil {
		return e
	}
	if os.Args[1] == "status" {
		s, e := os.ReadFile(filepath.Join(root, "status.txt"))
		if e == nil {
			fmt.Print(string(s))
		}
		return e
	}
	f, e := os.OpenFile(filepath.Join(root, "instance.lock"), os.O_RDWR|os.O_CREATE, 0600)
	if e != nil {
		return e
	}
	defer f.Close()
	if e = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); e != nil {
		return errors.New("Ổ đang chạy")
	}
	switch os.Args[1] {
	case "connect":
		fmt.Println("Nhập repo và nhánh dữ liệu.")
		return connectRepo(root, nil)
	case "recover":
		return backupPending(root)
	case "mount":
		if len(os.Args) != 3 {
			return errors.New("Chọn một thư mục trống để gắn ổ")
		}
		p, e := filepath.Abs(os.Args[2])
		if e != nil {
			return e
		}
		fi, e := os.Lstat(p)
		if e != nil {
			return e
		}
		if !fi.IsDir() {
			return errors.New("Chọn thư mục gắn ổ")
		}
		files, e := os.ReadDir(p)
		if e != nil {
			return e
		}
		if len(files) != 0 {
			return errors.New("Thư mục gắn ổ phải trống")
		}
		c, e := readConfig(root)
		if e != nil {
			return e
		}
		if c.Repo == "" {
			return errors.New("Chạy cloudnest connect trước")
		}
		d, e := attach(root, c, "")
		if e != nil {
			return e
		}
		host := fuse.NewFileSystemHost(d)
		stop := make(chan os.Signal, 1)
		signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
		defer signal.Stop(stop)
		done := make(chan struct{})
		exited := make(chan struct{})
		go func() {
			defer close(exited)
			ticker := time.NewTicker(10 * time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-done:
					return
				case <-stop:
					host.Unmount()
				case <-ticker.C:
					if e := d.syncRemote(); e != nil {
						status(root, e.Error())
					} else {
						status(root, d.describe())
					}
				}
			}
		}()
		ok := host.Mount(p, []string{"-o", "default_permissions"})
		close(done)
		<-exited
		if !ok {
			return errors.New("FUSE chưa gắn được thư mục")
		}
		if e = d.syncRemote(); e != nil {
			return e
		}
		status(root, "Đã tắt.")
		return nil
	default:
		return errors.New("Lệnh không hợp lệ")
	}
}
func main() {
	if e := unixRun(); e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
