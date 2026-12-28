const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Read a previously authorized GitHub credential only in response to a repository operation.
function gitToken(repo) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['credential-manager', 'get'], {
      windowsHide: true, timeout: 15000, maxBuffer: 32768,
      env: { ...process.env, GCM_INTERACTIVE: 'Never', GIT_TERMINAL_PROMPT: '0' }
    }, (error, stdout) => {
      const token = !error && /^password=([^\r\n]+)/m.exec(stdout)?.[1];
      if (token) resolve(token);
      else reject(new Error('GitHub credential unavailable'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end('protocol=https\nhost=github.com\npath=' + repo + '.git\n\n');
  });
}

module.exports = function localRepositories({directory, localStore, repositoryRoute, validRepo}) {
  const settings = path.join(directory, 'connected-repositories.json');
  function connected() {
    try { return JSON.parse(fs.readFileSync(settings, 'utf8')).filter(validRepo); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  function save(repo) {
    const names = new Set(connected());
    if (names.has(repo)) return;
    names.add(repo);
    fs.mkdirSync(directory, {recursive:true});
    const temp = settings + '.' + randomUUID() + '.tmp';
    try { fs.writeFileSync(temp, JSON.stringify([...names]), {flag:'wx'}); fs.renameSync(temp, settings); }
    finally { fs.rmSync(temp, {force:true}); }
  }
  return async function route(request) {
    const env = process.env;
    // Explicit administrator configuration takes precedence over the desktop credential.
    if (env.GITHUB_TOKEN) return repositoryRoute(request, env, localStore);
    const url = new URL(request.url);
    if (url.pathname === '/api/drives' && request.method === 'GET') {
      return Response.json({local:true, defaultRepo:'', repositories:connected()}, {headers:{'Cache-Control':'no-store'}});
    }
    const repo = url.searchParams.get('repo')?.toLowerCase();
    if (!repo || !validRepo(repo)) return repositoryRoute(request, env, localStore);
    const connect = url.pathname === '/api/connect' && request.method === 'POST' && request.headers.get('origin') === url.origin;
    if (!connect && !connected().includes(repo)) return Response.json({error:'Hãy kết nối kho GitHub trước khi mở.'},{status:403});
    let token;
    try { token = await gitToken(repo); }
    catch { return Response.json({error:'Hãy đăng nhập GitHub bằng Git Credential Manager trên máy rồi thử lại.'},{status:401}); }
    const result = await repositoryRoute(request, {GITHUB_TOKEN:token, GITHUB_REPOS:repo}, localStore);
    if (connect && result.ok) save(repo);
    return result;
  };
};
