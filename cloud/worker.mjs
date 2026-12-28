import { createRemoteJWKSet, jwtVerify } from 'jose';
import { json } from '../drive.mjs';
import { repositoryRoute } from './repositories.mjs';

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
  if (publicLink || url.pathname.startsWith('/api/')) return repositoryRoute(request, env);
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    let result;
    try { result = await route(request, env); }
    catch { result = json({ error: 'Không thể xử lý yêu cầu. Hãy thử lại.' }, 500); }
    const response = new Response(result.body, result);
    response.headers.set('X-Robots-Tag', 'noindex');
    return response;
  }
};

