package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"github.com/winfsp/cgofuse/fuse"
	"math"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

type journal struct {
	Base  string
	Dirty bool
	Items map[string]entry
}
type drive struct {
	fuse.FileSystemBase
	openFiles   int
	revision    uint64
	publishing  bool
	mu          sync.Mutex
	state       journal
	root        string
	remote      backend
	directories *directoryIndex
	cacheID     string
	cache       []byte
}

func key(p string) string { return strings.ToLower(strings.TrimPrefix(p, "/")) }

var invalid = regexp.MustCompile(`[<>:"\\|?*\x00-\x1f]`)
var reserved = regexp.MustCompile(`(?i)^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(\.|$)`)

func good(p string) bool {
	if p == "" || len(p) > 32000 {
		return false
	}
	for _, name := range strings.Split(p, "/") {
		if name == "" || len(utf16.Encode([]rune(name))) > 150 || strings.TrimSpace(name) != name || strings.HasSuffix(name, ".") || strings.HasSuffix(name, " ") || invalid.MatchString(name) || reserved.MatchString(name) {
			return false
		}
	}
	return true
}
func index(c catalog) (map[string]entry, error) {
	if c.Format != 1 {
		return nil, errors.New("Định dạng danh mục không hợp lệ")
	}
	m := map[string]entry{}
	for _, it := range c.Entries {
		k := key(it.Path)
		if !good(it.Path) || it.Path != strings.TrimLeft(it.Path, "/") || m[k].Type != "" {
			return nil, errors.New("Đường dẫn danh mục không hợp lệ")
		}
		if it.Type == "file" {
			whole := it.Whole != ""
			if it.Size < 0 || it.Size > maxSize || (whole && (!objectID.MatchString(it.Whole) || len(it.Parts) != 0)) || (!whole && len(it.Parts) != int((it.Size+partSize-1)/partSize)) {
				return nil, errors.New("Kích thước tệp không hợp lệ")
			}
			for _, id := range it.Parts {
				if !objectID.MatchString(id) {
					return nil, errors.New("Mã phần tệp không hợp lệ")
				}
			}
		} else if it.Type != "dir" {
			return nil, errors.New("Loại mục không hợp lệ")
		}
		m[k] = it
	}
	for k := range m {
		if parent := path.Dir(k); parent != "." && m[parent].Type != "dir" {
			return nil, errors.New("Thiếu thư mục cha")
		}
	}
	return m, nil
}
func listing(m map[string]entry) catalog {
	c := catalog{Format: 1, Entries: []entry{}}
	for _, it := range m {
		c.Entries = append(c.Entries, it)
	}
	sort.Slice(c.Entries, func(i, j int) bool { return c.Entries[i].Path < c.Entries[j].Path })
	return c
}
func startDrive(root string, b backend) (*drive, error) {
	if e := os.MkdirAll(filepath.Join(root, "pending"), 0700); e != nil {
		return nil, e
	}
	d := &drive{root: root, remote: b}
	data, e := os.ReadFile(filepath.Join(root, "journal.json"))
	if e == nil {
		if e = json.Unmarshal(data, &d.state); e != nil {
			return nil, e
		}
		if d.state.Items == nil {
			return nil, errors.New("Danh mục cục bộ hỏng")
		}
		m, e := index(listing(d.state.Items))
		if e != nil {
			return nil, e
		}
		d.state.Items = m
	} else if !os.IsNotExist(e) {
		return nil, e
	}
	if !d.state.Dirty {
		h, e := b.head()
		if e != nil {
			return nil, e
		}
		c := catalog{Format: 1}
		if h != "" {
			c, e = b.list(h)
			if e != nil {
				return nil, e
			}
		}
		m, e := index(c)
		if e != nil {
			return nil, e
		}
		d.state = journal{Base: h, Items: m}
		if e = d.save(); e != nil {
			return nil, e
		}
	}
	return d, nil
}
func (d *drive) save() error { return putJSON(filepath.Join(d.root, "journal.json"), d.state) }
func (d *drive) change(edit func(map[string]entry)) int {
	old := d.state
	m := make(map[string]entry, len(old.Items))
	for k, v := range old.Items {
		m[k] = v
	}
	edit(m)
	d.state.Items = m
	d.state.Dirty = true
	if e := d.save(); e != nil {
		d.state = old
		return -fuse.EIO
	}
	d.directories = nil
	d.revision++
	return 0
}
func (d *drive) syncRemote() error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.openFiles > 0 {
		return nil
	}
	if err := d.refreshLocked(); err != nil {
		return err
	}
	if d.openFiles > 0 {
		return nil
	}
	if d.state.Dirty {
		c := listing(d.state.Items)
		blobs := map[string]string{}
		for _, it := range c.Entries {
			for _, id := range it.Parts {
				p := filepath.Join(d.root, "pending", id)
				if _, e := os.Stat(p); e == nil {
					blobs[id] = p
				} else if !os.IsNotExist(e) {
					return e
				}
			}
		}
		base, revision := d.state.Base, d.revision
		d.publishing = true
		d.mu.Unlock()
		next, e := d.remote.publish(base, c, blobs)
		if errors.Is(e, conflict) {
			h, err := d.remote.head()
			if err == nil && h != "" {
				r, err := d.remote.list(h)
				if err == nil {
					local, _ := json.Marshal(c)
					remote, _ := json.Marshal(r)
					if string(local) == string(remote) {
						next = h
						e = nil
					}
				}
			}
		}
		d.mu.Lock()
		d.publishing = false
		if e != nil {
			return e
		}
		old := d.state
		d.state.Base = next
		d.state.Dirty = revision != d.revision
		if e = d.save(); e != nil {
			d.state = old
			return e
		}
		if d.state.Dirty {
			return nil
		}
	}
	files, e := os.ReadDir(filepath.Join(d.root, "pending"))
	if e != nil {
		return e
	}
	for _, f := range files {
		if objectID.MatchString(f.Name()) {
			if e = os.Remove(filepath.Join(d.root, "pending", f.Name())); e != nil {
				return e
			}
		}
	}
	return nil
}
func (d *drive) bytes(id string, n int) ([]byte, error) {
	if d.cacheID == id && len(d.cache) == n {
		return d.cache, nil
	}
	b, e := os.ReadFile(filepath.Join(d.root, "pending", id))
	if os.IsNotExist(e) {
		b, e = d.remote.blob(id)
	}
	if e != nil {
		return nil, e
	}
	if len(b) != n || digest(b) != id {
		return nil, errors.New("Nội dung phần tệp không khớp")
	}
	d.cacheID = id
	d.cache = b
	return b, nil
}
func (d *drive) lookup(p string) (entry, bool) {
	if p == "/" {
		return entry{Type: "dir"}, true
	}
	i, ok := d.state.Items[key(p)]
	return i, ok
}
func attr(it entry) fuse.Stat_t {
	mode := uint32(fuse.S_IFREG | 0666)
	if it.Type == "dir" {
		mode = fuse.S_IFDIR | 0777
	}
	t := fuse.NewTimespec(time.Unix(it.Modified, 0))
	return fuse.Stat_t{Mode: mode, Nlink: 1, Size: it.Size, Ctim: t, Atim: t, Mtim: t, Birthtim: t}
}
func (d *drive) Getattr(p string, s *fuse.Stat_t, fh uint64) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	it, ok := d.lookup(p)
	if !ok {
		return -fuse.ENOENT
	}
	*s = attr(it)
	return 0
}
func (d *drive) Readdir(p string, fill func(string, *fuse.Stat_t, int64) bool, off int64, fh uint64) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	it, ok := d.lookup(p)
	if !ok {
		return -fuse.ENOENT
	}
	if it.Type != "dir" {
		return -fuse.ENOTDIR
	}
	fill(".", nil, 0)
	fill("..", nil, 0)
	if d.directories == nil {
		index, err := newDirectoryIndex(d.state.Items)
		if err != nil {
			return -fuse.EIO
		}
		d.directories = index
	}
	for _, k := range d.directories.children(key(p)) {
		x := d.state.Items[k]
		s := attr(x)
		if !fill(path.Base(x.Path), &s, 0) {
			break
		}
	}
	return 0
}
func (d *drive) create(p, kind string) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	if _, ok := d.lookup(p); ok {
		return -fuse.EEXIST
	}
	if !good(strings.TrimPrefix(p, "/")) {
		return -fuse.EINVAL
	}
	parent, ok := d.lookup(path.Dir(p))
	if !ok {
		return -fuse.ENOENT
	}
	if parent.Type != "dir" {
		return -fuse.ENOTDIR
	}
	it := entry{ID: uuid(), Path: path.Join(parent.Path, path.Base(p)), Type: kind, Parts: []string{}, Modified: time.Now().Unix()}
	return d.change(func(m map[string]entry) { m[key(p)] = it })
}
func (d *drive) Mkdir(p string, mode uint32) int             { return d.create(p, "dir") }
func (d *drive) Mknod(p string, mode uint32, dev uint64) int { return d.create(p, "file") }
func (d *drive) Open(p string, flags int) (int, uint64) {
	d.mu.Lock()
	defer d.mu.Unlock()
	it, ok := d.lookup(p)
	if !ok {
		return -fuse.ENOENT, 0
	}
	if it.Type != "file" {
		return -fuse.EISDIR, 0
	}
	d.openFiles++
	return 0, 0
}
func (d *drive) Opendir(p string) (int, uint64) { return 0, ^uint64(0) }
func (d *drive) Releasedir(string, uint64) int  { return 0 }
func (d *drive) Release(string, uint64) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.openFiles > 0 {
		d.openFiles--
	}
	return 0
}
func (d *drive) Flush(string, uint64) int       { return 0 }
func (d *drive) Fsync(string, bool, uint64) int { return 0 }
func (d *drive) Utimens(p string, t []fuse.Timespec) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	it, ok := d.lookup(p)
	if !ok {
		return -fuse.ENOENT
	}
	if p == "/" || len(t) < 2 || it.Modified == t[1].Sec {
		return 0
	}
	it.Modified = t[1].Sec
	return d.change(func(m map[string]entry) { m[key(p)] = it })
}
func (d *drive) remove(p, kind string) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	if p == "/" {
		return -fuse.EACCES
	}
	it, ok := d.lookup(p)
	if !ok {
		return -fuse.ENOENT
	}
	if it.Type != kind {
		return -fuse.EACCES
	}
	for k := range d.state.Items {
		if strings.HasPrefix(k, key(p)+"/") {
			return -fuse.ENOTEMPTY
		}
	}
	return d.change(func(m map[string]entry) { delete(m, key(p)) })
}
func (d *drive) Unlink(p string) int { return d.remove(p, "file") }
func (d *drive) Rmdir(p string) int  { return d.remove(p, "dir") }
func (d *drive) Rename(a, b string) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	old, ok := d.lookup(a)
	if !ok {
		return -fuse.ENOENT
	}
	parent, ok := d.lookup(path.Dir(b))
	if !ok || parent.Type != "dir" {
		return -fuse.ENOTDIR
	}
	x, y := key(a), key(b)
	if x == "" || !good(strings.TrimPrefix(b, "/")) || strings.HasPrefix(y, x+"/") {
		return -fuse.EINVAL
	}
	if dst, ok := d.lookup(b); ok && x != y {
		if old.Type != dst.Type {
			return -fuse.EACCES
		}
		for k := range d.state.Items {
			if strings.HasPrefix(k, y+"/") {
				return -fuse.ENOTEMPTY
			}
		}
	}
	newPath := path.Join(parent.Path, path.Base(b))
	return d.change(func(m map[string]entry) {
		for k, it := range d.state.Items {
			if k == x || strings.HasPrefix(k, x+"/") {
				delete(m, k)
				it.Path = newPath + it.Path[len(old.Path):]
				m[key(it.Path)] = it
			}
		}
	})
}
func chunkLen(size int64, i int) int {
	return int(min(int64(partSize), max(int64(0), size-int64(i)*partSize)))
}
func (d *drive) Read(p string, buf []byte, off int64, fh uint64) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	it, ok := d.lookup(p)
	if !ok {
		return -fuse.ENOENT
	}
	if it.Type != "file" || off < 0 {
		return -fuse.EINVAL
	}
	if it.Whole != "" {
		if off >= it.Size {
			return 0
		}
		b, e := d.bytes(it.Whole, int(it.Size))
		if e != nil {
			return -fuse.EIO
		}
		return copy(buf, b[off:])
	}
	n := 0
	for off < it.Size && n < len(buf) {
		i := int(off / partSize)
		b, e := d.bytes(it.Parts[i], chunkLen(it.Size, i))
		if e != nil {
			return -fuse.EIO
		}
		used := copy(buf[n:], b[off%partSize:])
		n += used
		off += int64(used)
	}
	return n
}
func (d *drive) update(p string, buf []byte, off, size int64) int {
	it, ok := d.lookup(p)
	if !ok {
		return -fuse.ENOENT
	}
	if it.Type != "file" || off < 0 || size < 0 {
		return -fuse.EINVAL
	}
	if size > maxSize {
		return -fuse.EFBIG
	}
	if it.Whole != "" {
		if size == 0 {
			it.Whole = ""
			it.Parts = nil
			it.Size = 0
		} else {
			b, e := d.bytes(it.Whole, int(it.Size))
			if e != nil {
				return -fuse.EIO
			}
			it.Parts = nil
			for pos := 0; pos < len(b); pos += partSize {
				part := b[pos:min(pos+partSize, len(b))]
				id := digest(part)
				if e = atomic(filepath.Join(d.root, "pending", id), part); e != nil {
					return -fuse.ENOSPC
				}
				it.Parts = append(it.Parts, id)
			}
			it.Whole = ""
		}
	}
	parts := make([]string, (size+partSize-1)/partSize)
	for i := range parts {
		n := chunkLen(size, i)
		oldN := chunkLen(it.Size, i)
		start := int64(i) * partSize
		left, right := max(start, off), min(start+int64(n), off+int64(len(buf)))
		if n == oldN && right <= left {
			parts[i] = it.Parts[i]
			continue
		}
		b := make([]byte, n)
		if oldN > 0 && !(left == start && right >= start+int64(min(n, oldN))) {
			prior, e := d.bytes(it.Parts[i], oldN)
			if e != nil {
				return -fuse.EIO
			}
			copy(b, prior)
		}
		if right > left {
			copy(b[left-start:right-start], buf[left-off:right-off])
		}
		id := digest(b)
		parts[i] = id
		cacheFile := filepath.Join(d.root, "pending", id)
		if _, err := os.Stat(cacheFile); err != nil {
			if !os.IsNotExist(err) {
				return -fuse.EIO
			}
			if e := atomic(cacheFile, b); e != nil {
				return -fuse.ENOSPC
			}
		}
		d.cacheID = id
		d.cache = b
	}
	previous := it.Parts
	it.Size = size
	it.Parts = parts
	it.Modified = time.Now().Unix()
	result := d.change(func(m map[string]entry) { m[key(p)] = it })
	if result == 0 && !d.publishing && len(previous) > 0 {
		unused := make(map[string]bool, len(previous))
		for _, id := range previous {
			unused[id] = true
		}
		for _, item := range d.state.Items {
			for _, id := range item.Parts {
				delete(unused, id)
			}
		}
		for id := range unused {
			os.Remove(filepath.Join(d.root, "pending", id))
		}
	}
	return result
}
func (d *drive) Truncate(p string, n int64, fh uint64) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.update(p, nil, 0, n)
}
func (d *drive) Write(p string, b []byte, off int64, fh uint64) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	if off < 0 || off > math.MaxInt64-int64(len(b)) {
		return -fuse.EINVAL
	}
	it, ok := d.lookup(p)
	if !ok {
		return -fuse.ENOENT
	}
	if len(b) == 0 {
		return 0
	}
	r := d.update(p, b, off, max(it.Size, off+int64(len(b))))
	if r < 0 {
		return r
	}
	return len(b)
}
func (d *drive) Statfs(p string, s *fuse.Statfs_t) int {
	free, total := space(d.root)
	s.Bsize = 4096
	s.Frsize = 4096
	s.Namemax = 255
	s.Blocks = total / 4096
	s.Bfree = free / 4096
	s.Bavail = s.Bfree
	return 0
}
func (d *drive) describe() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.state.Dirty {
		return fmt.Sprintf("%d mục · Đang chờ đồng bộ với kho.", len(d.state.Items))
	}
	return fmt.Sprintf("%d mục · Đã đồng bộ.", len(d.state.Items))
}
