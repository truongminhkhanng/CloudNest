import test from 'node:test';
import assert from 'node:assert/strict';
import { githubStore } from '../cloud/github.mjs';
import { driveApi } from '../drive.mjs';
import { randomUUID } from 'node:crypto';

test('GitHub adapter commits file and manifest together and retries competing head update', async t => {
  const savedFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = savedFetch; });
  let head = 'old', tree, manifest, committed, attempts = 0, creates = 0, isPrivate = true;
  const blobs = new Map();
  const filePaths = [];
  const fileSha = 'a'.repeat(40), manifestSha = 'b'.repeat(40);
  globalThis.fetch = async (url, init) => {
    const path = url.replace('https://api.github.com/repos/test/drive', '');
    const body = init.body && JSON.parse(init.body);
    let result;
    if (!path) result = { private: isPrivate };
    else if (path === '/git/ref/heads/main') result = { object: { sha: head } };
    else if (path === '/git/commits/' + head) result = { tree: { sha: 'tree-' + head } };
    else if (path === '/contents/cloudnest/db.json?ref=' + head) {
      if (!manifest) return Response.json({}, { status: 404 });
      result = { sha: manifestSha };
    } else if (path === '/contents/pc-nas.json?ref=' + head) return Response.json({}, { status: 404 });
    else if (path === '/git/blobs') {
      creates++;
      blobs.set(fileSha, body.content);
      result = { sha: fileSha };
    } else if (path.startsWith('/git/blobs/')) result = { content: blobs.get(path.slice(11)) };
    else if (path === '/git/trees/tree-' + head) result = { tree: [{ type: 'tree', path: 'cloudnest', sha: 'root' }] };
    else if (path === '/git/trees/root') result = { tree: [{ type: 'tree', path: 'files', sha: 'files' }] };
    else if (path === '/git/trees/files') result = { tree: [
      ...filePaths.map(path => ({ type: 'blob', path, mode: '100644', sha: fileSha })),
      { type: 'blob', path: 'readme.md', mode: '100644', sha: fileSha },
      { type: 'blob', path: randomUUID(), mode: '100644', sha: 'c'.repeat(40) }
    ] };
    else if (path === '/git/trees') {
      assert.equal(body.base_tree, 'tree-' + head);
      tree = body.tree;
      result = { sha: 'tree-new' };
    } else if (path === '/git/commits') {
      assert.deepEqual(body.parents, [head]);
      result = { sha: 'next' };
    } else if (path === '/git/refs/heads/main') {
      assert.equal(body.force, false);
      if (++attempts === 1) {
        head = 'competing';
        manifest = { folders: [{ id: 'old', name: 'Existing', parentId: null }], files: [] };
        blobs.set(manifestSha, Buffer.from(JSON.stringify(manifest)).toString('base64'));
        return Response.json({}, { status: 422 });
      }
      head = body.sha;
      committed = tree;
      filePaths.push(...tree.filter(e => e.path.startsWith('cloudnest/files/') && e.sha).map(e => e.path.split('/').pop()));
      manifest = JSON.parse(tree.find(e => e.path === 'cloudnest/db.json').content);
      blobs.set(manifestSha, Buffer.from(JSON.stringify(manifest)).toString('base64'));
      result = {};
    } else throw new Error('Unexpected test path');
    return Response.json(result);
  };
  const store = githubStore({ GITHUB_REPO: 'test/drive', GITHUB_BRANCH: 'main', GITHUB_TOKEN: 'synthetic-test-value' });
  const base = 'https://example.test';
  const req = new Request(base + '/api/files?name=test.txt', { method: 'POST', headers: { origin: base }, body: 'hello' });
  const res = await driveApi(req, store, randomUUID);
  assert.equal(res.status, 201);
  assert.equal(committed.length, 2);
  assert.equal(creates, 1);
  assert.equal(attempts, 2);
  const db = await store.read();
  assert.equal(db.folders.length, 1);
  assert.equal(db.files.length, 1);
  assert.equal(Buffer.from(await store.bytes(db.files[0].blobId)).toString(), 'hello');
  const folderUrl = base + '/api/folders/old';
  for (const [url, method] of [[folderUrl, 'DELETE'], [folderUrl + '/restore', 'POST']]) {
    const result = await driveApi(new Request(url, { method, headers: { origin: base } }), store, randomUUID);
    assert.equal(result.status, 200);
    const state = await store.read();
    assert.equal(state.trash.length, method === 'DELETE' ? 1 : 0);
    assert.equal(state.files.length, 1);
  }
  const copy = await driveApi(new Request(base + '/api/files?name=copy.txt', {
    method: 'POST', headers: { origin: base }, body: 'hello'
  }), store, randomUUID);
  const keep = await copy.json();
  const remove = async (path, body) => driveApi(new Request(base + path, {
    method: 'DELETE', headers: { origin: base }, body: JSON.stringify(body)
  }), store, randomUUID);
  for (const item of [db.files[0], keep]) {
    const state = await (await remove('/api/files/' + item.id)).json();
    const result = await remove('/api/trash', { trashVersion: state.trashVersion });
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).trash, []);
    const deleted = committed.filter(entry => entry.sha === null).map(entry => entry.path);
    assert.deepEqual(deleted, item === keep ? filePaths.map(path => 'cloudnest/files/' + path) : []);
    assert.ok(committed.some(entry => entry.path === 'cloudnest/db.json'));
  }
  isPrivate = false;
  await assert.rejects(() => store.read());
});

