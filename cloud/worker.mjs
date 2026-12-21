import { createRemoteJWKSet, jwtVerify } from 'jose';
import { driveApi, json } from '../drive.mjs';
import { githubStore } from './github.mjs';

let keys, keyOrigin;
async function route(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/robots.txt' && ['GET', 'HEAD'].includes(request.method)) {
    return env.ASSETS.fetch(request);
  }
  const publicLink = request.method === 'GET' && /^\/s\/[\w-]+$/.test(url.pathname);
  if (!publicLink) {
    if (!/^https:\/\/[a-z\d-]+\.cloudflareaccess\.com$/.test(env.ACCESS_ISSUER || '') || !env.ACCESS_AUD) {
      return json({ error: 'Quản trị viên cần cấu hình đăng nhập.' }, 503);
    }
    try {
      if (keyOrigin !== env.ACCESS_ISSUER) {
        keys = createRemoteJWKSet(new URL(env.ACCESS_ISSUER + '/cdn-cgi/access/certs'));
        keyOrigin = env.ACCESS_ISSUER;
      }
      await jwtVerify(request.headers.get('Cf-Access-Jwt-Assertion') || '', keys, {
        issuer: env.ACCESS_ISSUER, audience: env.ACCESS_AUD, algorithms: ['RS256'], requiredClaims: ['exp', 'sub', 'email']
      });
    } catch { return json({ error: 'Hãy đăng nhập để mở kho lưu trữ.' }, 401); }
  }
  if (publicLink || url.pathname.startsWith('/api/')) {
    try { return await driveApi(request, githubStore(env), () => crypto.randomUUID()); }
    catch { return json({ error: 'Quản trị viên cần kiểm tra cấu hình kho lưu trữ.' }, 503); }
  }
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    const result = await route(request, env);
    const response = new Response(result.body, result);
    response.headers.set('X-Robots-Tag', 'noindex');
    return response;
  }
};

