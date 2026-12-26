package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMountedWindows(t *testing.T) {
	if os.Getenv("PCNAS_MOUNT_TEST") != "yes" {
		t.Skip("needs WinFsp")
	}
	root := t.TempDir()
	var free []string
	for _, l := range []string{"X:", "Y:", "W:", "V:", "U:"} {
		if requireFreeLetter(l) == nil {
			free = append(free, l)
		}
	}
	if len(free) < 2 {
		t.Fatal("need two free test letters")
	}
	letter := free[0]
	start := func() chan error {
		r := make(chan error, 1)
		go func() { r <- mount(root, letter) }()
		for i := 0; i < 120; i++ {
			select {
			case e := <-r:
				t.Fatalf("mount: %v", e)
			default:
			}
			out, _ := exec.Command("cmd", "/c", "vol", letter).Output()
			if strings.Contains(string(out), "NAS Demo") {
				return r
			}
			time.Sleep(100 * time.Millisecond)
		}
		t.Fatal("volume not mounted")
		return nil
	}
	stop := func(r chan error) {
		if e := atomic(filepath.Join(root, "stop"), []byte("stop")); e != nil {
			t.Fatal(e)
		}
		select {
		case e := <-r:
			if e != nil {
				t.Fatal(e)
			}
		case <-time.After(20 * time.Second):
			t.Fatal("unmount timeout")
		}
	}
	r := start()
	folder := filepath.Join(letter+"\\", "Thư mục")
	p := filepath.Join(folder, "test.bin")
	if e := os.Mkdir(folder, 0700); e != nil {
		t.Fatal(e)
	}
	b := bytes.Repeat([]byte("drive-test"), 410000)
	if e := os.WriteFile(p, b, 0600); e != nil {
		t.Fatal(e)
	}
	q := filepath.Join(folder, "đã đổi tên.bin")
	if e := os.Rename(p, q); e != nil {
		t.Fatal(e)
	}
	stop(r)
	letter = free[1]
	folder = filepath.Join(letter+"\\", "Thư mục")
	q = filepath.Join(folder, "đã đổi tên.bin")
	t.Logf("remounting same data from %s to %s", free[0], letter)
	r = start()
	if requireFreeLetter(letter) == nil {
		t.Fatal("mounted drive was offered as free")
	}
	got, e := os.ReadFile(q)
	if e != nil || !bytes.Equal(got, b) {
		t.Fatalf("read after remount: %v (%d)", e, len(got))
	}
	if e = os.Remove(q); e != nil {
		t.Fatal(e)
	}
	if e = os.Remove(folder); e != nil {
		t.Fatal(e)
	}
	stop(r)
}
