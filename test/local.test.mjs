import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('nested folders, persistent file bytes, private URLs and revocation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cloudnest-test-'));
  let child, base;
  async function start() {
    child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
      env: { ...process.env, PORT: '0', CLOUDNEST_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit']
    });
    const [line] = await once(child.stdout, 'data');
    base = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  }
  async function stop() {
    if (!child || child.exitCode !== null) return;
    const closed = once(child, 'exit');
    child.kill();
    await closed;
    child = null;
  }
  t.after(async () => { await stop(); await rm(dir, { recursive: true, force: true }); });
  await writeFile(join(dir, 'db.json'), JSON.stringify({ folders: [{ id: 'images', name: 'Images', parentId: null }], files: [] }));
  await start();
  const api = (path, method = 'GET', body) => fetch(base + path, { method, headers: { origin: base }, body });
  for (const path of ['/', '/index.html', '/drive.css', '/drive.js', '/api/state', '/missing']) {
    const response = await api(path);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex');
    if (path === '/') assert.match(await response.text(), /<meta name="robots" content="noindex">/);
  }
  const icon = await api('/favicon.svg');
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get('content-type'), /^image\/svg\+xml/);
  assert.equal(icon.headers.get('x-robots-tag'), 'noindex');
  assert.match(await icon.text(), /<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  const robots = await api('/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get('content-type'), /^text\/plain/);
  assert.match(await robots.text(), /User-agent: \*\s+Disallow:\s*$/);
  const folder = async (name, parentId) => {
    const res = await api('/api/folders', 'POST', JSON.stringify({ name, parentId }));
    assert.equal(res.status, 201);
    return res.json();
  };
  const parent = await folder('Tài liệu', 'images');
  const nested = await folder('Tháng 12', parent.id);
  const bytes = Buffer.from([137, 80, 78, 71, 0, 255, 17]);
  const path = '/api/files?' + new URLSearchParams({ name: 'ảnh thử.png', parentId: nested.id });
  const upload = await api(path, 'POST', bytes);
  assert.equal(upload.status, 201);
  const file = await upload.json();
  assert.equal(file.share, null);
  assert.equal((await api(path, 'POST', bytes)).status, 409);
  assert.equal((await api('/api/files?name=test&parentId=missing', 'POST', bytes)).status, 404);
  assert.equal((await api('/api/files?name=big', 'POST', Buffer.alloc(100_000_001))).status, 413);
  assert.equal((await api('/files/db.json')).status, 404);
  assert.equal((await fetch(base + '/api/folders', { method: 'POST', body: '{}' })).status, 403);
  const sharePath = '/api/files/' + file.id + '/share';
  const publicPath = '/s/' + (await (await api(sharePath, 'POST')).json()).share;
  await stop();
  await start();
  const state = await (await api('/api/state')).json();
  assert.equal(state.folders.length, 3);
  assert.equal(state.files[0].parentId, nested.id);
  for (const url of ['/api/files/' + file.id, publicPath]) {
    const res = await api(url);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
  }
  assert.equal((await api(sharePath, 'DELETE')).status, 200);
  assert.equal((await api(publicPath)).status, 404);
  const activeLink = '/s/' + (await (await api(sharePath, 'POST')).json()).share;
  const folderUrl = '/api/folders/' + parent.id;
  const trashed = await (await api(folderUrl, 'DELETE')).json();
  assert.deepEqual(trashed.folders.map(item => item.id), ['images']);
  assert.equal(trashed.files.length, 0);
  assert.equal(trashed.trash[0].size, bytes.length);
  assert.equal((await api(activeLink)).status, 404);
  assert.equal((await api('/api/files/' + file.id)).status, 404);
  assert.equal((await api(folderUrl, 'DELETE')).status, 404);
  assert.equal((await api('/api/folders/images', 'DELETE')).status, 200);
  assert.equal((await api(folderUrl + '/restore', 'POST')).status, 409);
  await stop();
  await start();
  assert.equal((await api('/api/folders/images/restore', 'POST')).status, 200);
  const other = await folder('Tài liệu', 'images');
  const restored = await (await api(folderUrl + '/restore', 'POST')).json();
  assert.equal(restored.trash.length, 0);
  assert.equal(restored.folders.find(f => f.id === parent.id).name, 'Tài liệu (khôi phục 1)');
  assert.equal(restored.folders.find(f => f.id === other.id).name, 'Tài liệu');
  assert.equal(restored.files[0].parentId, nested.id);
  assert.equal((await api(activeLink)).status, 404);
  assert.deepEqual(Buffer.from(await (await api('/api/files/' + file.id)).arrayBuffer()), bytes);
  const fileUrl = '/api/files/' + file.id;
  const patch = (url, fields) => api(url, 'PATCH', JSON.stringify(fields));
  assert.equal((await patch(folderUrl, { parentId: nested.id })).status, 409);
  assert.equal((await patch(folderUrl, { name: other.name })).status, 409);
  assert.equal((await patch(folderUrl, { name: 'Bản mới', parentId: other.id })).status, 200);
  const movedLink = '/s/' + (await (await api(sharePath, 'POST')).json()).share;
  assert.equal((await patch(fileUrl, { name: 'Tài liệu', parentId: 'images' })).status, 409);
  assert.equal((await patch(fileUrl, { name: 'Bản in.png', parentId: null })).status, 200);
  await stop();
  await start();
  const moved = await (await api('/api/state')).json();
  assert.deepEqual([moved.files[0].name, moved.files[0].parentId], ['Bản in.png', null]);
  assert.equal(moved.folders.find(f => f.id === nested.id).parentId, parent.id);
  assert.equal(moved.folders.find(f => f.id === parent.id).parentId, other.id);
  assert.deepEqual(Buffer.from(await (await api(movedLink)).arrayBuffer()), bytes);
  const bin = await (await api(fileUrl, 'DELETE')).json();
  assert.equal(bin.trash[0].kind, 'files');
  assert.equal((await api(movedLink)).status, 404);
  await folder('Bản in.png', null);
  const recovered = await (await api(fileUrl + '/restore', 'POST')).json();
  assert.equal(recovered.files[0].name, 'Bản in (khôi phục 1).png');
  assert.equal(recovered.files[0].share, null);
  assert.deepEqual(Buffer.from(await (await api(fileUrl)).arrayBuffer()), bytes);
  const target = await folder('Đích', null);
  const first = await folder('Một', null);
  const second = await folder('Hai', null);
  await folder('Hai', target.id);
  const batch = (action, ids, parentId) => api('/api/selection', 'POST', JSON.stringify({ action, ids, parentId }));
  assert.equal((await batch('move', [first.id, second.id], target.id)).status, 409);
  assert.equal((await batch('trash', [first.id, 'missing'])).status, 409);
  const unchanged = await (await api('/api/state')).json();
  assert.equal(unchanged.folders.find(item => item.id === first.id).parentId, null);
  assert.equal((await api('/api/folders','POST',JSON.stringify({name:'Con', parentId:first.id}))).status, 400);
  const childFolder = await folder('Thư mục con', first.id);
  assert.equal((await batch('move', [first.id, childFolder.id], childFolder.id)).status, 409);
  const grouped = await (await batch('move', [childFolder.id, first.id, file.id], target.id)).json();
  assert.equal(grouped.folders.find(item => item.id === first.id).parentId, target.id);
  assert.equal(grouped.folders.find(item => item.id === childFolder.id).parentId, first.id);
  assert.equal(grouped.files.find(item => item.id === file.id).parentId, target.id);
  const discarded = await (await batch('trash', [first.id, childFolder.id, file.id])).json();
  assert.deepEqual(discarded.trash.map(item => item.id), [first.id, file.id]);
  const restoredTree = await (await api('/api/folders/' + first.id + '/restore', 'POST')).json();
  assert.equal(restoredTree.folders.find(item => item.id === childFolder.id).parentId, first.id);
  const nestedFile = await (await api('/api/files?name=nested&parentId=' + childFolder.id, 'POST', bytes)).json();
  const keep = await (await api('/api/files?name=keep', 'POST', bytes)).json();
  const purge = version => api('/api/trash', 'DELETE', JSON.stringify({ trashVersion: version }));
  const full = await (await api('/api/folders/' + first.id, 'DELETE')).json();
  assert.equal(full.trash.length, 2);
  assert.equal((await purge()).status, 400);
  assert.equal((await purge(-1)).status, 400);
  assert.equal((await fetch(base + '/api/trash', { method: 'DELETE',
    headers: { origin: 'https://example.test' }, body: JSON.stringify({ trashVersion: full.trashVersion }) })).status, 403);
  assert.equal((await purge(restoredTree.trashVersion)).status, 409);
  assert.deepEqual((await (await api('/api/state')).json()).trash, full.trash);
  assert.deepEqual((await (await purge(full.trashVersion)).json()).trash, []);
  await stop();
  await start();
  assert.deepEqual((await (await api('/api/state')).json()).trash, []);
  for (const item of [nestedFile, file]) {
    assert.equal((await api('/api/files/' + item.id)).status, 404);
    assert.equal((await api('/api/files/' + item.id + '/restore', 'POST')).status, 404);
    await assert.rejects(readFile(join(dir, 'blobs', item.blobId)), { code: 'ENOENT' });
  }
  assert.equal((await api('/api/folders/' + first.id + '/restore', 'POST')).status, 404);
  assert.equal((await api(movedLink)).status, 404);
  assert.deepEqual(Buffer.from(await (await api('/api/files/' + keep.id)).arrayBuffer()), bytes);
  await writeFile(join(dir, 'db.json'), 'invalid');
  assert.equal((await api('/api/state')).status, 503);
  assert.equal(await readFile(join(dir, 'db.json'), 'utf8'), 'invalid');
});