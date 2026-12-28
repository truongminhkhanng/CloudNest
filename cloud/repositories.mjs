import { driveApi, json } from '../drive.mjs';
import { githubBranchKind, githubBranches, githubStore, validBranch } from './github.mjs';

const repoPattern = /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i;
export function validRepo(name) {
  return typeof name === 'string' && repoPattern.test(name) && !['.', '..'].includes(name.split('/')[1]);
}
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

// An explicit repository is always checked before constructing a GitHub request.
export async function repositoryRoute(request, env, localStore = null) {
  const url = new URL(request.url);
  const publicLink = request.method === 'GET' && /^\/s\/[\w-]+$/.test(url.pathname);
  const connect = url.pathname === '/api/connect' && request.method === 'POST';
  if (connect && request.headers.get('origin') !== url.origin) return json({error:'Hãy mở lại CloudNest rồi kết nối kho.'}, 403);
  const requestedRepo = url.searchParams.get('repo');
  const defaultRepo = env.GITHUB_REPO || '';
  const allowed = [defaultRepo, ...(env.GITHUB_REPOS || '').split(',')].map(s => s.trim()).filter(validRepo);
  if (url.pathname === '/api/drives' && request.method === 'GET') {
    return json({ local: Boolean(localStore), defaultRepo: localStore ? '' : defaultRepo,
      repositories: env.GITHUB_TOKEN ? [...new Set(allowed)] : [] });
  }
  if (requestedRepo === null && connect) return json({error:'Hãy nhập tên kho GitHub.'}, 400);
  if (!requestedRepo && localStore) {
    if (requestedRepo === '' || url.searchParams.has('branch') || url.pathname.startsWith('/api/branch')) {
      return json({error: 'Hãy chọn kho GitHub để mở nhánh này.'}, 400);
    }
    return driveApi(request, localStore, () => crypto.randomUUID());
  }
  const repo = requestedRepo === null ? defaultRepo : allowed.find(s => s.toLowerCase() === requestedRepo.toLowerCase());
  if (!repo || !validRepo(repo)) return json({ error: 'Kho chưa được cấp quyền cho CloudNest. Hãy kiểm tra cấu hình kho.' }, 403);
  env = { ...env, GITHUB_REPO: repo, GITHUB_BRANCH: repo === defaultRepo ? (env.GITHUB_BRANCH || 'main') : 'main' };
  if (!connect && requestedRepo && repo !== defaultRepo && !url.pathname.startsWith('/api/branch') && !validBranch(url.searchParams.get('branch'))) {
    return json({error: 'Hãy chọn nhánh dữ liệu cho kho này.'}, 400);
  }
  if (connect || (!publicLink && url.pathname === '/api/branches' && request.method === 'GET')) {
    try {
      const info = await githubBranches(env, connect);
      const selected = repo === defaultRepo ? selectedBranch(request, env) : info.defaultBranch;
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
      if (!requestedRepo || repo === defaultRepo) response.headers.set('Set-Cookie', branchCookie(branch));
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
  return json({ error: 'Không tìm thấy yêu cầu.' }, 404);
}
