import test from 'node:test';
import assert from 'node:assert/strict';
import {repositoryRoute} from '../cloud/repositories.mjs';

test('two repositories on main have isolated catalogs, uploads and shared links', async t => {
  const env = {GITHUB_REPO:'org/one', GITHUB_REPOS:'org/two', GITHUB_BRANCH:'main', GITHUB_TOKEN:'test'};
  const origin = 'https://example.test';
  const request = (path, method='GET', headers={origin}, body) => repositoryRoute(new Request(origin + path, {method, headers, body}), env);
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const seen = [];
  let writable = true;
  globalThis.fetch = async (url, init) => {
    const [,repo,rest] = /^https:\/\/api.github.com\/repos\/org\/(one|two)(.*)$/.exec(url);
    seen.push(repo);
    if (!rest) return Response.json({private:true, default_branch:'main', permissions:{push:writable}});
    if (rest.startsWith('/branches?')) return Response.json([{name:'main'}]);
    if (rest === '/git/ref/heads/main') return Response.json({object:{sha:'head'}});
    if (rest === '/git/commits/head') return Response.json({tree:{sha:'tree'}});
    const sha = 'a'.repeat(40);
    if (rest.startsWith('/contents/cloudnest/db.json?')) return Response.json({sha});
    if (rest === '/git/blobs/' + sha) {
      const db = {files:[],folders:[{id:'same-id',name:repo,parentId:null}]};
      return Response.json({content:Buffer.from(JSON.stringify(db)).toString('base64')});
    }
    if (rest === '/git/blobs' && init.method === 'POST') return Response.json({sha});
    throw new Error('Unexpected fixture request');
  };
  assert.deepEqual((await (await request('/api/drives')).json()).repositories, ['org/one','org/two']);
  assert.equal((await request('/api/connect?repo=org/two','POST',{origin:'https://another.test'})).status,403);
  assert.equal((await request('/s/example?repo=org/other&branch=main')).status,403);
  assert.equal((await request('/api/state?repo=org/two')).status,400);
  assert.deepEqual(seen,[]);
  assert.equal((await request('/api/connect?repo=org/two','POST')).status,200);
  writable = false;
  assert.equal((await request('/api/connect?repo=org/two','POST')).ok,false);
  writable = true;
  for (const repo of ['one','two']) {
    seen.length = 0;
    const scope = '?repo=org/' + repo + '&branch=main';
    const state = await (await request('/api/state'+scope)).json();
    assert.equal(state.repo,'org/'+repo);
    assert.equal(state.folders[0].name,repo);
    assert.equal((await request('/s/absent'+scope)).status,404);
    assert.equal((await request('/api/upload-parts'+scope,'POST',{origin},'hello')).ok,true);
    assert.deepEqual([...new Set(seen)],[repo]);
  }
});
