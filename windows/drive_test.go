package main

import (
	"bytes"
	"errors"
	"github.com/winfsp/cgofuse/fuse"
	"os"
	"path/filepath"
	"testing"
)

type counted struct {
	demo
	reads   int
	offline bool
}

func (c *counted) blob(id string) ([]byte, error) { c.reads++; return c.demo.blob(id) }
func (c *counted) publish(base string, cat catalog, blobs map[string]string) (string, error) {
	if c.offline {
		return "", errors.New("offline")
	}
	return c.demo.publish(base, cat, blobs)
}
func TestLazyRecovery(t *testing.T) {
	remote := &counted{demo: demo{t.TempDir()}}
	r := t.TempDir()
	d, e := startDrive(r, remote)
	if e != nil {
		t.Fatal(e)
	}
	data := bytes.Repeat([]byte{91}, partSize+123)
	if d.Mkdir("/Thử", 0) != 0 || d.Mknod("/Thử/file", 0, 0) != 0 || d.Write("/Thử/file", data, 0, 0) != len(data) {
		t.Fatal("write")
	}
	remote.offline = true
	if d.syncRemote() == nil {
		t.Fatal("offline")
	}
	d, e = startDrive(r, remote)
	if e != nil {
		t.Fatal(e)
	}
	remote.offline = false
	if e = d.syncRemote(); e != nil {
		t.Fatal(e)
	}
	if files, _ := os.ReadDir(filepath.Join(r, "pending")); len(files) != 0 {
		t.Fatal("pending cleanup")
	}
	fresh, e := startDrive(t.TempDir(), remote)
	if e != nil {
		t.Fatal(e)
	}
	if fresh.Readdir("/thử", func(_ string, _ *fuse.Stat_t, _ int64) bool { return true }, 0, 0) != 0 || remote.reads != 0 {
		t.Fatal("listing downloaded content")
	}
	got := make([]byte, 3)
	if fresh.Read("/Thử/file", got, partSize, 0) != 3 || remote.reads != 1 || !bytes.Equal(got, data[:3]) {
		t.Fatal("range read")
	}
	if d.Rename("/Thử", "/Mới") != 0 || d.syncRemote() != nil {
		t.Fatal("rename")
	}
	if fresh.Unlink("/Thử/file") != 0 || !errors.Is(fresh.syncRemote(), conflict) || !fresh.state.Dirty {
		t.Fatal("stale writer")
	}
}
func TestDefersUntilFileClosed(t *testing.T) {
	b := demo{t.TempDir()}
	d, e := startDrive(t.TempDir(), b)
	if e != nil {
		t.Fatal(e)
	}
	d.Mknod("/đang chép", 0, 0)
	rc, handle := d.Open("/đang chép", 2)
	if rc != 0 {
		t.Fatal(rc)
	}
	d.Write("/đang chép", []byte("đầu"), 0, handle)
	if e = d.syncRemote(); e != nil {
		t.Fatal(e)
	}
	if head, _ := b.head(); head != "" {
		t.Fatal("published before close")
	}
	d.Release("/đang chép", handle)
	if e = d.syncRemote(); e != nil {
		t.Fatal(e)
	}
	if head, _ := b.head(); head == "" {
		t.Fatal("missing publication")
	}
}
