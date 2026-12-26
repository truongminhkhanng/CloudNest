//go:build !windows

package main

func nativeOrder(parents []uint32, buckets bool) ([]uint32, bool, error) {
	return nil, false, nil
}
