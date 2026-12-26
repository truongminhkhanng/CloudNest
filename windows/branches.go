package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
)

type branchInfo struct {
	Name   string
	Commit struct{ SHA string }
}
type branchRequest struct{ Repo, Source, Name string }

func normalizeRepo(s string) string {
	return strings.TrimSuffix(strings.TrimRight(strings.TrimPrefix(strings.TrimSpace(s), "https://github.com/"), "/"), ".git")
}
func branchPath(name string) string {
	parts := strings.Split(name, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}
func (g *github) branches() ([]branchInfo, error) {
	result := []branchInfo{}
	for page := 1; ; page++ {
		var items []branchInfo
		_, e := g.api("GET", fmt.Sprintf("/branches?per_page=100&page=%d", page), nil, &items)
		if e != nil {
			return nil, e
		}
		result = append(result, items...)
		if len(items) < 100 {
			return result, nil
		}
	}
}
func (g *github) catalogKind(head string) (string, error) {
	if !objectID.MatchString(head) {
		return "", errors.New("Commit không hợp lệ")
	}
	for _, item := range []struct{ path, kind string }{{"cloudnest/db.json", "cloudnest"}, {"pc-nas.json", "legacy"}} {
		var meta struct{ Type string }
		status, e := g.api("GET", "/contents/"+item.path+"?ref="+head, nil, &meta)
		if status == 404 {
			continue
		}
		if e != nil {
			return "", e
		}
		if meta.Type != "file" {
			return "", errors.New("Đường dẫn danh mục không phải tệp")
		}
		return item.kind, nil
	}
	return "empty", nil
}
func (g *github) createBranch(source, name string) error {
	if !validBranch(source) || !validBranch(name) {
		return errors.New("Tên nhánh không hợp lệ. Hãy dùng tên như du-lieu hoặc nas/ca-nhan.")
	}
	g.branchName = source
	head, e := g.head()
	if e != nil {
		return e
	}
	status, e := g.api("POST", "/git/refs", fields{"ref": "refs/heads/" + name, "sha": head}, nil)
	if status == 422 {
		return errors.New("GitHub từ chối tên nhánh. Hãy quét lại và chọn tên chưa dùng.")
	}
	return e
}
func branchCommand(action string) error {
	var q branchRequest
	if e := json.NewDecoder(os.Stdin).Decode(&q); e != nil {
		return e
	}
	g, e := login(normalizeRepo(q.Repo), action == "branches" || action == "create-branch")
	if e != nil {
		return e
	}
	switch action {
	case "branches", "branches-saved":
		rows, e := g.branches()
		if e != nil {
			return e
		}
		return json.NewEncoder(os.Stdout).Encode(fields{"Default": g.defaultBranch, "Branches": rows})
	case "branch-kind":
		kind, e := g.catalogKind(q.Source)
		if e != nil {
			return e
		}
		return json.NewEncoder(os.Stdout).Encode(kind)
	default:
		return g.createBranch(q.Source, strings.TrimSpace(q.Name))
	}
}

// Keep the original PC NAS format and its part anchors when mounting a legacy branch.
func (g *github) legacyCatalog(head string) (catalog, error) {
	var c catalog
	var meta struct{ SHA string }
	_, e := g.api("GET", "/contents/pc-nas.json?ref="+head, nil, &meta)
	if e != nil {
		return c, e
	}
	b, e := g.blob(meta.SHA)
	if e != nil {
		return c, e
	}
	if e = json.Unmarshal(b, &c); e != nil {
		return c, e
	}
	seen := map[string]bool{}
	for i := range c.Entries {
		it := &c.Entries[i]
		if it.ID == "" {
			it.ID = "nas-" + digest([]byte(key(it.Path)))
		}
		if seen[it.ID] || it.Whole != "" {
			return c, errors.New("Danh mục NAS cũ không hợp lệ")
		}
		seen[it.ID] = true
	}
	_, e = index(c)
	return c, e
}
func (g *github) catalogChanges(base string, c catalog) ([]fields, error) {
	if g.legacy {
		data, e := json.Marshal(c)
		if e != nil {
			return nil, e
		}
		changes := []fields{{"path": "pc-nas.json", "type": "blob", "mode": "100644", "content": string(data)}}
		seen := map[string]bool{}
		for _, v := range c.Entries {
			for _, id := range v.Parts {
				if !seen[id] {
					seen[id] = true
					changes = append(changes, fields{"path": "parts/" + id, "type": "blob", "mode": "100644", "sha": id})
				}
			}
		}
		return changes, nil
	}
	d, e := g.manifest(base)
	if e != nil {
		return nil, e
	}
	changes, e := g.apply(&d, c)
	if e != nil {
		return nil, e
	}
	data, e := d.encode()
	if e != nil {
		return nil, e
	}
	return append(changes, fields{"path": "cloudnest/db.json", "mode": "100644", "type": "blob", "content": string(data)}), nil
}
