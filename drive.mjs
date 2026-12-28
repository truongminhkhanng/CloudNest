import { selectedSubtrees } from './cloud/folder-paths.mjs';
export const MAX_FILE = 100_000_000;
export const PART_SIZE = 4_000_000;
export const FILE_TOO_LARGE = 'Hãy chọn tệp có dung lượng tối đa 100 MB.';
export const newDrive = () => ({ folders: [], files: [] });

export class DriveError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

function fail(status, message) {
  throw new DriveError(status, message);
}

async function readBody(request, limit) {
  const tooLarge = () => fail(413, limit === MAX_FILE ? FILE_TOO_LARGE : 'Dữ liệu gửi lên vượt giới hạn.');
  if (Number(request.headers.get('content-length')) > limit) tooLarge();
  const reader = request.body?.getReader();
  const chunks = [];
  let size = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        tooLarge();
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function readInput(request, limit = 4096) {
  const bytes = await readBody(request, limit);
  try {
    const input = JSON.parse(new TextDecoder().decode(bytes));
    if (input && typeof input === 'object' && !Array.isArray(input)) return input;
  } catch {}
  fail(400, 'Thông tin chưa hợp lệ. Hãy kiểm tra rồi thử lại.');
}

function validName(value) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (/[<>:"|?*]/u.test(name) || /[. ]$/u.test(name) || /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(\.|$)/iu.test(name)) {
    fail(400, 'Kho tệp không hỗ trợ tên này. Hãy chọn tên khác.');
  }
  if (!name || name.length > 150 || /[\\/\u0000-\u001f\u007f]/u.test(name)) {
    fail(400, 'Hãy nhập tên từ 1 đến 150 ký tự và bỏ dấu gạch chéo.');
  }
  return name;
}

function locationFields(input, db, currentId) {
  const name = validName(input?.name);
  const parentId = input?.parentId || null;
  if (parentId && !db.folders.some(folder => folder.id === parentId)) fail(404, 'Thư mục đã thay đổi. Hãy tải lại trang.');
  if ([...db.folders, ...db.files].some(item => item.id !== currentId && item.parentId === parentId && item.name.toLowerCase() === name.toLowerCase())) {
    fail(409, 'Tên này đã có trong thư mục. Hãy chọn tên khác.');
  }
  return { parentId, name };
}

function updateItem(db, kind, id, input) {
  const item = db[kind].find(candidate => candidate.id === id);
  if (!item) fail(404, 'Mục này đã thay đổi. Hãy tải lại trang.');
  if (Object.hasOwn(input, 'parentId') && input.parentId !== null && typeof input.parentId !== 'string') {
    fail(400, 'Hãy chọn thư mục đích.');
  }
  const fields = locationFields({ ...item, ...input }, db, id);
  if (kind === 'folders' && fields.parentId !== item.parentId) {
    const parents = new Map(db.folders.map(folder => [folder.id, folder.parentId]));
    const visited = new Set([id]);
    for (let parent = fields.parentId; parent; parent = parents.get(parent)) {
      if (visited.has(parent)) fail(409, 'Hãy chọn một vị trí bên ngoài thư mục đang di chuyển.');
      visited.add(parent);
    }
  }
  Object.assign(item, fields);
}

const inlineTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', mp3: 'audio/mpeg', mp4: 'video/mp4', webm: 'video/webm' };

function dashboardState(db) {
  const trash = (db.trash || []).map(group => ({
    id: group.id, name: group.name, deletedAt: group.deletedAt, kind: group.folders.length ? 'folders' : 'files',
    size: group.files.reduce((sum, file) => sum + file.size, 0)
  }));
  return { folders: db.folders, files: db.files, trash, trashVersion: db.trashVersion ?? 0 };
}

function markTrashChanged(db) {
  db.trashVersion = (db.trashVersion ?? 0) + 1;
}

function trashSelection(db, chosen) {
  const groups = new Map();
  const subtrees = selectedSubtrees(db.folders, chosen);
  const keptFolders = [], keptFiles = [];
  function group(id) {
    if (!groups.has(id)) groups.set(id, { id, name: '', deletedAt: new Date().toISOString(), folders: [], files: [] });
    return groups.get(id);
  }
  for (const folder of db.folders) {
    const root = subtrees.get(folder.id);
    if (root) {
      const target = group(root);
      if (root === folder.id) target.name = folder.name;
      target.folders.push(folder);
    } else keptFolders.push(folder);
  }
  const found = new Set(subtrees.keys());
  for (const file of db.files) {
    const root = subtrees.get(file.parentId) || (chosen.has(file.id) && file.id);
    if (root) {
      const target = group(root);
      if (root === file.id) target.name = file.name;
      target.files.push({...file, share: null});
      found.add(file.id);
    } else keptFiles.push(file);
  }
  for (const id of chosen) {
    if (!found.has(id)) fail(409, 'Danh sách đã thay đổi. Hãy tải lại kho rồi chọn lại.');
  }
  db.files = keptFiles;
  db.folders = keptFolders;
  db.trash ||= [];
  for (const id of chosen) {
    if (!groups.has(id)) continue;
    db.trash.push(groups.get(id));
    markTrashChanged(db);
  }
}

function trashFolder(db, id) {
  if (!db.folders.some(item => item.id === id)) fail(404, 'Thư mục đã thay đổi. Hãy tải lại trang.');
  trashSelection(db, new Set([id]));
}

function trashFile(db, id) {
  const file = db.files.find(item => item.id === id);
  if (!file) fail(404, 'Không tìm thấy tệp. Hãy tải lại trang.');
  file.share = null;
  db.trash ||= [];
  db.trash.push({ id, name: file.name, deletedAt: new Date().toISOString(), folders: [], files: [file] });
  db.files = db.files.filter(item => item.id !== id);
  markTrashChanged(db);
}

function changeSelection(db, { action, ids, parentId }) {
  if (!['trash', 'move'].includes(action) || !Array.isArray(ids) || !ids.length ||
      ids.length > 1000 || !ids.every(id => typeof id === 'string')) {
    fail(400, 'Hãy chọn từ 1 đến 1.000 mục để tiếp tục.');
  }
  if (action === 'move' && parentId !== null && typeof parentId !== 'string') {
    fail(400, 'Hãy chọn thư mục đích.');
  }
  const chosen = new Set(ids);
  if (action === 'trash') {
    trashSelection(db, chosen);
    return dashboardState(db);
  }
  const targetId = parentId || null;
  const subtree = selectedSubtrees(db.folders, chosen);
  const entries = new Map();
  const names = new Map();
  for (const list of [db.folders, db.files]) {
    for (const item of list) {
      if (chosen.has(item.id)) entries.set(item.id, item);
      if (item.parentId === targetId) names.set(item.name.toLowerCase(), item.id);
    }
  }
  if (entries.size !== chosen.size) fail(409, 'Danh sách đã thay đổi. Hãy tải lại kho rồi chọn lại.');
  if (targetId && !db.folders.some(folder => folder.id === targetId)) fail(404, 'Thư mục đã thay đổi. Hãy tải lại trang.');
  if (subtree.has(targetId)) fail(409, 'Hãy chọn một vị trí bên ngoài thư mục đang di chuyển.');
  const moves = [];
  for (const id of chosen) {
    const item = entries.get(id);
    if (subtree.has(item.parentId)) continue;
    const name = validName(item.name);
    const key = name.toLowerCase();
    if (names.has(key) && names.get(key) !== id) fail(409, 'Tên này đã có trong thư mục. Hãy chọn tên khác.');
    names.set(key, id);
    moves.push([item, name]);
  }
  for (const [item, name] of moves) Object.assign(item, {name, parentId: targetId});
  return dashboardState(db);
}

function restoreItem(db, kind, id) {
  const group = db.trash?.find(group => group.id === id && group[kind].some(item => item.id === id));
  if (!group) fail(404, 'Mục này đã rời thùng rác. Hãy tải lại trang.');
  const root = group[kind].find(item => item.id === id);
  if (root.parentId && !db.folders.some(item => item.id === root.parentId)) {
    fail(409, 'Hãy khôi phục thư mục cha trước, rồi thử lại.');
  }
  const names = new Set([...db.folders, ...db.files].filter(item => item.parentId === root.parentId).map(item => item.name.toLowerCase()));
  if (names.has(root.name.toLowerCase())) {
    const original = root.name;
    let index = 1;
    do {
      const suffix = ' (khôi phục ' + index++ + ')';
      const dot = kind === 'files' ? original.lastIndexOf('.') : -1;
      const extension = dot > 0 && original.length - dot < 150 - suffix.length ? original.slice(dot) : '';
      const stem = extension ? original.slice(0, dot) : original;
      root.name = stem.slice(0, 150 - suffix.length - extension.length).replace(/[\uD800-\uDBFF]$/u, '') + suffix + extension;
    } while (names.has(root.name.toLowerCase()));
  }
  db.folders = db.folders.concat(group.folders);
  db.files = db.files.concat(group.files);
  db.trash = db.trash.filter(item => item.id !== id);
  markTrashChanged(db);
  return dashboardState(db);
}

export async function driveApi(request, store, uuid) {
  try {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    if (method !== 'GET' && request.headers.get('origin') !== url.origin) fail(403, 'Hãy mở lại dashboard để tiếp tục.');
    if (method === 'GET' && path === '/api/state') return json({
      ...dashboardState(await store.read()), ...(store.repo && { repo: store.repo }), branch: store.branch || null, maxFileSize: MAX_FILE, uploadPartSize: store.stagePart ? PART_SIZE : 0
    });
    if (method === 'DELETE' && path === '/api/trash') {
      const { trashVersion } = await readInput(request);
      if (!Number.isSafeInteger(trashVersion) || trashVersion < 0) fail(400, 'Hãy mở lại Thùng rác rồi xác nhận.');
      return json(await store.change((db, removedBlobs) => {
        if (trashVersion !== (db.trashVersion ?? 0)) fail(409, 'Thùng rác đã thay đổi. Hãy xem lại danh sách trước khi dọn.');
        const inUse = new Set(db.files.map(file => file.blobId));
        for (const group of db.trash || []) {
          for (const file of group.files) {
            if (!inUse.has(file.blobId)) removedBlobs.add(file.blobId);
          }
        }
        if (db.trash?.length) markTrashChanged(db);
        db.trash = [];
        return dashboardState(db);
      }));
    }
    if (method === 'POST' && path === '/api/selection') {
      const input = await readInput(request, 65536);
      return json(await store.change(db => changeSelection(db, input)));
    }
    const route = /^\/api\/(files|folders)\/([\w-]+)(\/restore)?$/.exec(path);
    if (route && method === 'PATCH' && !route[3]) {
      const input = await readInput(request);
      return json(await store.change(db => { updateItem(db, route[1], route[2], input); return dashboardState(db); }));
    }
    if (route && method === 'DELETE' && !route[3]) {
      const discard = route[1] === 'folders' ? trashFolder : trashFile;
      return json(await store.change(db => { discard(db, route[2]); return dashboardState(db); }));
    }
    if (route && method === 'POST' && route[3]) {
      return json(await store.change(db => restoreItem(db, route[1], route[2])));
    }
    if (method === 'POST' && path === '/api/folders') {
      const input = await readInput(request);
      const folder = await store.change(db => {
        const folder = { id: uuid(), ...locationFields(input, db) };
        db.folders.push(folder);
        return folder;
      });
      return json(folder, 201);
    }
    if (method === 'POST' && path === '/api/upload-parts' && store.stagePart) {
      return json(await store.stagePart(await readBody(request, PART_SIZE)), 201);
    }
    const completeUpload = path === '/api/files/complete' && store.verifyParts;
    if (method === 'POST' && (path === '/api/files' || completeUpload)) {
      let upload;
      if (completeUpload) upload = await store.verifyParts(await readInput(request, 16384));
      else if (store.prepareUpload) upload = await store.prepareUpload(request);
      else {
        const bytes = await readBody(request, MAX_FILE);
        upload = { bytes, size: bytes.length };
      }
      const blobId = uuid();
      const file = await store.change(db => {
        const file = { id: uuid(), ...locationFields(Object.fromEntries(url.searchParams), db), blobId, size: upload.size, createdAt: new Date().toISOString(), share: null };
        db.files.push(file);
        return file;
      }, { id: blobId, ...upload });
      return json(file, 201);
    }
    const sharing = /^\/api\/files\/([\w-]+)\/share$/.exec(path);
    if (sharing && (method === 'POST' || method === 'DELETE')) {
      return json(await store.change(db => {
        const file = db.files.find(item => item.id === sharing[1]);
        if (!file) fail(404, 'Không tìm thấy tệp. Hãy tải lại trang.');
        file.share = method === 'DELETE' ? null : (file.share || uuid());
        return { share: file.share };
      }));
    }
    const download = /^\/(api\/files|s)\/([\w-]+)$/.exec(path);
    if (download && method === 'GET') {
      const db = await store.read();
      const file = db.files.find(item => download[1] === 's' ? item.share === download[2] : item.id === download[2]);
      if (file) {
        const type = inlineTypes[file.name.split('.').pop().toLowerCase()];
        const disposition = download[1] === 's' && typeof type === 'string' ? 'inline' : 'attachment';
        return new Response(await store.bytes(file.blobId, file.storage, file.legacyParts), { headers: {
          'Content-Type': typeof type === 'string' ? type : 'application/octet-stream',
          'Content-Disposition': disposition + "; filename*=UTF-8''" + encodeURIComponent(file.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16)),
          'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; sandbox"
        } });
      }
    }
    return json({ error: 'Không tìm thấy tệp hoặc liên kết đã bị thu hồi.' }, 404);
  } catch (err) {
    if (err instanceof DriveError) return json({ error: err.message }, err.status);
    return json({ error: 'Kho lưu trữ chưa phản hồi. Hãy thử lại sau.' }, 503);
  }
}
