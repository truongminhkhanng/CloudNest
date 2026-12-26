package main

import "strings"

type directoryRange struct {
	start, count int
}

type directoryIndex struct {
	ranges map[string]directoryRange
	keys   []string
}

func newDirectoryIndex(items map[string]entry) (*directoryIndex, error) {
	type bucket struct {
		parent string
		count  int
	}
	ids := make(map[string]uint32)
	var buckets []bucket
	keys := make([]string, 0, len(items))
	parents := make([]uint32, 0, len(items))
	for k := range items {
		parent := ""
		if slash := strings.LastIndexByte(k, '/'); slash >= 0 {
			parent = k[:slash]
		}
		id, exists := ids[parent]
		if !exists {
			id = uint32(len(buckets))
			ids[parent] = id
			buckets = append(buckets, bucket{parent: parent})
		}
		buckets[id].count++
		keys = append(keys, k)
		parents = append(parents, id)
	}
	order, err := orderIndices(parents, true)
	if err != nil {
		return nil, err
	}
	index := &directoryIndex{ranges: make(map[string]directoryRange, len(buckets)), keys: make([]string, len(keys))}
	offset := 0
	for _, b := range buckets {
		index.ranges[b.parent] = directoryRange{offset, b.count}
		offset += b.count
	}
	for i, pos := range order {
		index.keys[i] = keys[pos]
	}
	return index, nil
}

func (index *directoryIndex) children(parent string) []string {
	r := index.ranges[parent]
	return index.keys[r.start : r.start+r.count]
}
