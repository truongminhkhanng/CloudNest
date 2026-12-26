import { createRemoteJWKSet, jwtVerify } from 'jose';
import { driveApi, json } from '../drive.mjs';
import { githubBranchKind, githubBranches, githubStore, validBranch } from './github.mjs';

let keys, keyOrigin;

function selectedBranch(request, env) {
  const cookie = request.headers.get('Cookie') || '';
  const value = cookie.match(/(?:^|;\s*)cloudnest_branch=([^;]+)/)?.[1];
  try {
    const branch = value ? decodeURIComponent(value) : '';
    return validBranch(branch) ? branch : env.GITHUB_BRANCH;
  } catch { return env.GITHUB_BRANCH; }
}

function publicBranch(request, env) {
  const value = new URL(request.url).searchParams.get('branch') || '';
  return validBranch(value) ? value : env.GITHUB_BRANCH;
}

function branchCookie(branch) {
  return 'cloudnest_branch=' + encodeURIComponent(branch) + '; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax';
}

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
  if (!publicLink && url.pathname === '/api/branches' && request.method === 'GET') {
    try {
      const info = await githubBranches(env);
      const selected = selectedBranch(request, env);
      return json({ repo: env.GITHUB_REPO, defaultBranch: info.defaultBranch, selectedBranch: info.branches.includes(selected) ? selected : info.defaultBranch, branches: info.branches });
    } catch { return json({ error: 'Không thể đọc danh sách nhánh. Hãy kiểm tra repo private và quyền ghi.' }, 503); }
  }
  if (!publicLink && url.pathname === '/api/branch' && request.method === 'POST') {
    if (request.headers.get('origin') !== url.origin) return json({ error: 'Hãy mở lại dashboard để tiếp tục.' }, 403);
    try {
      const input = await request.json();
      const branch = typeof input?.branch === 'string' ? input.branch.trim() : '';
      if (!validBranch(branch)) return json({ error: 'Tên nhánh chưa hợp lệ.' }, 400);
      const kind = await githubBranchKind(env, branch);
      if (!kind) return json({ error: 'Nhánh đã thay đổi. Hãy quét lại danh sách.' }, 404);
      const response = json({ branch, kind });
      response.headers.set('Set-Cookie', branchCookie(branch));
      return response;
    } catch { return json({ error: 'Không thể chọn nhánh. Hãy thử lại sau.' }, 503); }
  }
  if (!publicLink && url.pathname === '/api/branch-kind' && request.method === 'GET') {
    try {
      const branch = url.searchParams.get('branch') || '';
      if (!validBranch(branch)) return json({ error: 'Tên nhánh chưa hợp lệ.' }, 400);
      const kind = await githubBranchKind(env, branch);
      return kind ? json({ branch, kind }) : json({ error: 'Nhánh đã thay đổi. Hãy quét lại danh sách.' }, 404);
    } catch { return json({ error: 'Không thể kiểm tra nhánh. Hãy thử lại sau.' }, 503); }
  }
  if (publicLink || url.pathname.startsWith('/api/')) {
    try {
      const pinned = url.searchParams.get('branch');
      if (!publicLink && pinned !== null && !validBranch(pinned)) return json({ error: 'Hãy chọn lại nhánh dữ liệu.' }, 400);
      if (!publicLink && request.method !== 'GET' && pinned === null) {
        return json({ error: 'Hãy tải lại trang để xác nhận nhánh trước khi lưu.' }, 409);
      }
      const branch = publicLink ? publicBranch(request, env) : pinned ?? selectedBranch(request, env);
      const storeEnv = { ...env, GITHUB_BRANCH: branch };
      return await driveApi(request, githubStore(storeEnv), () => crypto.randomUUID());
    }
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

