package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os/exec"
	"strings"
	"testing"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestSharedWebAndDesktop(t *testing.T) {
	cmd := exec.Command("node", "testdata/github.mjs")
	in, e := cmd.StdinPipe()
	if e != nil {
		t.Fatal(e)
	}
	out, e := cmd.StdoutPipe()
	if e != nil {
		t.Fatal(e)
	}
	var log bytes.Buffer
	cmd.Stderr = &log
	if e = cmd.Start(); e != nil {
		t.Fatal(e)
	}
	defer func() {
		in.Close()
		if e := cmd.Wait(); e != nil {
			t.Error(e, log.String())
		}
	}()
	enc, dec := json.NewEncoder(in), json.NewDecoder(bufio.NewReader(out))
	request := func(route, method string, body any) (int, string) {
		if e := enc.Encode(fields{"route": route, "method": method, "body": body}); e != nil {
			t.Fatal(e)
		}
		var v struct {
			Status int
			Body   string
		}
		if e := dec.Decode(&v); e != nil {
			t.Fatal(e, log.String())
		}
		return v.Status, v.Body
	}
	web := func(route, method string, body any) string {
		s, b := request("/__web"+route, method, body)
		if s/100 != 2 {
			t.Fatalf("web %s %d: %s", route, s, b)
		}
		return b
	}
	g := &github{repo: "test/nas", repoID: 42, token: "fixture", client: &http.Client{Transport: transport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Host != "api.github.com" || req.Header.Get("Authorization") != "Bearer fixture" {
			t.Fatal("target")
		}
		var body any
		if req.Body != nil {
			if e := json.NewDecoder(req.Body).Decode(&body); e != nil {
				t.Fatal(e)
			}
		}
		s, b := request(strings.TrimPrefix(req.URL.RequestURI(), "/repos/test/nas"), req.Method, body)
		return &http.Response{StatusCode: s, Body: io.NopCloser(strings.NewReader(b))}, nil
	})}}
	start := func() *drive {
		d, e := startDrive(t.TempDir(), g)
		if e != nil {
			t.Fatal(e)
		}
		return d
	}
	sync := func(d *drive) {
		if e := d.syncRemote(); e != nil {
			t.Fatal(e)
		}
	}
	d := start()
	web("/api/folders", "POST", fields{"name": "Tài liệu"})
	sync(d)
	if _, ok := d.lookup("/Tài liệu"); !ok {
		t.Fatal("web folder missing")
	}
	path := "/Tài liệu/hai-phan.bin"
	data := bytes.Repeat([]byte("A"), partSize+9)
	if d.Mknod(path, 0, 0) != 0 || d.Write(path, data, 0, 0) != len(data) {
		t.Fatal("write")
	}
	web("/api/folders", "POST", fields{"name": "Bên web"})
	sync(d)
	var state struct {
		Files   []struct{ ID, Storage, ParentID string }
		Folders []record
	}
	if e := json.Unmarshal([]byte(web("/api/state", "GET", nil)), &state); e != nil || len(state.Files) != 1 || len(state.Folders) != 2 || state.Files[0].Storage != "git-tree-v1" {
		t.Fatalf("shared listing: %+v %v", state, e)
	}
	id := state.Files[0].ID
	if got := web("/api/files/"+id, "GET", nil); !bytes.Equal([]byte(got), data) {
		t.Fatalf("web download %d", len(got))
	}
	web("/api/files/"+id, "PATCH", fields{"name": "mới.bin"})
	sync(d)
	if v := d.Read("/Tài liệu/mới.bin", make([]byte, 9), partSize, 0); v != 9 {
		t.Fatal("desktop range after web rename", v)
	}
	if d.Rename("/Tài liệu/mới.bin", "/Tài liệu/bản máy.bin") != 0 {
		t.Fatal("rename")
	}
	web("/api/files/"+id, "PATCH", fields{"name": "bản web.bin"})
	if !errors.Is(d.syncRemote(), conflict) || !d.state.Dirty {
		t.Fatal("same-file conflict lost")
	}
	d = start()
	if d.Unlink("/Tài liệu/bản web.bin") != 0 {
		t.Fatal("unlink")
	}
	sync(d)
	web("/api/files/"+id+"/restore", "POST", nil)
	sync(d)
	if _, ok := d.lookup("/Tài liệu/bản web.bin"); !ok {
		t.Fatal("restore")
	}
	web("/api/files?name=from-web.txt", "POST", "đọc trên máy")
	sync(d)
	expect := []byte("\"đọc trên máy\"")
	buf := make([]byte, len(expect))
	if n := d.Read("/from-web.txt", buf, 0, 0); n != len(expect) || !bytes.Equal(buf, expect) {
		t.Fatal("web upload to mounted client")
	}
	d.Mkdir("/private", 0)
	request("/__private", "POST", fields{"value": false})
	if e := d.syncRemote(); e == nil || !d.state.Dirty {
		t.Fatal("private check")
	}
}
