import test from 'node:test';
import assert from 'node:assert/strict';
import { githubBranches, githubBranchKind } from '../cloud/github.mjs';

test('scan pages of private branches and inspect only the chosen ref', async t => {
  const env = { GITHUB_REPO: 'test/nas', GITHUB_BRANCH: 'main', GITHUB_TOKEN: 'fixture' };
  const selected = 'nas/ảnh#1';
  const ref = '/git/ref/heads/nas/' + encodeURIComponent('ảnh#1');
  const log = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = url.slice('https://api.github.com/repos/test/nas'.length);
    log.push([init.method, path]);
    if (!path) return Response.json({ private: true, default_branch: 'main' });
    if (path === '/branches?per_page=100&page=1') return Response.json(Array.from({ length: 100 }, (_, i) => ({ name: 'work-' + i })));
    if (path === '/branches?per_page=100&page=2') return Response.json([{ name: selected }]);
    if (path === ref) return Response.json({ object: { sha: 'abc' } });
    if (path === '/contents/pc-nas.json?ref=abc') return new Response();
    return new Response(null, { status: 404 });
  });
  const { branches } = await githubBranches(env);
  assert.equal(branches.length, 101);
  assert.equal(branches.at(-1), selected);
  assert.equal(log.length, 3);
  log.length = 0;
  assert.equal(await githubBranchKind(env, selected), 'legacy');
  assert.deepEqual(log, [['GET', ''], ['GET', ref], ['HEAD', '/contents/cloudnest/db.json?ref=abc'], ['HEAD', '/contents/pc-nas.json?ref=abc']]);
  assert.equal(await githubBranchKind(env, 'removed'), null);
});
