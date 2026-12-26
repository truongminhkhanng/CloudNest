package main

import (
	"context"
	_ "embed"
	"encoding/binary"
	"errors"
	"sync"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
)

//go:embed cloudnest_catalog.wasm
var catalogModule []byte

// Each mounted process reuses one instance. Only indices cross the Wasm boundary.
var orderMu sync.Mutex
var orderModule api.Module
var orderRuntime wazero.Runtime

func orderIndices(parents []uint32, buckets bool) ([]uint32, error) {
	if len(parents) == 0 {
		return nil, nil
	}
	if uint64(len(parents)) > (1<<32-1)/8 {
		return nil, errors.New("Danh mục vượt bộ nhớ chỉ mục")
	}
	if order, used, err := nativeOrder(parents, buckets); used || err != nil {
		return order, err
	}
	orderMu.Lock()
	defer orderMu.Unlock()
	ctx := context.Background()
	if orderModule == nil {
		r := wazero.NewRuntime(ctx)
		mod, err := r.Instantiate(ctx, catalogModule)
		if err != nil {
			r.Close(ctx)
			return nil, err
		}
		orderRuntime, orderModule = r, mod
	}
	ptr, err := orderModule.ExportedFunction("prepare").Call(ctx, uint64(len(parents)))
	if err != nil {
		return nil, err
	}
	size := uint32(len(parents)) * 4
	input, ok := orderModule.Memory().Read(uint32(ptr[0]), size)
	if ptr[0] == 0 || !ok {
		return nil, errors.New("Không đủ bộ nhớ cho danh mục")
	}
	for i, parent := range parents {
		binary.LittleEndian.PutUint32(input[i*4:], parent)
	}
	fn := "resolve"
	if buckets {
		fn = "buckets"
	}
	result, err := orderModule.ExportedFunction(fn).Call(ctx)
	if err != nil {
		return nil, err
	}
	if result[0] == 0 {
		return nil, errors.New("Thư mục cha không hợp lệ")
	}
	data, ok := orderModule.Memory().Read(uint32(ptr[0])+size, size)
	if !ok {
		return nil, errors.New("Chỉ mục thư mục không hợp lệ")
	}
	order := make([]uint32, len(parents))
	for i := range order {
		order[i] = binary.LittleEndian.Uint32(data[i*4:])
	}
	return order, nil
}
