package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"
)

var anchorPattern = regexp.MustCompile("^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$")

func uuid() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = b[6]&15 | 64
	b[8] = b[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

type record map[string]any

func (r record) str(k string) string { s, _ := r[k].(string); return s }

type manifest struct {
	Folders      []record `json:"folders"`
	Files        []record `json:"files"`
	Trash        []record `json:"trash,omitempty"`
	TrashVersion int64    `json:"trashVersion,omitempty"`
	extra        map[string]json.RawMessage
}

func (g *github) manifest(head string) (manifest, error) {
	d := manifest{Folders: []record{}, Files: []record{}}
	var ref struct{ SHA string }
	status, e := g.api("GET", "/contents/cloudnest/db.json?ref="+head, nil, &ref)
	if status == 404 {
		return d, nil
	}
	if e != nil {
		return d, e
	}
	b, e := g.blob(ref.SHA)
	if e != nil {
		return d, e
	}
	e = json.Unmarshal(b, &d.extra)
	if e != nil {
		return d, e
	}
	d.Folders = nil
	d.Files = nil
	e = json.Unmarshal(b, &d)
	if e == nil && (d.Files == nil || d.Folders == nil) {
		e = errors.New("Danh mục thiếu files hoặc folders")
	}
	for _, k := range []string{"files", "folders", "trash", "trashVersion"} {
		delete(d.extra, k)
	}
	return d, e
}
func (d manifest) encode() ([]byte, error) {
	b, e := json.Marshal(d)
	if e != nil || len(d.extra) == 0 {
		return b, e
	}
	m := map[string]json.RawMessage{}
	if e = json.Unmarshal(b, &m); e != nil {
		return nil, e
	}
	for k, v := range d.extra {
		m[k] = v
	}
	return json.Marshal(m)
}
func (g *github) catalog(d manifest) (catalog, error) {
	c := catalog{Format: 1, Entries: []entry{}}
	records := map[string]record{}
	dirs := map[string]bool{}
	indices := map[string]uint32{}
	for i, r := range d.Folders {
		indices[r.str("id")] = uint32(i + 1)
		dirs[r.str("id")] = true
	}
	all := append(slices.Clone(d.Folders), d.Files...)
	for _, r := range all {
		id := r.str("id")
		if id == "" || records[id] != nil || !good(r.str("name")) || strings.Contains(r.str("name"), "/") {
			return c, fmt.Errorf("Tên hoặc ID không dùng được trên ổ đĩa: %q", r.str("name"))
		}
		records[id] = r
	}
	parents := make([]uint32, len(d.Folders))
	for i, r := range d.Folders {
		parent := r.str("parentId")
		if parent != "" && indices[parent] == 0 {
			return c, errors.New("Thư mục cha không hợp lệ")
		}
		parents[i] = indices[parent]
	}
	order, e := orderIndices(parents, false)
	if e != nil {
		return c, e
	}
	paths := make([]string, len(d.Folders)+1)
	for _, pos := range order {
		name := d.Folders[pos-1].str("name")
		if prefix := paths[parents[pos-1]]; prefix != "" {
			name = prefix + "/" + name
		}
		if len(name) > 32000 {
			return c, errors.New("Đường dẫn danh mục không hợp lệ")
		}
		paths[pos] = name
	}
	for _, r := range all {
		id := r.str("id")
		name := paths[indices[id]]
		if !dirs[id] {
			parent := r.str("parentId")
			if parent != "" && indices[parent] == 0 {
				return c, errors.New("Thư mục cha không hợp lệ")
			}
			name = r.str("name")
			if prefix := paths[indices[parent]]; prefix != "" {
				name = prefix + "/" + name
			}
		}
		it := entry{ID: id, Path: name, Type: "dir", Parts: []string{}}
		dt := r.str("modifiedAt")
		if dt == "" {
			dt = r.str("createdAt")
		}
		if t, e := time.Parse(time.RFC3339Nano, dt); e == nil {
			it.Modified = t.Unix()
		}
		if !dirs[id] {
			n, ok := r["size"].(float64)
			if !ok || n != float64(int64(n)) || n < 0 || n > maxSize {
				return c, errors.New("Kích thước tệp không hợp lệ")
			}
			it.Type = "file"
			it.Size = int64(n)
			sha := r.str("blobId")
			if !objectID.MatchString(sha) {
				return c, errors.New("Mã tệp không hợp lệ")
			}
			if r.str("storage") == "git-tree-v1" {
				var tree struct {
					Truncated bool
					Tree      []struct {
						Path, Type, SHA string
						Size            int
					}
				}
				if _, e := g.api("GET", "/git/trees/"+sha, nil, &tree); e != nil {
					return c, e
				}
				if tree.Truncated {
					return c, errors.New("Danh mục tệp chưa đầy đủ")
				}
				for i, p := range tree.Tree {
					if p.Path != fmt.Sprintf("%03d", i) || p.Type != "blob" || p.Size != chunkLen(it.Size, i) {
						return c, errors.New("Phần tệp không hợp lệ")
					}
					it.Parts = append(it.Parts, p.SHA)
				}
			} else if r.str("storage") != "" {
				return c, errors.New("Định dạng tệp chưa hỗ trợ")
			} else if n > partSize {
				it.Whole = sha
			} else if n > 0 {
				it.Parts = []string{sha}
			}
		}
		c.Entries = append(c.Entries, it)
	}
	items, e := index(c)
	if e != nil {
		return c, e
	}
	return listing(items), nil
}
func (g *github) list(head string) (catalog, error) {
	if g.legacy {
		return g.legacyCatalog(head)
	}
	d, e := g.manifest(head)
	if e != nil {
		return catalog{}, e
	}
	return g.catalog(d)
}

func trashMissing(d *manifest, old map[string]record, kept map[string]bool, dirs map[string]bool) {
	groups := map[string]record{}
	for id, r := range old {
		if kept[id] {
			continue
		}
		root := id
		for p := r.str("parentId"); old[p] != nil && !kept[p]; p = old[p].str("parentId") {
			root = p
		}
		group := groups[root]
		if group == nil {
			group = record{"id": root, "name": old[root].str("name"), "deletedAt": time.Now().UTC().Format(time.RFC3339Nano), "folders": []record{}, "files": []record{}}
			groups[root] = group
		}
		k := "files"
		if dirs[id] {
			k = "folders"
		} else {
			r["share"] = nil
		}
		group[k] = append(group[k].([]record), r)
	}
	for _, v := range groups {
		d.Trash = append(d.Trash, v)
		d.TrashVersion++
	}
}
func (g *github) apply(d *manifest, c catalog) ([]fields, error) {
	previous, e := g.catalog(*d)
	if e != nil {
		return nil, e
	}
	prior := map[string]entry{}
	for _, it := range previous.Entries {
		prior[it.ID] = it
	}
	old := map[string]record{}
	dirs := map[string]bool{}
	for _, r := range d.Folders {
		old[r.str("id")] = r
		dirs[r.str("id")] = true
	}
	for _, r := range d.Files {
		old[r.str("id")] = r
	}
	items, e := index(c)
	if e != nil {
		return nil, e
	}
	kept := map[string]bool{}
	changes := []fields{}
	d.Files = []record{}
	d.Folders = []record{}
	for _, it := range c.Entries {
		if it.ID == "" || kept[it.ID] {
			return nil, errors.New("ID trùng hoặc trống")
		}
		kept[it.ID] = true
		r := old[it.ID]
		if r == nil {
			r = record{"id": it.ID, "createdAt": time.Now().UTC().Format(time.RFC3339Nano)}
		}
		r["name"] = path.Base(it.Path)
		r["parentId"] = nil
		if parent := path.Dir(it.Path); parent != "." {
			r["parentId"] = items[key(parent)].ID
		}
		if it.Modified != 0 {
			r["modifiedAt"] = time.Unix(it.Modified, 0).UTC().Format(time.RFC3339)
		}
		if it.Type == "dir" {
			d.Folders = append(d.Folders, r)
			continue
		}
		prev, exists := prior[it.ID]
		if !exists || prev.Whole != it.Whole || prev.Size != it.Size || !slices.Equal(prev.Parts, it.Parts) {
			typ, mode, sha := "blob", "100644", ""
			delete(r, "storage")
			switch len(it.Parts) {
			case 0:
				sha, e = g.postID("/git/blobs", fields{"content": "", "encoding": "base64"})
			case 1:
				sha = it.Parts[0]
			default:
				parts := []fields{}
				for i, s := range it.Parts {
					parts = append(parts, fields{"path": fmt.Sprintf("%03d", i), "type": "blob", "mode": "100644", "sha": s})
				}
				sha, e = g.postID("/git/trees", fields{"tree": parts})
				typ = "tree"
				mode = "040000"
				r["storage"] = "git-tree-v1"
			}
			if e != nil {
				return nil, e
			}
			anchor := r.str("desktopAnchor")
			if !anchorPattern.MatchString(anchor) {
				anchor = uuid()
				r["desktopAnchor"] = anchor
			}
			changes = append(changes, fields{"path": "cloudnest/files/" + anchor, "mode": mode, "type": typ, "sha": sha})
			r["blobId"] = sha
			r["size"] = it.Size
		}
		d.Files = append(d.Files, r)
	}
	trashMissing(d, old, kept, dirs)
	return changes, nil
}
