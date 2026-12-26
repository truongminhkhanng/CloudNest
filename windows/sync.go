package main

import (
	"errors"
	"fmt"
	"slices"
)

func same(a, b entry) bool {
	return a.Whole == b.Whole && a.ID == b.ID && a.Path == b.Path && a.Type == b.Type && a.Size == b.Size && slices.Equal(a.Parts, b.Parts) && a.Modified == b.Modified
}
func byID(c catalog) map[string]entry {
	m := map[string]entry{}
	for _, i := range c.Entries {
		m[i.ID] = i
	}
	return m
}
func merge(base, local, remote catalog) (map[string]entry, error) {
	b, l, r := byID(base), byID(local), byID(remote)
	ids := map[string]bool{}
	for k := range b {
		ids[k] = true
	}
	for k := range l {
		ids[k] = true
	}
	for k := range r {
		ids[k] = true
	}
	out := catalog{Format: 1}
	for id := range ids {
		old, mine, theirs := b[id], l[id], r[id]
		chosen := theirs
		if !same(old, mine) {
			if !same(old, theirs) && !same(mine, theirs) {
				return nil, fmt.Errorf("%w Mục: %s", conflict, old.Path)
			}
			chosen = mine
		}
		if chosen.Type != "" {
			out.Entries = append(out.Entries, chosen)
		}
	}
	items, e := index(out)
	if e != nil {
		return nil, errors.Join(conflict, e)
	}
	return items, nil
}

// Called with the journal locked. Network reads run outside the filesystem lock.
func (d *drive) refreshLocked() error {
	base := d.state.Base
	d.mu.Unlock()
	h, e := d.remote.head()
	current, old := catalog{Format: 1}, catalog{Format: 1}
	if e == nil && h != base {
		if h != "" {
			current, e = d.remote.list(h)
		}
		if e == nil && base != "" {
			old, e = d.remote.list(base)
		}
	}
	d.mu.Lock()
	if e != nil {
		return e
	}
	if d.openFiles > 0 || h == base {
		return nil
	}
	if base != d.state.Base {
		return conflict
	}
	items, e := merge(old, listing(d.state.Items), current)
	if e != nil {
		return e
	}
	before := d.state
	d.state.Base = h
	d.state.Items = items
	if e = d.save(); e != nil {
		d.state = before
	} else {
		d.directories = nil
	}
	return e
}
