import compiled from '#catalog-module';

let instance;
function prepareFolders(folders) {
  const indices = new Map();
  for (const [i, folder] of folders.entries()) {
    if (!folder.id || indices.has(folder.id)) throw new Error('Invalid folder ID');
    indices.set(folder.id, i + 1);
  }
  const api = (instance ||= new WebAssembly.Instance(compiled)).exports;
  const { memory, prepare } = api;
  const start = prepare(folders.length) >>> 0;
  if (!start) throw new Error('Folder index allocation failed');
  const parents = new Uint32Array(memory.buffer, start, folders.length);
  for (const [i, folder] of folders.entries()) {
    const parent = (folder.parentId == null || folder.parentId === '') ? 0 : indices.get(folder.parentId);
    if (parent === undefined) throw new Error('Missing parent folder');
    parents[i] = parent;
  }
  return {api, start};
}

export function folderPaths(folders) {
  const paths = new Map([[null, '']]);
  if (!folders.length) return paths;
  const {api: {memory, resolve}, start} = prepareFolders(folders);
  if (!resolve()) throw new Error('Invalid folder hierarchy');
  // resolve may grow Wasm memory and invalidate earlier typed-array views.
  const order = new Uint32Array(memory.buffer, start + folders.length * 4, folders.length);
  for (const index of order) {
    const folder = folders[index - 1];
    const prefix = paths.get(folder.parentId);
    paths.set(folder.id, prefix ? prefix + '/' + folder.name : folder.name);
  }
  return paths;
}

const encoder = new TextEncoder();
const hex = Array.from({length: 256}, (_, i) => i.toString(16).padStart(2, '0'));

// Bound the scratch buffer to a batch, including when most records have saved IDs.
export function legacyIds(entries) {
  const ids = new Map();
  const pending = [];
  let size = 0;
  function flush() {
    if (!pending.length) return;
    const {memory, prepare_paths, legacy_ids} = (instance ||= new WebAssembly.Instance(compiled)).exports;
    const ptr = prepare_paths(size) >>> 0;
    if (!ptr) throw new Error('Path index allocation failed');
    const bytes = new Uint8Array(memory.buffer, ptr, size);
    const view = new DataView(bytes.buffer, ptr, size);
    let offset = 0;
    for (const {encoded} of pending) {
      view.setUint32(offset, encoded.length, true);
      bytes.set(encoded, offset + 4);
      offset += 4 + encoded.length;
    }
    const out = legacy_ids() >>> 0;
    if (!out) throw new Error('Invalid path index');
    const hashes = new Uint8Array(memory.buffer, out, pending.length * 20);
    for (const [i, {path}] of pending.entries()) {
      let id = 'nas-';
      for (const byte of hashes.subarray(i * 20, (i + 1) * 20)) id += hex[byte];
      ids.set(path, id);
    }
    pending.length = 0;
    size = 0;
  }
  for (const {id, path} of entries) {
    if (id) continue;
    if (typeof path !== 'string') throw new Error('Invalid NAS entry');
    const key = Array.from(path, ch => ch === 'İ' ? 'i' : ch.toLowerCase()).join('');
    const encoded = encoder.encode(key);
    if (size + encoded.length + 4 > 262144 || pending.length === 512) flush();
    pending.push({path, encoded});
    size += 4 + encoded.length;
  }
  flush();
  return ids;
}

// Map each folder to its outermost selected ancestor for one bulk operation.
export function selectedSubtrees(folders, selected) {
  const groups = new Map();
  if (!folders.length) return groups;
  const {api, start} = prepareFolders(folders);
  const offset = start + folders.length * 4;
  const labels = new Uint32Array(api.memory.buffer, offset, folders.length);
  for (const [i, folder] of folders.entries()) labels[i] = selected.has(folder.id) ? i + 1 : 0;
  if (!api.resolve_groups()) throw new Error('Invalid folder hierarchy');
  const result = new Uint32Array(api.memory.buffer, offset, folders.length);
  for (const [i, root] of result.entries()) {
    if (root) groups.set(folders[i].id, folders[root - 1].id);
  }
  return groups;
}
