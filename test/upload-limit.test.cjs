const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { Miniflare, convertV4MiniflareOptions, Response: LocalResponse } = require('miniflare');

// Run the production upload and download handlers in workerd. Only the GitHub API is simulated.
test('100 MB multipart upload, atomic publication, streamed download and boundary checks', async t => {
  const blobs = new Map();
  const trees = new Map();
  let manifest, pendingManifest, head = 'initial', publications = 0;
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const repo = 'fixture/drive';
  const root = 'https://api.github.com/repos/' + repo;
  const reply = (body, status = 200) => new LocalResponse(JSON.stringify(body), { status });
  async function github(request) {
    const url = request.url;
    assert.ok(url === root || url.startsWith(root + '/'));
    const route = url.slice(root.length);
    const body = request.method === 'GET' ? undefined : await request.json();
    if (!route) return reply({ private: true });
    if (route === '/git/ref/heads/main') return reply({ object: { sha: head } });
    if (route === '/git/commits/' + head) return reply({ tree: { sha: 'base' } });
    if (route === '/contents/cloudnest/db.json?ref=' + head) return manifest ? reply({ sha: manifest }) : reply({}, 404);
    if (route === '/contents/pc-nas.json?ref=' + head) return reply({}, 404);
    if (route === '/git/blobs') {
      const bytes = Buffer.from(body.content, 'base64');
      assert.ok(bytes.length <= 4_000_000);
      const sha = digest(bytes);
      blobs.set(sha, bytes);
      return reply({ sha }, 201);
    }
    if (route.startsWith('/git/blobs/')) {
      const bytes = blobs.get(route.slice('/git/blobs/'.length));
      assert.ok(bytes);
      if (request.headers.get('accept') === 'application/vnd.github.raw+json') return new LocalResponse(bytes);
      return reply({ content: bytes.toString('base64') });
    }
    if (route === '/git/trees' && !body.base_tree) {
      const sha = digest(JSON.stringify(body.tree));
      trees.set(sha, body.tree.map(entry => ({ ...entry, size: blobs.get(entry.sha).length })));
      return reply({ sha }, 201);
    }
    if (route.startsWith('/git/trees/')) return reply({ tree: trees.get(route.slice('/git/trees/'.length)), truncated: false });
    if (route === '/git/trees') {
      const bytes = Buffer.from(body.tree.find(entry => entry.path === 'cloudnest/db.json').content);
      pendingManifest = digest(bytes);
      blobs.set(pendingManifest, bytes);
      return reply({ sha: 'next-tree' }, 201);
    }
    if (route === '/git/commits') return reply({ sha: 'commit-' + (publications + 1) }, 201);
    if (route === '/git/refs/heads/main') {
      head = body.sha;
      manifest = pendingManifest;
      publications++;
      return reply({});
    }
    throw new Error('Unexpected fixture route ' + route);
  }
  const project = path.resolve(__dirname, '..');
  const source = file => readFileSync(path.join(project, file), 'utf8');
  const config = source('wrangler.toml');
  const worker = new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1', port: 0,
    workers: [{ name: 'drive-test', compatibilityDate: /compatibility_date = "([^"]+)"/.exec(config)[1],
      compatibilityFlags: JSON.parse(/compatibility_flags = (\[[^\n]+\])/.exec(config)[1]), outboundService: github,
      modulesRoot: project, modules: [
        { type: 'ESModule', path: path.join(project, 'test-entry.mjs'), contents:
          "import {driveApi} from './drive.mjs'; import {githubStore} from './cloud/github.mjs';" +
          "export default {fetch(req) {return driveApi(req, githubStore({GITHUB_REPO:'fixture/drive',GITHUB_TOKEN:'fixture',GITHUB_BRANCH:'main'}), () => crypto.randomUUID());}}" },
        { type: 'CompiledWasm', path: path.join(project,'windows/cloudnest_catalog.wasm'), contents: readFileSync(path.join(project,'windows/cloudnest_catalog.wasm')) },
        { type: 'ESModule', path: path.join(project,'cloud/folder-paths.mjs'), contents: source('cloud/folder-paths.mjs').replace("'#catalog-module'", "'./catalog-worker.mjs'") },
        ...['drive.mjs', 'cloud/github.mjs', 'cloud/catalog-worker.mjs'].map(file => ({ type: 'ESModule', path: path.join(project, file), contents: source(file) }))
      ] }]
  }));
  t.after(() => worker.dispose());
  const { origin, hostname } = await worker.ready;
  assert.equal(hostname, '127.0.0.1');
  const post = (route, body) => fetch(origin + route, { method: 'POST', headers: { origin }, body });
  const state = async () => (await fetch(origin + '/api/state')).json();
  const { maxFileSize, uploadPartSize } = await state();
  assert.equal(maxFileSize, 100_000_000);
  assert.equal(uploadPartSize, 4_000_000);
  const expected = createHash('sha256');
  const parts = [];
  for (let offset = 0; offset < maxFileSize; offset += uploadPartSize) {
    const bytes = randomBytes(uploadPartSize);
    expected.update(bytes);
    const response = await post('/api/upload-parts', bytes);
    assert.equal(response.status, 201);
    parts.push(await response.json());
  }
  assert.equal(publications, 0);
  const complete = (size, parts) => post('/api/files/complete?name=large.bin', JSON.stringify({ size, parts }));
  assert.equal((await complete(maxFileSize + 1, parts)).status, 413);
  assert.equal((await complete(maxFileSize, parts.slice(1))).status, 400);
  const invalid = [{ ...parts[0], sha: parts[1].sha }, ...parts.slice(1)];
  assert.equal((await complete(maxFileSize, invalid)).status, 400);
  assert.equal((await state()).files.length, 0);
  const saved = await complete(maxFileSize, parts);
  assert.equal(saved.status, 201);
  const file = await saved.json();
  assert.equal(publications, 1);
  assert.equal(file.size, maxFileSize);
  assert.equal(file.storage, 'git-tree-v1');
  const savedDigest = expected.digest('hex');
  async function verifyDownload(route, size, hash) {
    const response = await fetch(origin + route);
    assert.equal(response.status, 200);
    const actual = createHash('sha256');
    let received = 0;
    for await (const bytes of response.body) { received += bytes.length; actual.update(bytes); }
    assert.equal(received, size);
    assert.equal(actual.digest('hex'), hash);
  }
  await verifyDownload('/api/files/' + file.id, maxFileSize, savedDigest);
  const { share } = await (await post('/api/files/' + file.id + '/share')).json();
  await verifyDownload('/s/' + share, maxFileSize, savedDigest);
  const single = randomBytes(uploadPartSize);
  const staged = await post('/api/upload-parts', single);
  assert.equal(staged.status, 201);
  const singlePart = await staged.json();
  const singleSaved = await post('/api/files/complete?name=single.jpg', JSON.stringify({ size: single.length, parts: [singlePart] }));
  assert.equal(singleSaved.status, 201);
  const singleFile = await singleSaved.json();
  assert.equal(singleFile.storage, undefined);
  assert.equal(singleFile.blobId, singlePart.sha);
  await verifyDownload('/api/files/' + singleFile.id, single.length, digest(single));

  const raw = randomBytes(uploadPartSize + 1);
  const rawResponse = await post('/api/files?name=raw.bin', raw);
  assert.equal(rawResponse.status, 201);
  await verifyDownload('/api/files/' + (await rawResponse.json()).id, raw.length, digest(raw));
  assert.equal((await post('/api/upload-parts', raw)).status, 413);
});
