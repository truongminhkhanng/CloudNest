import { DriveError, newDrive } from '../drive.mjs';

function base64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export function githubStore(env) {
  const { GITHUB_REPO: repo, GITHUB_TOKEN: token, GITHUB_BRANCH: branch } = env;
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repo || '') || !branch) throw new Error('Missing repository settings');
  const root = 'https://api.github.com/repos/' + repo;
  const branchPath = branch.split('/').map(encodeURIComponent).join('/');
  async function api(path, method = 'GET', body, accepted = []) {
    const response = await fetch(root + path, { method, redirect: 'error', headers: {
      Authorization: 'Bearer ' + token, 'User-Agent': 'CloudNest-Drive', Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28'
    }, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
    if (accepted.includes(response.status)) return null;
    if (!response.ok) throw new Error('GitHub request failed: ' + response.status);
    return response.json();
  }
  async function snapshot() {
    if (!(await api('')).private) throw new Error('Private repository required');
    const ref = await api('/git/ref/heads/' + branchPath);
    const head = ref.object.sha;
    const commit = await api('/git/commits/' + head);
    const content = await api('/contents/cloudnest/db.json?ref=' + head, 'GET', undefined, [404]);
    if (!content) return { head, tree: commit.tree.sha, db: newDrive() };
    const bytes = await getBlob(content.sha);
    const db = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(db.files) || !Array.isArray(db.folders)) throw new Error('Invalid manifest');
    return { head, tree: commit.tree.sha, db };
  }
  async function getBlob(sha) {
    if (!/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('Invalid blob');
    const data = await api('/git/blobs/' + sha);
    return Uint8Array.from(atob(data.content), character => character.charCodeAt(0));
  }
  async function deletedFileEntries(treeSha, removedBlobs) {
    if (!removedBlobs.size) return [];
    for (const directory of ['cloudnest', 'files']) {
      const tree = await api('/git/trees/' + treeSha);
      if (tree.truncated) throw new Error('Incomplete repository listing');
      const child = tree.tree.find(entry => entry.type === 'tree' && entry.path === directory);
      if (!child) return [];
      treeSha = child.sha;
    }
    const files = await api('/git/trees/' + treeSha);
    if (files.truncated) throw new Error('Incomplete file listing');
    return files.tree
      .filter(entry => entry.type === 'blob' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(entry.path) && removedBlobs.has(entry.sha))
      .map(entry => ({ path: 'cloudnest/files/' + entry.path, type: 'blob', mode: entry.mode, sha: null }));
  }
  return {
    async read() { return (await snapshot()).db; },
    bytes: getBlob,
    async change(update, blob) {
      let sha;
      for (let attempt = 0; attempt < 3; attempt++) {
        const { head, tree, db } = await snapshot();
        const removedBlobs = new Set();
        const result = update(db, removedBlobs);
        const entries = await deletedFileEntries(tree, removedBlobs);
        if (blob) {
          sha ||= (await api('/git/blobs', 'POST', { content: base64(blob.bytes), encoding: 'base64' })).sha;
          result.blobId = sha;
          entries.push({ path: 'cloudnest/files/' + blob.id, mode: '100644', type: 'blob', sha });
        }
        entries.push({ path: 'cloudnest/db.json', mode: '100644', type: 'blob', content: JSON.stringify(db) });
        const next = await api('/git/trees', 'POST', { base_tree: tree, tree: entries });
        const commit = await api('/git/commits', 'POST', { message: 'Update CloudNest Drive', tree: next.sha, parents: [head] });
        if (await api('/git/refs/heads/' + branchPath, 'PATCH', { sha: commit.sha, force: false }, [409, 422])) return result;
      }
      throw new DriveError(409, 'Kho lưu trữ vừa thay đổi hoặc nhánh đang khóa. Hãy thử lại.');
    }
  };
}

