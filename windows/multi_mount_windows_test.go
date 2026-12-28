package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const secondMount = "1234567890abcdef1234567890abcdef"

func TestMountAssignments(t *testing.T) {
	base := t.TempDir()
	primary, err := slotRoot(base, "")
	if err != nil || primary != base {
		t.Fatal("legacy path changed")
	}
	if _, err := slotRoot(base, "../demo"); err == nil {
		t.Fatal("invalid mount id accepted")
	}
	secondary, err := slotRoot(base, secondMount)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(secondary, 0700); err != nil {
		t.Fatal(err)
	}
	c := config{Repo: "test/drive", ID: 1, Branch: "main", Letter: "X:"}
	if err = saveAssignment(base, primary, c); err != nil {
		t.Fatal(err)
	}
	other := c
	other.Letter = "Y:"
	if err = saveAssignment(base, secondary, other); err == nil {
		t.Fatal("duplicate branch accepted")
	}
	other.Branch = "photos"
	other.Letter = "X:"
	if err = saveAssignment(base, secondary, other); err == nil {
		t.Fatal("duplicate letter accepted")
	}
	other.Letter = "Y:"
	if err = saveAssignment(base, secondary, other); err != nil {
		t.Fatal(err)
	}
	got, err := readConfig(primary)
	if err != nil || got != c {
		t.Fatalf("primary changed: %v", err)
	}
	got, err = readConfig(secondary)
	if err != nil || got != other {
		t.Fatalf("secondary assignment: %v", err)
	}
}

func TestDemoMountChild(t *testing.T) {
	base := os.Getenv("CLOUDNEST_TEST_VOLUME_ROOT")
	if base == "" {
		t.Skip("helper subprocess")
	}
	root, err := slotRoot(base, os.Getenv("CLOUDNEST_MOUNT_ID"))
	if err != nil {
		t.Fatal(err)
	}
	if err = run(root, os.Getenv("CLOUDNEST_TEST_LETTER"), "mount"); err != nil {
		t.Fatal(err)
	}
}

func TestTwoMountedVolumes(t *testing.T) {
	if os.Getenv("PCNAS_MOUNT_TEST") != "yes" {
		t.Skip("needs WinFsp")
	}
	base := t.TempDir()
	var letters []string
	for l := 'Z'; l >= 'D' && len(letters) < 2; l-- {
		name := string(l) + ":"
		if requireFreeLetter(name) == nil {
			letters = append(letters, name)
		}
	}
	if len(letters) < 2 {
		t.Fatal("need two free drive letters")
	}
	start := func(id, letter string) func() {
		root, err := slotRoot(base, id)
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command(os.Args[0], "-test.run=^TestDemoMountChild$")
		cmd.Env = append(os.Environ(), "CLOUDNEST_TEST_VOLUME_ROOT="+base, "CLOUDNEST_MOUNT_ID="+id, "CLOUDNEST_TEST_LETTER="+letter)
		if err = cmd.Start(); err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() { done <- cmd.Wait() }()
		active := true
		stop := func() {
			if !active {
				return
			}
			active = false
			if err := run(root, letter, "stop"); err != nil {
				t.Error(err)
			}
			select {
			case err := <-done:
				if err != nil {
					t.Error(err)
				}
			case <-time.After(10 * time.Second):
				cmd.Process.Kill()
				<-done
				t.Error("unmount timed out")
			}
		}
		t.Cleanup(stop)
		for tries := 0; tries < 80; tries++ {
			out, _ := exec.Command("cmd", "/c", "vol", letter).Output()
			if strings.Contains(string(out), "NAS Demo") {
				return stop
			}
			select {
			case err := <-done:
				active = false
				t.Fatalf("mount exited: %v", err)
			default:
			}
			time.Sleep(100 * time.Millisecond)
		}
		t.Fatal("demo volume did not appear")
		return nil
	}
	stopFirst := start("", letters[0])
	start(secondMount, letters[1])
	file := func(letter string) string { return filepath.Join(letter+"\\", "Kiểm tra.txt") }
	for i, letter := range letters {
		if err := os.WriteFile(file(letter), []byte(fmt.Sprint(i)), 0600); err != nil {
			t.Fatal(err)
		}
	}
	check := func(i int) {
		b, err := os.ReadFile(file(letters[i]))
		if err != nil || string(b) != fmt.Sprint(i) {
			t.Fatalf("volume %s: %q, %v", letters[i], b, err)
		}
	}
	check(0)
	check(1)
	stopFirst()
	check(1)
	if err := os.WriteFile(file(letters[1]), []byte("vẫn ghi được"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Logf("Mounted %s and %s concurrently; second remained writable after first stopped.", letters[0], letters[1])
}
