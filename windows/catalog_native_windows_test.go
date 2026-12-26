package main

import (
	"os"
	"testing"
)

func TestPackagedRustDLL(t *testing.T) {
	if os.Getenv("CLOUDNEST_TEST_NATIVE") != "1" {
		t.Skip("run alongside packaged DLL")
	}
	order, used, err := nativeOrder([]uint32{2, 0}, false)
	if !used || err != nil || len(order) != 2 || order[0] != 2 {
		t.Fatalf("native order: %v %v %v", order, used, err)
	}
	order, used, err = nativeOrder([]uint32{1, 0, 1}, true)
	if !used || err != nil || len(order) != 3 || order[0] != 1 {
		t.Fatalf("native directory index: %v %v %v", order, used, err)
	}
}
