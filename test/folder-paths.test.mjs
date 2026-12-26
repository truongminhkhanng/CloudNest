import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from "node:crypto";
import { folderPaths, legacyIds } from '../cloud/folder-paths.mjs';

test('Rust folder order supports child-first manifests and rejects invalid relationships', () => {
  const root = {id:'a', name:'Ảnh', parentId:null};
  const child = {id:'b', name:'Mẫu', parentId:'a'};
  assert.equal(folderPaths([child, root]).get('b'), 'Ảnh/Mẫu');
  for (const parentId of [undefined, '']) {
    assert.equal(folderPaths([child, {...root, parentId}]).get('b'), 'Ảnh/Mẫu');
  }
  assert.throws(() => folderPaths([child]), /parent/i);
  assert.throws(() => folderPaths([root, root]), /ID/);
  assert.throws(() => folderPaths([child, {...root, parentId:'b'}]), /hierarchy/);
  assert.equal(folderPaths([root]).get('a'), 'Ảnh');
});

test('legacy NAS IDs retain Git blob identity across multiple batches', () => {
  const entries = Array.from({length: 1030}, (_, i) => ({path: 'Ảnh/İΣ😀-' + i}));
  entries.push({id:'saved', path:'ignored'});
  const result = legacyIds(entries);
  assert.equal(result.size, 1030);
  for (const {path} of entries.slice(0, -1)) {
    const key = Array.from(path, c => c === 'İ' ? 'i' : c.toLowerCase()).join('');
    const expected = createHash('sha1').update('blob ' + Buffer.byteLength(key) + '\0' + key).digest('hex');
    assert.equal(result.get(path), 'nas-' + expected);
  }
});

test('bulk move and trash preserve nested selections, order, conflict and share semantics', async () => {
  const { driveApi } = await import('../drive.mjs');
  const db = {folders: [
    {id:'b', name:'Con', parentId:'a'}, {id:'a', name:'Ảnh', parentId:null},
    {id:'t', name:'Đích', parentId:null}
  ], files: [
    {id:'f', name:'Một', parentId:'b', size:1, share:'old'},
    {id:'g', name:'Hai', parentId:null, size:2, share:'link'}
  ]};
  const store = {change: fn => fn(db)};
  const call = (action, ids, parentId) => driveApi(new Request('https://example.test/api/selection', {
    method:'POST', headers:{origin:'https://example.test'}, body:JSON.stringify({action,ids,parentId})
  }), store);
  assert.equal((await call('move',['a','b'],'b')).status, 409);
  assert.equal((await call('move',['b','f','a'],'t')).status, 200);
  assert.deepEqual(db.folders.map(item => item.parentId), ['a','t',null]);
  assert.equal((await call('trash',['a','missing'])).status, 409);
  assert.equal(db.files[0].share, 'old');
  assert.equal((await call('trash',['f','g','a','b'])).status, 200);
  assert.deepEqual(db.trash.map(x => x.id), ['g','a']);
  assert.deepEqual(db.trash[1].folders.map(x => x.id), ['b','a']);
  assert.deepEqual(db.trash[1].files.map(x => x.share), [null]);
  assert.equal(db.trashVersion, 2);
  assert.deepEqual(db.folders.map(x => x.id), ['t']);
});
