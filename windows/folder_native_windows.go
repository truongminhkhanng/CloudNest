package main

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"syscall"
	"unsafe"
)

var catalogLibrary = sync.OnceValues(func() (*syscall.DLL, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	file := filepath.Join(filepath.Dir(exe), "cloudnest_catalog.dll")
	if _, err := os.Stat(file); os.IsNotExist(err) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	return syscall.LoadDLL(file)
})

func catalogProc(name string) (*syscall.Proc, error) {
	lib, err := catalogLibrary()
	if lib == nil || err != nil {
		return nil, err
	}
	return lib.FindProc(name)
}

var loadFolderOrder = sync.OnceValues(func() (*syscall.Proc, error) { return catalogProc("cloudnest_order_v2") })

func nativeOrder(parents []uint32, buckets bool) ([]uint32, bool, error) {
	proc, err := loadFolderOrder()
	if proc == nil || err != nil {
		return nil, false, err
	}
	order := make([]uint32, len(parents))
	// The synchronous Rust call borrows disjoint buffers and retains neither pointer.
	var mode uintptr
	if buckets {
		mode = 1
	}
	ok, _, _ := proc.Call(uintptr(unsafe.Pointer(&parents[0])), uintptr(unsafe.Pointer(&order[0])), uintptr(len(parents)), mode)
	runtime.KeepAlive(parents)
	runtime.KeepAlive(order)
	if ok == 0 {
		return nil, true, errors.New("Thư mục cha không hợp lệ")
	}
	return order, true, nil
}
