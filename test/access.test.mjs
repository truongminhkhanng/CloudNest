import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';
import worker from '../cloud/worker.mjs';

test('Access session accepts the configured application and rejects expired or foreign sessions',async t=>{
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const key={...await exportJWK(publicKey),kid:'fixture',alg:'RS256'};
  const env={ACCESS_ISSUER:'https://fixture.cloudflareaccess.com',ACCESS_AUD:'cloudnest-test',
    ASSETS:{fetch:()=>new Response('dashboard')}};
  const commits = [];
  t.mock.method(globalThis,'fetch',async (url, options)=>{
    if (String(url).startsWith('https://api.github.com/repos/fixture/drive')) {
      const path = new URL(url).pathname.slice('/repos/fixture/drive'.length);
      if (!path) return Response.json({private:true});
      if (path === '/git/ref/heads/alpha') return Response.json({object:{sha:'head'}});
      if (path === '/git/commits/head') return Response.json({tree:{sha:'base'}});
      if (path.startsWith('/contents/')) return new Response(null,{status:404});
      if (path === '/git/trees' || path === '/git/commits') return Response.json({sha:'next'});
      if (options.method === 'PATCH') {
        commits.push(path);
        return Response.json({});
      }
      throw new Error('Unexpected fixture path ' + path);
    }
    assert.equal(String(url),env.ACCESS_ISSUER+'/cdn-cgi/access/certs');
    return Response.json({keys:[key]});
  });
  function token(aud,exp){return new SignJWT({sub:'fixture',email:'reader@example.invalid'})
    .setProtectedHeader({alg:'RS256',kid:'fixture'}).setIssuer(env.ACCESS_ISSUER).setAudience(aud)
    .setIssuedAt().setExpirationTime(exp).sign(privateKey);}
  async function status(jwt){const response=await worker.fetch(new Request('https://drive.test/',{headers:jwt?{'Cf-Access-Jwt-Assertion':jwt}:{}}),env);
    assert.equal(response.headers.get('x-robots-tag'),'noindex');return response.status;}
  assert.equal(await status(),401);
  assert.equal(await status(await token(env.ACCESS_AUD,'30d')),200);
  assert.equal(await status(await token('other-app','30d')),401);
  assert.equal(await status(await token(env.ACCESS_AUD,1)),401);
  Object.assign(env,{GITHUB_REPO:'fixture/drive',GITHUB_BRANCH:'main',GITHUB_TOKEN:'fixture'});
  const jwt = await token(env.ACCESS_AUD,'30d');
  const createFolder = query => worker.fetch(new Request('https://drive.test/api/folders' + query, {
    method:'POST', headers:{origin:'https://drive.test',cookie:'cloudnest_branch=beta','Cf-Access-Jwt-Assertion':jwt},
    body:JSON.stringify({name:'Report'})
  }),env);
  assert.equal((await createFolder('')).status,409);
  assert.equal((await createFolder('?branch=alpha')).status,201);
  assert.deepEqual(commits,['/git/refs/heads/alpha']);
});
test('unexpected asset failure retains noindex', async () => {
  const env = { ASSETS: { fetch() { throw new Error('test failure'); } } };
  const response = await worker.fetch(new Request('https://drive.test/robots.txt'), env);
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex');
});
