package main

import (
	"bytes"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"

	"strings"
	"time"
)

const partSize = 4_000_000
const maxSize = 100_000_000
const branch = "main"

var objectID = regexp.MustCompile("^[a-f0-9]{40}$")
var repoName = regexp.MustCompile("^[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+$")
var conflict = errors.New("Kho đã có thay đổi từ nơi khác. Bản chờ gửi vẫn được giữ trên máy.")

type entry struct {
	Whole    string   `json:"whole,omitempty"`
	ID       string   `json:"id"`
	Path     string   `json:"path"`
	Type     string   `json:"type"`
	Size     int64    `json:"size"`
	Parts    []string `json:"parts"`
	Modified int64    `json:"modified,omitempty"`
}
type catalog struct {
	Format  int     `json:"format"`
	Entries []entry `json:"entries"`
}

func digest(b []byte) string {
	h := sha1.New()
	fmt.Fprintf(h, "blob %d%c", len(b), 0)
	h.Write(b)
	return hex.EncodeToString(h.Sum(nil))
}
func atomic(file string, data []byte) error {
	f, e := os.CreateTemp(filepath.Dir(file), ".new-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if _, e = f.Write(data); e == nil {
		e = f.Sync()
	}
	closeErr := f.Close()
	if e != nil {
		return e
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), file)
}
func putJSON(file string, v any) error {
	b, e := json.Marshal(v)
	if e != nil {
		return e
	}
	return atomic(file, b)
}

type backend interface {
	head() (string, error)
	list(string) (catalog, error)
	blob(string) ([]byte, error)
	publish(string, catalog, map[string]string) (string, error)
}
type demo struct{ root string }

func (d demo) head() (string, error) {
	b, e := os.ReadFile(filepath.Join(d.root, "head"))
	if os.IsNotExist(e) {
		return "", nil
	}
	return string(b), e
}
func (d demo) list(id string) (c catalog, e error) {
	b, e := d.blob(id)
	if e == nil {
		e = json.Unmarshal(b, &c)
	}
	return
}
func (d demo) blob(id string) ([]byte, error) {
	if !objectID.MatchString(id) {
		return nil, errors.New("Mã đối tượng không hợp lệ")
	}
	return os.ReadFile(filepath.Join(d.root, id))
}
func (d demo) publish(base string, c catalog, blobs map[string]string) (string, error) {
	h, e := d.head()
	if e != nil {
		return "", e
	}
	if base != h {
		return "", conflict
	}
	for id, p := range blobs {
		b, e := os.ReadFile(p)
		if e != nil {
			return "", e
		}
		if digest(b) != id {
			return "", errors.New("Phần tệp cục bộ bị hỏng")
		}
		if e = atomic(filepath.Join(d.root, id), b); e != nil {
			return "", e
		}
	}
	data, e := json.Marshal(c)
	if e != nil {
		return "", e
	}
	id := digest(data)
	if e = atomic(filepath.Join(d.root, id), data); e != nil {
		return "", e
	}
	return id, atomic(filepath.Join(d.root, "head"), []byte(id))
}

type github struct {
	defaultBranch           string
	legacy                  bool
	progress                func(string)
	repo, token, branchName string
	repoID                  int64
	client                  *http.Client
}

func login(repo string, interactive bool) (*github, error) {
	if !repoName.MatchString(repo) || strings.HasSuffix(repo, "/.") || strings.HasSuffix(repo, "/..") {
		return nil, errors.New("Nhập owner/repo của GitHub")
	}
	cmd := exec.Command("git", "credential", "fill")
	cmd.Stdin = strings.NewReader("protocol=https\nhost=github.com\npath=" + repo + ".git\n\n")
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	if !interactive {
		cmd.Env = append(cmd.Env, "GCM_INTERACTIVE=never")
	}
	out, e := cmd.Output()
	if e != nil {
		return nil, errors.New("Cần đăng nhập bằng Git Credential Manager")
	}
	token := ""
	for _, s := range strings.Split(string(out), "\n") {
		if strings.HasPrefix(s, "password=") {
			token = strings.TrimSpace(s[9:])
		}
	}
	if token == "" {
		return nil, errors.New("Thiếu phiên GitHub")
	}
	g := &github{repo: repo, token: token, client: &http.Client{Timeout: 45 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	id, e := g.identity()
	if e != nil {
		return nil, e
	}
	g.repoID = id
	if interactive {
		approve := exec.Command("git", "credential", "approve")
		approve.Stdin = bytes.NewReader(out)
		if e = approve.Run(); e != nil {
			return nil, e
		}
	}
	return g, nil
}
func (g *github) identity() (int64, error) {
	var info struct {
		ID                int64
		DefaultBranch     string `json:"default_branch"`
		Private, Archived bool
		Permissions       struct{ Push bool }
	}
	_, e := g.api("GET", "", nil, &info)
	if e != nil {
		return 0, e
	}
	if !info.Private || info.Archived || !info.Permissions.Push || info.ID <= 0 {
		return 0, errors.New("Cần repo private có quyền ghi")
	}
	g.defaultBranch = info.DefaultBranch
	return info.ID, nil
}
func (g *github) api(method, route string, payload, output any) (int, error) {
	var body io.Reader
	if payload != nil {
		b, e := json.Marshal(payload)
		if e != nil {
			return 0, e
		}
		body = bytes.NewReader(b)
	}
	req, e := http.NewRequest(method, "https://api.github.com/repos/"+g.repo+route, body)
	if e != nil {
		return 0, e
	}
	req.Header.Set("Authorization", "Bearer "+g.token)
	req.Header.Set("User-Agent", "PC-NAS")
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Content-Type", "application/json")
	res, e := g.client.Do(req)
	if e != nil {
		return 0, e
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return res.StatusCode, fmt.Errorf("GitHub HTTP %d (%s)", res.StatusCode, method)
	}
	if output != nil {
		e = json.NewDecoder(io.LimitReader(res.Body, 144<<20)).Decode(output)
	}
	return res.StatusCode, e
}
func (g *github) branch() string {
	if g.branchName != "" {
		return g.branchName
	}
	return branch
}
func (g *github) head() (string, error) {
	var r struct{ Object struct{ SHA string } }
	status, e := g.api("GET", "/git/ref/heads/"+branchPath(g.branch()), nil, &r)
	if status == 404 {
		return "", errors.New("Không thấy nhánh GitHub đã chọn")
	}
	if e == nil && !objectID.MatchString(r.Object.SHA) {
		return "", errors.New("Ref GitHub không hợp lệ")
	}
	return r.Object.SHA, e
}
func (g *github) blob(id string) ([]byte, error) {
	if !objectID.MatchString(id) {
		return nil, errors.New("Mã blob không hợp lệ")
	}
	var r struct{ Content string }
	_, e := g.api("GET", "/git/blobs/"+id, nil, &r)
	if e != nil {
		return nil, e
	}
	b, e := base64.StdEncoding.DecodeString(r.Content)
	if e == nil && digest(b) != id {
		return nil, errors.New("Nội dung tải về chưa đủ")
	}
	return b, e
}

type fields = map[string]any

func (g *github) postID(route string, p fields) (string, error) {
	var r struct{ SHA string }
	_, e := g.api("POST", route, p, &r)
	if e == nil && !objectID.MatchString(r.SHA) {
		e = errors.New("Thiếu mã đối tượng Git")
	}
	return r.SHA, e
}
func (g *github) publish(base string, c catalog, blobs map[string]string) (string, error) {
	id, err := g.identity()
	if err != nil {
		return "", err
	}
	if id != g.repoID {
		return "", errors.New("Danh tính repo đã thay đổi")
	}
	h, e := g.head()
	if e != nil {
		return "", e
	}
	if base != h {
		return "", conflict
	}
	sent := 0
	for id, p := range blobs {
		if g.progress != nil {
			g.progress(fmt.Sprintf("Đang gửi phần %d/%d lên GitHub…", sent+1, len(blobs)))
		}
		sent++
		b, e := os.ReadFile(p)
		if e != nil {
			return "", e
		}
		got, e := g.postID("/git/blobs", fields{"content": base64.StdEncoding.EncodeToString(b), "encoding": "base64"})
		if e != nil {
			return "", e
		}
		if got != id {
			return "", errors.New("GitHub trả sai mã blob")
		}
	}
	entries, e := g.catalogChanges(base, c)
	if e != nil {
		return "", e
	}
	var commit struct{ Tree struct{ SHA string } }
	if _, e = g.api("GET", "/git/commits/"+base, nil, &commit); e != nil {
		return "", e
	}
	if !objectID.MatchString(commit.Tree.SHA) {
		return "", errors.New("Thiếu cây gốc của commit")
	}
	tree, e := g.postID("/git/trees", fields{"base_tree": commit.Tree.SHA, "tree": entries})
	if e != nil {
		return "", e
	}
	next, e := g.postID("/git/commits", fields{"message": "Update CloudNest Drive", "tree": tree, "parents": []string{base}})
	if e != nil {
		return "", e
	}
	status, e := g.api("PATCH", "/git/refs/heads/"+branchPath(g.branch()), fields{"sha": next, "force": false}, nil)
	if status == 409 || status == 422 {
		return "", conflict
	}
	return next, e
}
