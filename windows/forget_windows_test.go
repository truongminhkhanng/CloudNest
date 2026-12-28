package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestForgetMount(t *testing.T) {
	root := t.TempDir()
	c := config{Repo: "org/example", ID: 7, Branch: "main", Letter: "N:"}
	settings := filepath.Join(root, "repo.json")
	profile := filepath.Join(root, profileName(c))
	if err := os.Mkdir(profile, 0700); err != nil {
		t.Fatal(err)
	}
	if err := putJSON(settings, c); err != nil {
		t.Fatal(err)
	}
	cleared := false
	clear := func() error { cleared = true; return nil }
	blocked := func(want config) {
		t.Helper()
		if forgetMount(root, want, clear) == nil || cleared {
			t.Fatal("unexpected removal")
		}
		if got, err := readConfig(root); got != c || err != nil {
			t.Fatal("lost assignment", err)
		}
	}
	unlock, err := lock(root)
	if err != nil {
		t.Fatal(err)
	}
	blocked(c)
	unlock()
	stale := c
	stale.Branch = "archive"
	blocked(stale)
	file := filepath.Join(profile, "journal.json")
	if err := putJSON(file, journal{Dirty: true}); err != nil {
		t.Fatal(err)
	}
	blocked(c)
	if err := putJSON(file, journal{}); err != nil {
		t.Fatal(err)
	}
	if forgetMount(root, c, func() error { return errors.New("startup") }) == nil {
		t.Fatal("ignored startup failure")
	}
	if err := forgetMount(root, c, clear); err != nil || !cleared {
		t.Fatal("remove", err)
	}
	if _, err := os.Stat(settings); !os.IsNotExist(err) {
		t.Fatal("assignment still present")
	}
	if _, err := os.Stat(file); err != nil {
		t.Fatal("deleted local journal", err)
	}
}
