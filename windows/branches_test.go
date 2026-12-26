package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestBranchPickerAndLegacy(t *testing.T) {
	old := []byte(`{"format":1,"entries":[{"path":"Ảnh","type":"dir","parts":[]},{"path":"Ảnh/a.txt","type":"file","size":2,"parts":["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]}]}`)
	sha := digest(old)
	head := strings.Repeat("1", 40)
	posts := 0
	pages := 0
	g := &github{repo: "test/nas", client: &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		var body any
		code := 200
		switch strings.TrimPrefix(r.URL.Path, "/repos/test/nas") {
		case "/branches":
			pages++
			if pages == 1 {
				body = make([]branchInfo, 100)
			} else {
				body = []branchInfo{{Name: "older"}}
			}
		case "/contents/cloudnest/db.json":
			code = 404
			body = fields{}
		case "/contents/pc-nas.json":
			body = fields{"sha": sha, "type": "file"}
		case "/git/blobs/" + sha:
			body = fields{"content": base64.StdEncoding.EncodeToString(old)}
		case "/git/ref/heads/nas/ảnh#1":
			body = fields{"object": fields{"sha": head}}
		case "/git/refs":
			posts++
			var payload map[string]string
			json.NewDecoder(r.Body).Decode(&payload)
			if r.Method != "POST" || payload["ref"] != "refs/heads/mới" || payload["sha"] != head {
				t.Fatal(payload)
			}
			body = fields{}
			if posts == 2 {
				code = 422
			}
		default:
			t.Fatal(r.URL)
		}
		b, _ := json.Marshal(body)
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(string(b)))}, nil
	})}}
	rows, e := g.branches()
	if e != nil || len(rows) != 101 || rows[100].Name != "older" {
		t.Fatal(rows, e)
	}
	k, e := g.catalogKind(head)
	if e != nil || k != "legacy" {
		t.Fatal(k, e)
	}
	g.legacy = true
	c, e := g.list(head)
	if e != nil || len(c.Entries) != 2 || c.Entries[0].ID == c.Entries[1].ID {
		t.Fatal(c, e)
	}
	entries, e := g.catalogChanges(head, c)
	if e != nil || len(entries) != 2 || entries[0]["path"] != "pc-nas.json" || !strings.HasPrefix(fmt.Sprint(entries[1]["path"]), "parts/") {
		t.Fatal(entries, e)
	}
	if e = g.createBranch("nas/ảnh#1", "mới"); e != nil {
		t.Fatal(e)
	}
	if e = g.createBranch("nas/ảnh#1", "mới"); e == nil {
		t.Fatal("duplicate")
	}
	if e = g.createBranch("nas/ảnh#1", "bad..ref"); e == nil || posts != 2 {
		t.Fatal("invalid", posts)
	}
}
