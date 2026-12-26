// Run from the project root with node rust/bench-folders.mjs.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { folderPaths } from '../cloud/folder-paths.mjs';

function previous(folders) {
  const paths = new Map([[null, '']]);
  const pending = [...folders];
  while (pending.length) {
    const folder = pending.shift();
    if (!paths.has(folder.parentId)) { pending.push(folder); continue; }
    paths.set(folder.id, [paths.get(folder.parentId), folder.name].filter(Boolean).join('/'));
  }
  return paths;
}
function median(fn, folders) {
  fn(folders);
  const times = [];
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    fn(folders);
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[3].toFixed(2);
}
for (const [layout, depth, width, reverse] of [
  ['small', 2, 10, false], ['parent-first', 40, 100, false], ['child-first', 40, 100, true],
]) {
  const folders = [];
  for (let level = 0; level < depth; level++) {
    for (let tree = 0; tree < width; tree++) {
      folders.push({ id: tree + ':' + level, name: 'Tầng-' + level,
        parentId: level ? tree + ':' + (level - 1) : null });
    }
  }
  if (reverse) folders.reverse();
  const old = previous(folders), current = folderPaths(folders);
  for (const folder of folders) assert.equal(current.get(folder.id), old.get(folder.id));
  console.log(layout, folders.length, 'folders: JS', median(previous, folders), 'ms, Rust/Wasm', median(folderPaths, folders), 'ms');
}
