package main

import (
	"fmt"
	"path"
	"testing"
)

func TestDirectoryIndex(t *testing.T) {
	items := map[string]entry{"ảnh": {}, "ảnh/hè": {}, "ảnh/hè/a": {}, "ảnh/x": {}, "r": {}}
	index, err := newDirectoryIndex(items)
	if err != nil {
		t.Fatal(err)
	}
	for p, n := range map[string]int{"": 2, "ảnh": 2, "ảnh/hè": 1, "other": 0} {
		if got := len(index.children(p)); got != n {
			t.Fatalf("%q: %d children, want %d", p, got, n)
		}
	}
}

func BenchmarkDirectoryListing(b *testing.B) {
	items := make(map[string]entry)
	for i := 0; i < 400; i++ {
		dir := fmt.Sprintf("folder-%03d", i)
		items[dir] = entry{}
		for j := 0; j < 25; j++ {
			items[fmt.Sprintf("%s/f-%d", dir, j)] = entry{}
		}
	}
	const parent = "folder-250"
	index, err := newDirectoryIndex(items)
	if err != nil {
		b.Fatal(err)
	}
	b.Run("scan", func(b *testing.B) {
		for b.Loop() {
			n := 0
			for k := range items {
				if path.Dir("/"+k) == "/"+parent {
					n++
				}
			}
			if n != 25 {
				b.Fatal(n)
			}
		}
	})
	b.Run("build", func(b *testing.B) {
		for b.Loop() {
			if _, err := newDirectoryIndex(items); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("indexed", func(b *testing.B) {
		for b.Loop() {
			n := 0
			for _, key := range index.children(parent) {
				if _, found := items[key]; found {
					n++
				}
			}
			if n != 25 {
				b.Fatal(n)
			}
		}
	})
}
