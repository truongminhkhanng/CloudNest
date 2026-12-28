import { folderPaths as resolveFolderPaths, legacyIds } from './folder-paths.mjs';
import { DriveError, FILE_TOO_LARGE, MAX_FILE, PART_SIZE, newDrive } from '../drive.mjs';

export function validBranch(name) {
  return typeof name === 'string' && name.length > 0 && name !== '@' &&
    !name.startsWith('-') && !name.endsWith('.') && !name.includes('..') && !name.includes('@{') &&
    !/[\u0000-\u0020\u007f~^:?*\[\\]/u.test(name) &&
    name.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock'));
}
const repoName = /^[\w.-]+\/[\w.-]+$/;

function githubSettings(env) {
  if (!env.GITHUB_TOKEN || !repoName.test(env.GITHUB_REPO || '') || !validBranch(env.GITHUB_BRANCH)) throw new Error('Missing repository settings');
  return { repo: env.GITHUB_REPO, token: env.GITHUB_TOKEN, root: 'https://api.github.com/repos/' + env.GITHUB_REPO };
}

async function githubRequest(env, path, method = 'GET', body, accepted = [], raw = false) {
  const { token, root } = githubSettings(env);
  const response = await fetch(root + path, { method, redirect: 'error', headers: {
    Authorization: 'Bearer ' + token, 'User-Agent': 'CloudNest-Drive', Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
    'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28'
  }, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  if (accepted.includes(response.status)) return null;
  if (!response.ok) throw new Error('GitHub request failed: ' + response.status);
  if (method === 'HEAD') return true;
  return raw ? response.arrayBuffer() : response.json();
}

export async function githubBranches(env, requireWrite = false) {
  const info = await githubRequest(env, '');
  if (!info.private) throw new Error('Private repository required');
  if (requireWrite && info.permissions?.push === false) throw new Error('Write access required');
  const branches = [];
  for (let page = 1; ; page++) {
    const rows = await githubRequest(env, '/branches?per_page=100&page=' + page);
    branches.push(...rows.map(item => item.name).filter(validBranch));
    if (rows.length < 100) return { defaultBranch: info.default_branch, branches };
  }
}

export async function githubBranchKind(env, branch) {
  if (!validBranch(branch)) throw new Error('Invalid branch');
  if (!(await githubRequest(env, '')).private) throw new Error('Private repository required');
  const ref = await githubRequest(env, '/git/ref/heads/' + branch.split('/').map(encodeURIComponent).join('/'), 'GET', undefined, [404]);
  if (!ref) return null;
  const head = ref.object.sha;
  if (await githubRequest(env, '/contents/cloudnest/db.json?ref=' + encodeURIComponent(head), 'HEAD', undefined, [404])) return 'cloudnest';
  if (await githubRequest(env, '/contents/pc-nas.json?ref=' + encodeURIComponent(head), 'HEAD', undefined, [404])) return 'legacy';
  return 'empty';
}

function base64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export function githubStore(env) {
  const { repo, token } = githubSettings(env);
  const branch = env.GITHUB_BRANCH;
  const root = 'https://api.github.com/repos/' + repo;
  const branchPath = branch.split('/').map(encodeURIComponent).join('/');
  async function api(path, method = 'GET', body, accepted = [], raw = false) {
    const response = await fetch(root + path, { method, redirect: 'error', headers: {
      Authorization: 'Bearer ' + token, 'User-Agent': 'CloudNest-Drive', Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28'
    }, body: typeof body === 'string' ? body : JSON.stringify(body), cache: 'no-store' });
    if (accepted.includes(response.status)) return null;
    if (!response.ok) throw new Error('GitHub request failed: ' + response.status);
    return raw ? response.arrayBuffer() : response.json();
  }
  async function requirePrivateRepo() {
    if (!(await api('')).private) throw new Error('Private repository required');
  }
  async function snapshot() {
    await requirePrivateRepo();
    const ref = await api('/git/ref/heads/' + branchPath);
    const head = ref.object.sha;
    const commit = await api('/git/commits/' + head);
    const content = await api('/contents/cloudnest/db.json?ref=' + head, 'GET', undefined, [404]);
    if (content) {
      const bytes = await getBlob(content.sha);
      const db = JSON.parse(new TextDecoder().decode(bytes));
      if (!Array.isArray(db.files) || !Array.isArray(db.folders)) throw new Error('Invalid manifest');
      return { head, tree: commit.tree.sha, db, legacy: false };
    }
    const legacyContent = await api('/contents/pc-nas.json?ref=' + head, 'GET', undefined, [404]);
    if (!legacyContent) return { head, tree: commit.tree.sha, db: newDrive(), legacy: false };
    const catalog = JSON.parse(new TextDecoder().decode(await getBlob(legacyContent.sha)));
    const db = legacyToDb(catalog);
    // Older NAS clients rewrite pc-nas.json but preserve other paths in the base tree.
    const meta = await api('/contents/cloudnest/legacy-web.json?ref=' + head, 'GET', undefined, [404]);
    if (meta) {
      const state = JSON.parse(new TextDecoder().decode(await getBlob(meta.sha)));
      if (state.version !== 1 || !Array.isArray(state.shares) || !Array.isArray(state.trash) ||
          !Number.isSafeInteger(state.trashVersion) || state.trashVersion < 0) throw new Error('Invalid legacy web state');
      const shares = new Map(state.shares);
      // Only persisted IDs may inherit a link after an external rewrite.
      const persisted = new Set(catalog.entries.map(entry => entry.id).filter(Boolean));
      for (const file of db.files) if (persisted.has(file.id)) file.share = shares.get(file.id) || null;
      db.trash = state.trash;
      db.trashVersion = state.trashVersion;
    }
    return { head, tree: commit.tree.sha, db, legacy: true };
  }
  async function getBlob(sha) {
    if (!/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('Invalid blob');
    const data = await api('/git/blobs/' + sha);
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data.content);
    const text = atob(data.content);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return bytes;
  }
  const putBlob = async bytes => {
    const body = '{"content":"' + base64(bytes) + '","encoding":"base64"}';
    return (await api('/git/blobs', 'POST', body)).sha;
  };
  const encoder = new TextEncoder();
  let receiptKey;
  function receiptData({ sha, size, expires }) {
    return encoder.encode(JSON.stringify(['cloudnest-upload-part-v1', repo, branch, sha, size, expires]));
  }
  function key() {
    return receiptKey ||= crypto.subtle.importKey('raw', encoder.encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }
  async function stagePart(bytes) {
    if (!bytes.length) throw new DriveError(400, 'Phần tệp trống. Hãy tải lại tệp.');
    await requirePrivateRepo();
    const part = { sha: await putBlob(bytes), size: bytes.length, expires: Date.now() + 86400000 };
    part.receipt = base64(new Uint8Array(await crypto.subtle.sign('HMAC', await key(), receiptData(part))));
    return part;
  }
  async function verifyParts({ parts, size }) {
    if (size > MAX_FILE) throw new DriveError(413, FILE_TOO_LARGE);
    const invalid = () => new DriveError(400, 'Các phần tệp chưa đầy đủ hoặc đã hết hạn. Hãy tải lại tệp.');
    if (!Number.isSafeInteger(size) || size < 1 || !Array.isArray(parts) || parts.length !== Math.ceil(size / PART_SIZE)) throw invalid();
    for (const [index, part] of parts.entries()) {
      const expected = Math.min(PART_SIZE, size - index * PART_SIZE);
      if (!part || !/^[a-f0-9]{40,64}$/.test(part.sha) || part.size !== expected ||
          !Number.isSafeInteger(part.expires) || part.expires < Date.now() || !/^[A-Za-z0-9+/]{43}=$/.test(part.receipt)) throw invalid();
      const signature = Uint8Array.from(atob(part.receipt), c => c.charCodeAt(0));
      if (!await crypto.subtle.verify('HMAC', await key(), signature, receiptData(part))) throw invalid();
    }
    if (parts.length === 1) return { size, stagedBlob: parts[0].sha };
    return { size, parts: parts.map(p => p.sha) };
  }
  // Also support clients which send one raw POST. Keep at most one part in the upload buffer.
  async function prepareUpload(request) {
    if (Number(request.headers.get('content-length')) > MAX_FILE) throw new DriveError(413, FILE_TOO_LARGE);
    let buffer = new Uint8Array(0), used = 0, size = 0;
    const parts = [];
    const reader = request.body?.getReader();
    async function flush() {
      if (!parts.length) await requirePrivateRepo();
      parts.push(await putBlob(buffer.subarray(0, used)));
      used = 0;
    }
    try {
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_FILE) throw new DriveError(413, FILE_TOO_LARGE);
        for (let offset = 0; offset < value.length;) {
          if (used === PART_SIZE) await flush();
          const count = Math.min(PART_SIZE - used, value.length - offset);
          if (buffer.length < used + count) {
            const next = new Uint8Array(Math.min(PART_SIZE, Math.max(used + count, buffer.length * 2)));
            next.set(buffer.subarray(0, used));
            buffer = next;
          }
          buffer.set(value.subarray(offset, offset + count), used);
          offset += count;
          used += count;
        }
      }
    } catch (error) {
      await reader?.cancel().catch(() => {});
      throw error;
    } finally { reader?.releaseLock(); }
    if (!parts.length) return { size, bytes: buffer.subarray(0, used) };
    await flush();
    return { size, parts };
  }
  async function fileBytes(sha, storage, legacyParts) {
    if (storage === 'legacy-parts-v1') {
      if (!Array.isArray(legacyParts) || legacyParts.length > Math.ceil(MAX_FILE / PART_SIZE) || !legacyParts.every(part => /^[a-f0-9]{40,64}$/.test(part))) throw new Error('Invalid file parts');
      let index = 0;
      return new ReadableStream({
        async pull(controller) {
          if (index === legacyParts.length) return controller.close();
          controller.enqueue(new Uint8Array(await getBlob(legacyParts[index++])));
          if (index === legacyParts.length) controller.close();
        }
      });
    }
    if (storage !== 'git-tree-v1') return getBlob(sha);
    if (!/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('Invalid tree');
    const tree = await api('/git/trees/' + sha);
    if (tree.truncated || !tree.tree.length || tree.tree.length > Math.ceil(MAX_FILE / PART_SIZE)) throw new Error('Invalid file parts');
    let index = 0;
    return new ReadableStream({
      async pull(controller) {
        const part = tree.tree[index];
        if (part.type !== 'blob' || part.path !== String(index).padStart(3, '0') || !/^[a-f0-9]{40,64}$/.test(part.sha) ||
            !Number.isSafeInteger(part.size) || part.size < 1 || part.size > PART_SIZE) throw new Error('Invalid file part');
        const bytes = await api('/git/blobs/' + part.sha, 'GET', undefined, [], true);
        if (bytes.byteLength !== part.size) throw new Error('Incomplete file part');
        controller.enqueue(new Uint8Array(bytes));
        if (++index === tree.tree.length) controller.close();
      }
    });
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
      .filter(entry => ['blob', 'tree'].includes(entry.type) && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(entry.path) && removedBlobs.has(entry.sha))
      .map(entry => ({ path: 'cloudnest/files/' + entry.path, type: entry.type, mode: entry.mode, sha: null }));
  }
  return {
    repo: env.GITHUB_REPO,
    branch,
    async read() { return (await snapshot()).db; },
    bytes: fileBytes, stagePart, verifyParts, prepareUpload,
    async change(update, blob) {
      let sha;
      for (let attempt = 0; attempt < 3; attempt++) {
        const { head, tree, db, legacy } = await snapshot();
        const removedBlobs = new Set();
        const result = update(db, removedBlobs);
        const entries = legacy ? [] : await deletedFileEntries(tree, removedBlobs);
        if (blob) {
          if (legacy) {
            const parts = blob.parts || (blob.stagedBlob ? [blob.stagedBlob] : blob.bytes.length ? [await putBlob(blob.bytes)] : []);
            result.storage = 'legacy-parts-v1';
            result.legacyParts = parts;
            result.blobId = parts[0] || '';
          } else {
            if (blob.parts) {
              const tree = blob.parts.map((sha, i) => ({ path: String(i).padStart(3, '0'), mode: '100644', type: 'blob', sha }));
              sha ||= (await api('/git/trees', 'POST', { tree })).sha;
              result.storage = 'git-tree-v1';
            } else sha ||= blob.stagedBlob || await putBlob(blob.bytes);
            result.blobId = sha;
            entries.push({ path: 'cloudnest/files/' + blob.id, mode: blob.parts ? '040000' : '100644', type: blob.parts ? 'tree' : 'blob', sha });
          }
        }
        if (legacy) {
          entries.push({ path: 'pc-nas.json', mode: '100644', type: 'blob', content: JSON.stringify(dbToLegacy(db)) });
          const metadata = { version: 1, trash: db.trash, trashVersion: db.trashVersion,
            shares: db.files.filter(file => file.share).map(file => [file.id, file.share]) };
          entries.push({ path: 'cloudnest/legacy-web.json', mode: '100644', type: 'blob', content: JSON.stringify(metadata) });
          const parts = new Set(db.files.flatMap(file => file.legacyParts || []));
          for (const part of parts) entries.push({ path: 'parts/' + part, mode: '100644', type: 'blob', sha: part });
        } else entries.push({ path: 'cloudnest/db.json', mode: '100644', type: 'blob', content: JSON.stringify(db) });
        const next = await api('/git/trees', 'POST', { base_tree: tree, tree: entries });
        const commit = await api('/git/commits', 'POST', { message: 'Update CloudNest Drive', tree: next.sha, parents: [head] });
        if (await api('/git/refs/heads/' + branchPath, 'PATCH', { sha: commit.sha, force: false }, [409, 422])) return result;
      }
      throw new DriveError(409, 'Kho lưu trữ vừa thay đổi hoặc nhánh đang khóa. Hãy thử lại.');
    }
  };
}

function legacyToDb(catalog) {
  if (!catalog || catalog.format !== 1 || !Array.isArray(catalog.entries)) throw new Error('Invalid NAS manifest');
  const entries = [...catalog.entries].sort((a, b) => a.path.localeCompare(b.path));
  const generatedIds = legacyIds(entries);
  const folders = [], files = [], ids = new Map();
  for (const entry of entries) {
    if (typeof entry.path !== 'string' || !entry.path || entry.path.startsWith('/') || !['dir', 'file'].includes(entry.type)) throw new Error('Invalid NAS entry');
    const parentPath = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';
    const parentId = parentPath ? ids.get(parentPath) : null;
    if (parentPath && !parentId) throw new Error('Invalid NAS parent');
    const name = entry.path.slice(entry.path.lastIndexOf('/') + 1);
    const id = entry.id || generatedIds.get(entry.path);
    ids.set(entry.path, id);
    if (entry.type === 'dir') folders.push({ id, name, parentId });
    else {
      if (!Number.isSafeInteger(entry.size) || entry.size < 0 || !Array.isArray(entry.parts) || entry.parts.length !== Math.ceil(entry.size / PART_SIZE) || !entry.parts.every(part => /^[a-f0-9]{40,64}$/.test(part))) throw new Error('Invalid NAS file');
      files.push({ id, name, parentId, blobId: entry.parts[0] || '', legacyParts: entry.parts, storage: 'legacy-parts-v1', size: entry.size, createdAt: entry.modified ? new Date(entry.modified * 1000).toISOString() : undefined, share: null });
    }
  }
  return { folders, files, trash: [], trashVersion: 0 };
}

function dbToLegacy(db) {
  const folderPaths = resolveFolderPaths(db.folders);
  const entries = db.folders.map(folder => ({ id: folder.id, path: folderPaths.get(folder.id), type: 'dir', size: 0, parts: [] }));
  for (const file of db.files) {
    if (!Array.isArray(file.legacyParts)) throw new Error('Legacy NAS file is missing parts');
    entries.push({ id: file.id, path: [folderPaths.get(file.parentId) || '', file.name].filter(Boolean).join('/'), type: 'file', size: file.size, parts: file.legacyParts, ...(file.createdAt && { modified: Math.floor(Date.parse(file.createdAt) / 1000) }) });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return { format: 1, entries };
}

