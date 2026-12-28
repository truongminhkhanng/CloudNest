package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

func validBranch(s string) bool {
	if s == "" || s == "@" || strings.HasPrefix(s, "-") || strings.HasSuffix(s, ".") || strings.Contains(s, "..") || strings.Contains(s, "@{") || strings.ContainsAny(s, " ~^:?*[\\") {
		return false
	}
	for _, r := range s {
		if r < 32 || r == 127 {
			return false
		}
	}
	for _, p := range strings.Split(s, "/") {
		if p == "" || p[0] == '.' || strings.HasSuffix(p, ".lock") {
			return false
		}
	}
	return true
}
func profileName(c config) string {
	n := fmt.Sprintf("github-%d-%s", c.ID, digest([]byte(c.Branch)))
	if c.Legacy {
		return n + "-nas"
	}
	return n
}

type config struct {
	Legacy bool
	Repo   string
	ID     int64
	Branch string
	Letter string
}

func readConfig(root string) (config, error) {
	var c config
	b, e := os.ReadFile(filepath.Join(root, "repo.json"))
	if os.IsNotExist(e) {
		return c, nil
	}
	if e == nil {
		e = json.Unmarshal(b, &c)
		if e == nil && (c.ID <= 0 || !repoName.MatchString(c.Repo) || !validBranch(c.Branch)) {
			e = errors.New("Cấu hình repo không hợp lệ")
		}
	}
	return c, e
}
func status(root, msg string) {
	atomic(filepath.Join(root, "status.txt"), []byte(time.Now().Format("2006-01-02 15:04:05")+"  "+msg+"\r\n"))
}
func attach(root string, c config, letter string) (*drive, error) {
	var b backend
	name := "demo"
	if c.Repo == "" {
		dir := filepath.Join(root, "demo-store")
		if e := os.MkdirAll(dir, 0700); e != nil {
			return nil, e
		}
		b = demo{dir}
	} else {
		g, e := login(c.Repo, false)
		if e != nil {
			return nil, e
		}
		if g.repoID != c.ID {
			return nil, errors.New("Danh tính repo đã thay đổi")
		}
		g.branchName = c.Branch
		g.legacy = c.Legacy
		g.progress = func(s string) { status(root, s) }
		b = g
		name = profileName(c)
	}
	return startDrive(filepath.Join(root, name), b)
}

func connectRepo(root string, checkLetter func(string) error) error {
	return connectRepoWithSave(root, checkLetter, func(c config) error { return putJSON(filepath.Join(root, "repo.json"), c) })
}
func connectRepoWithSave(root string, checkLetter func(string) error, save func(config) error) error {
	c, e := readConfig(root)
	if e != nil {
		return e
	}
	if e = checkSynced(root, c); e != nil {
		return e
	}
	return promptConnection(c, checkLetter, save)
}
func checkSynced(root string, c config) error {
	profile := "demo"
	if c.Repo != "" {
		profile = profileName(c)
	}
	b, e := os.ReadFile(filepath.Join(root, profile, "journal.json"))
	if e == nil {
		var j journal
		if e = json.Unmarshal(b, &j); e != nil {
			return e
		}
		if j.Dirty {
			return errors.New("Còn thay đổi chờ gửi. Hãy bật ổ và chờ đồng bộ xong rồi thử lại.")
		}
	} else if !os.IsNotExist(e) {
		return e
	}
	return nil
}
func promptConnection(c config, checkLetter func(string) error, save func(config) error) error {
	fmt.Print("URL repo private hoặc owner/repo: ")
	rd := bufio.NewReader(os.Stdin)
	line, _ := rd.ReadString('\n')
	repo := normalizeRepo(line)
	fmt.Print("Nhánh dữ liệu (mặc định main): ")
	ref, _ := rd.ReadString('\n')
	ref = strings.TrimSpace(ref)
	if ref == "" {
		ref = branch
	}
	if !validBranch(ref) {
		return errors.New("Tên nhánh không hợp lệ")
	}
	drv := ""
	if runtime.GOOS == "windows" {
		drv, _ = rd.ReadString('\n')
	}
	drv = strings.ToUpper(strings.TrimSpace(drv))
	if drv == "" {
		drv = "U:"
	}
	if !regexp.MustCompile("^[D-Z]:$").MatchString(drv) {
		return errors.New("Chọn ký tự ổ từ D đến Z")
	}
	if checkLetter != nil {
		if e := checkLetter(drv); e != nil {
			return e
		}
		if c.Repo != "" && strings.EqualFold(c.Repo, repo) && c.Branch == ref {
			c.Letter = drv
			return save(c)
		}
	}
	g, e := login(repo, true)
	if e != nil {
		return e
	}
	g.branchName = ref
	head, e := g.head()
	if e != nil {
		return e
	}
	kind, e := g.catalogKind(head)
	if e != nil {
		return e
	}
	g.legacy = kind == "legacy"
	if _, e = g.list(head); e != nil {
		return e
	}
	if checkLetter != nil {
		if e := checkLetter(drv); e != nil {
			return e
		}
	}
	return save(config{Legacy: g.legacy, Repo: repo, ID: g.repoID, Branch: ref, Letter: drv})
}
func backupPending(root string) error {
	c, e := readConfig(root)
	if e != nil {
		return e
	}
	if c.Repo == "" {
		return errors.New("Chưa kết nối repo")
	}
	dir := filepath.Join(root, profileName(c))
	g, e := login(c.Repo, false)
	if e != nil {
		return e
	}
	if g.repoID != c.ID {
		return errors.New("Danh tính repo đã thay đổi")
	}
	g.branchName = c.Branch
	g.legacy = c.Legacy
	h, e := g.head()
	if e != nil {
		return e
	}
	if _, e = g.list(h); e != nil {
		return e
	}
	backup := dir + ".backup-" + time.Now().UTC().Format("20060102T150405.000000000")
	if e = os.Rename(dir, backup); e != nil {
		return e
	}
	fmt.Println("Đã giữ bản chờ gửi tại", backup)
	return nil
}
