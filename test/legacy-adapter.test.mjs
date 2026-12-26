import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { driveApi } from '../drive.mjs';
import { githubStore } from '../cloud/github.mjs';

const sha = bytes => createHash('sha1').update(Buffer.from('blob ' + bytes.length + '\0')).update(bytes).digest('hex');
const catalog = Buffer.from(JSON.stringify({ format: 1, entries: [
  { path: 'Images', type: 'dir', size: 0, parts: [] },
  { path: 'Images/photo.txt', type: 'file', size: 5, parts: [sha(Buffer.from('hello'))] }
] }));
const catalogSha = sha(catalog), partSha = sha(Buffer.from('hello'));
const treeSha = 'a'.repeat(40), head = 'b'.repeat(40), nextTree = 'c'.repeat(40), nextCommit = 'd'.repeat(40);
const calls = [];
let currentCatalog = catalogSha, currentMeta;
const blobs = new Map([[catalogSha, catalog], [partSha, Buffer.from('hello')]]);
let pending;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url), path = u.pathname.replace('/repos/test/nas', '');
  calls.push(path);
  const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
  if (path === '') return json({ private: true, default_branch: 'main' });
  if (path === '/git/ref/heads/legacy') return json({ object: { sha: head } });
  if (path === '/git/commits/' + head) return json({ tree: { sha: treeSha } });
  if (path === '/contents/cloudnest/db.json') return new Response('{}', { status: 404 });
  if (path === '/contents/pc-nas.json') return json({ sha: currentCatalog });
  if (path === '/contents/cloudnest/legacy-web.json') return currentMeta ? json({sha:currentMeta}) : new Response(null, {status:404});
  if (path.startsWith('/git/blobs/')) return json({ content: blobs.get(path.split('/').pop()).toString('base64') });
  if (path === '/git/trees') {
    const { tree } = JSON.parse(init.body);
    assert.ok(tree.every(e => ['pc-nas.json', 'cloudnest/legacy-web.json'].includes(e.path) || e.path.startsWith('parts/')));
    pending = tree.filter(entry => entry.content).map(entry => {
      const bytes = Buffer.from(entry.content);
      const id = sha(bytes);
      blobs.set(id, bytes);
      return [entry.path, id];
    });
    return json({ sha: nextTree });
  }
  if (path === '/git/commits') return json({ sha: nextCommit });
  if (path === '/git/refs/heads/legacy') {
    const tree = Object.fromEntries(pending);
    currentCatalog = tree['pc-nas.json'];
    currentMeta = tree['cloudnest/legacy-web.json'];
    return json({ object: { sha: nextCommit } });
  }
  throw new Error('unexpected ' + path + ' ' + (init.method || 'GET'));
};
const store = githubStore({ GITHUB_REPO: 'test/nas', GITHUB_TOKEN: 'fixture', GITHUB_BRANCH: 'legacy' });
const db = await store.read();
assert.equal(db.folders[0].name, 'Images');
assert.equal(db.files[0].storage, 'legacy-parts-v1');
assert.deepEqual(new Uint8Array(await new Response(await store.bytes(db.files[0].blobId, db.files[0].storage, db.files[0].legacyParts)).arrayBuffer()), new Uint8Array(Buffer.from('hello')));
assert.ok(calls.includes('/contents/pc-nas.json'));
assert.equal(db.folders[0].id, 'nas-' + sha(Buffer.from('images')));
await store.change(db => {
  const file = { id: 'new-file', name: 'another.txt', parentId: null, size: 5 };
  db.files.push(file);
  return file;
}, { id: 'new-file', parts: [partSha] });
assert.ok(calls.includes('/git/refs/heads/legacy'));
assert.deepEqual((await store.read()).files.find(file => file.id === 'new-file').legacyParts, [partSha]);
const request = (path, method = 'GET') => driveApi(new Request('https://drive.test' + path, {
  method, headers: { origin: 'https://drive.test' }
}), store, () => 'fixture-share');
const fileId = db.files[0].id;
const fileRoute = '/api/files/' + fileId;
assert.equal((await request(fileRoute + '/share', 'POST')).status, 200);
assert.equal(await (await request('/s/fixture-share')).text(), 'hello');
assert.equal((await request(fileRoute + '/share', 'DELETE')).status, 200);
assert.equal((await request('/s/fixture-share')).status, 404);
await request(fileRoute + '/share', 'POST');
assert.equal((await request('/api/folders/' + db.folders[0].id, 'DELETE')).status, 200);
assert.equal((await store.read()).trash[0].files[0].id, fileId);
assert.equal((await request('/s/fixture-share')).status, 404);
assert.equal((await request('/api/folders/' + db.folders[0].id + '/restore', 'POST')).status, 200);
assert.equal(await (await request(fileRoute)).text(), 'hello');
assert.equal((await store.read()).trash.length, 0);
assert.equal((await request('/s/fixture-share')).status, 404);
console.log('legacy upload, share, revoke, trash and restore ok');
