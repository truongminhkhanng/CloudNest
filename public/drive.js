'use strict';
const el = id => document.getElementById(id);
let db = { folders: [], files: [], trash: [] };
let maxFileSize, uploadPartSize;
let editTarget;
let deleteTarget;
let fileToShare;
let ready = false;
let uploading = false;
const restoring = new Set();
let confirmedTrashVersion;
let shareOpener;
const selection = new Set();
let anchorId;
let multiMode = false;
let visibleIds = [];
let batchAction;
let menuOpener;
let branchInfo;
const branchKinds = new Map();
let previewVersion = 0;
let scanVersion = 0;
let currentBranch;
const viewPreference = 'cloudnest.fileLayout';
let grid = false;
try { grid = localStorage.getItem(viewPreference) === 'grid'; } catch {}
const formatBytes = size => {
  const power = size ? Math.min(3, Math.floor(Math.log(size) / Math.log(1024))) : 0;
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(size / (1024 ** power)) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][power];
};
function node(tag, text, cls) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (cls) element.className = cls;
  return element;
}
function button(label, cls, click) {
  const element = node('button', label, cls);
  element.onclick = click;
  return element;
}
function onBranch(path, branch) {
  if (!branch) return path;
  return path + (path.includes('?') ? '&' : '?') + 'branch=' + encodeURIComponent(branch);
}
async function api(path, options, branch = currentBranch) {
  let response;
  try { response = await fetch(path.startsWith('/api/branch') ? path : onBranch(path, branch), options); }
  catch { throw new Error('Mất kết nối với kho. Hãy kiểm tra kết nối rồi thử lại.'); }
  if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Phiên đăng nhập đã hết hoặc kết nối bị gián đoạn. Hãy tải lại trang.');
  const value = await response.json();
  if (!response.ok) {
    const error = new Error(value.error || 'Yêu cầu chưa hoàn tất. Hãy tải lại trang.');
    error.status = response.status;
    throw error;
  }
  return value;
}
async function refresh() {
  db = await api('/api/state');
  maxFileSize = db.maxFileSize;
  uploadPartSize = db.uploadPartSize;
  currentBranch = db.branch;
  el('branchCurrent').textContent = currentBranch ? 'Nhánh đang dùng · ' + currentBranch : '';
  el('branchSettings').hidden = !currentBranch;
  ready = true;
  render();
}
function branchKindLabel(kind) {
  return kind === 'legacy' ? 'Nhánh NAS cũ · dùng chung được với app Windows.' : kind === 'cloudnest' ? 'Nhánh CloudNest · dùng chung được với app Windows mới.' : 'Nhánh chưa có dữ liệu · sẽ bắt đầu trống.';
}
async function previewBranch() {
  const name = el('branchSelect').value;
  const version = ++previewVersion;
  el('branchError').textContent = '';
  el('saveBranch').disabled = !name;
  el('copyConnection').disabled = !name;
  el('connectionStatus').textContent = '';
  el('connectionLink').hidden = true;
  if (!name) {
    el('branchKind').textContent = 'Không tìm thấy nhánh phù hợp.';
    return;
  }
  el('branchKind').textContent = 'Đang kiểm tra nhánh…';
  try {
    const kind = branchKinds.get(name) || (await api('/api/branch-kind?branch=' + encodeURIComponent(name))).kind;
    if (version !== previewVersion) return;
    branchKinds.set(name, kind);
    el('branchKind').textContent = branchKindLabel(kind);
  } catch (error) {
    if (version === previewVersion) {
      el('branchKind').textContent = '';
      el('branchError').textContent = error.message;
    }
  }
}
function filterBranches() {
  if (!branchInfo) return;
  const select = el('branchSelect');
  const query = el('branchSearch').value.toLocaleLowerCase('vi').trim();
  const names = branchInfo.branches.filter(name => name.toLocaleLowerCase('vi').includes(query));
  const previous = select.value || branchInfo.selectedBranch;
  select.replaceChildren(...names.map(name => new Option(name, name)));
  if (names.includes(previous)) select.value = previous;
  previewBranch();
}
async function loadBranches() {
  const version = ++scanVersion;
  el('refreshBranches').disabled = true;
  el('saveBranch').disabled = true;
  el('copyConnection').disabled = true;
  el('connectionLink').hidden = true;
  el('branchSearch').value = '';
  el('connectionStatus').textContent = '';
  el('branchSelect').replaceChildren();
  branchInfo = null;
  branchKinds.clear();
  ++previewVersion;
  el('branchError').textContent = '';
  el('branchKind').textContent = 'Đang quét nhánh…';
  try {
    const info = await api('/api/branches');
    if (version !== scanVersion) return;
    if (info.branches.includes(currentBranch)) info.selectedBranch = currentBranch;
    branchInfo = info;
    filterBranches();
  } catch (error) {
    if (version === scanVersion) {
      el('branchKind').textContent = '';
      el('branchError').textContent = error.message;
    }
  } finally { if (version === scanVersion) el('refreshBranches').disabled = false; }
}
function view() {
  const id = location.hash.slice(1);
  const parent = db.folders.find(f => f.id === id) || null;
  const missing = Boolean(ready && id && !parent && id !== 'shared' && id !== 'trash');
  return { shared: id === 'shared', trash: id === 'trash', parent, missing };
}
function navigate(id) {
  el('search').value = '';
  el('fileType').value = '';
  clearSelection();
  location.hash = id || '';
  renderedHash = location.hash;
  render();
  el('title').focus();
}
function clearSelection() {
  selection.clear();
  anchorId = undefined;
  multiMode = false;
}
function showSelection() {
  for (const card of document.querySelectorAll('[data-item-id]')) {
    const selected = selection.has(card.dataset.itemId);
    card.classList.toggle('selected', selected);
    card.querySelector('.item-name').setAttribute('aria-pressed', String(selected));
  }
  const active = multiMode || selection.size > 1;
  el('selectionTools').hidden = view().trash || !ready || !visibleIds.length;
  el('multiMode').textContent = active ? 'Bỏ chọn' : 'Chọn nhiều mục';
  el('multiMode').setAttribute('aria-pressed', String(active));
  el('selectionCount').textContent = active ? 'Đã chọn ' + selection.size + ' mục' : '';
  el('selectAll').hidden = !active;
  for (const id of ['batchMove', 'batchTrash']) {
    el(id).hidden = !active;
    el(id).disabled = !selection.size || uploading;
  }
}
function selectItem(id, event = {}) {
  if (!id) clearSelection();
  else if (event.shiftKey && visibleIds.includes(anchorId)) {
    const a = visibleIds.indexOf(anchorId), b = visibleIds.indexOf(id);
    if (!event.ctrlKey && !event.metaKey) selection.clear();
    for (const key of visibleIds.slice(Math.min(a, b), Math.max(a, b) + 1)) selection.add(key);
  } else {
    const toggle = event.ctrlKey || event.metaKey || multiMode;
    if (!toggle) selection.clear();
    if (toggle && selection.has(id)) selection.delete(id);
    else selection.add(id);
    anchorId = id;
  }
  showSelection();
}
el('multiMode').onclick = () => {
  if (multiMode || selection.size > 1) clearSelection();
  else multiMode = true;
  showSelection();
};
function selectAll() {
  for (const id of visibleIds) selection.add(id);
  multiMode = true;
  showSelection();
}
el('selectAll').onclick = selectAll;
function closeItemMenu(restore = false) {
  el('contextMenu').hidden = true;
  if (menuOpener) {
    menuOpener.setAttribute('aria-expanded', 'false');
    if (restore) menuOpener.focus();
    menuOpener = null;
  }
}
function imageFile(file) {
  return /\.(png|jpe?g|gif|webp|avif)$/i.test(file.name);
}
function fileType(item) {
  if (imageFile(item)) return 'image';
  if (/\.pdf$/i.test(item.name)) return 'pdf';
  if (/\.(docx?|xlsx?|pptx?|od[stp]|txt|csv|rtf)$/i.test(item.name)) return 'office';
  if (/\.(mp[34]|m4[av]|aac|wav|flac|ogg|mov|webm|mkv)$/i.test(item.name)) return 'media';
  return 'other';
}
function fileUrl(file) {
  return onBranch('/api/files/' + encodeURIComponent(file.id), currentBranch);
}
function downloadFile(file) {
  const link = document.createElement('a');
  link.href = fileUrl(file);
  link.download = file.name;
  link.click();
}
function openItem(item, kind) {
  if (kind === 'folders') navigate(item.id);
  else if (imageFile(item) || fileType(item) === 'pdf') openPreview(item, fileUrl(item));
  else downloadFile(item);
}
function openItemMenu(item, kind, trigger, position) {
  closeItemMenu();
  if (!selection.has(item.id)) {
    clearSelection();
    selectItem(item.id);
  }
  menuOpener = trigger;
  trigger.setAttribute('aria-expanded', 'true');
  const folder = kind === 'folders';
  const menu = el('contextMenu');
  const actions = [
    ['contextOpen', folder ? 'Mở' : imageFile(item) ? 'Xem ảnh' : 'Xem PDF', folder || imageFile(item) || fileType(item) === 'pdf', () => openItem(item, kind)],
    ['contextDownload', 'Tải xuống', !folder, () => downloadFile(item)],
    ['contextRename', 'Đổi tên', true, () => openEdit(item, kind)],
    ['contextMove', 'Di chuyển', true, () => { openEdit(item, kind); el('destination').focus(); }],
    ['contextShare', item.share ? 'Quản lý liên kết' : 'Chia sẻ', !folder, () => openShare(item)],
    ['contextInfo', 'Thông tin thư mục', folder, () => {
      const folders = db.folders.filter(child => child.parentId === item.id).length;
      const files = db.files.filter(child => child.parentId === item.id).length;
      el('notice').textContent = '“' + item.name + '” có ' + folders + ' thư mục con và ' + files + ' tệp.';
    }],
    ['contextDelete', 'Chuyển vào thùng rác', true, () => openDelete(item, kind)]
  ];
  const group = selection.size > 1;
  for (const [id, label, visible, action] of actions) {
    const control = el(id);
    control.textContent = label;
    control.hidden = !visible || (group && !['contextMove', 'contextDelete'].includes(id));
    control.disabled = uploading && ['contextRename', 'contextMove', 'contextDelete'].includes(id);
    control.onclick = () => { closeItemMenu(true); if (group) openBatch(id === 'contextMove' ? 'move' : 'trash'); else action(); };
  }
  menu.hidden = false;
  const rect = trigger.getBoundingClientRect();
  const x = position ? position.clientX : rect.right - menu.offsetWidth;
  const y = position ? position.clientY : rect.bottom;
  menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
  const firstAction = menu.querySelector('button:not([hidden]):enabled');
  if (firstAction) firstAction.focus();
  else closeItemMenu(true);
}
function itemControls(card, item, kind) {
  const folder = kind === 'folders';
  card.dataset.itemId = item.id;
  const selected = selection.has(item.id);
  card.classList.toggle('selected', selected);
  const name = node('button', item.name, 'item-name ' + (folder ? 'folder' : 'filelink'));
  name.setAttribute('aria-pressed', String(selected));
  name.setAttribute('aria-label', item.name + (folder ? ', thư mục' : ', tệp'));
  const more = button('⋮', 'folder-menu', () => openItemMenu(item, kind, more));
  more.setAttribute('aria-label', 'Tùy chọn cho ' + item.name);
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-controls', 'contextMenu');
  more.setAttribute('aria-expanded', 'false');
  more.title = 'Tùy chọn';
  card.onclick = event => {
    if (!more.contains(event.target)) {
      name.focus({ preventScroll: true });
      selectItem(item.id, event);
    }
  };
  card.ondblclick = event => {
    if (!multiMode && !event.shiftKey && !event.ctrlKey && !event.metaKey && !more.contains(event.target)) openItem(item, kind);
  };
  card.oncontextmenu = event => {
    event.preventDefault();
    openItemMenu(item, kind, more, event);
  };
  card.onkeydown = event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selectAll();
      return;
    }
    if (event.target === name && event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) selectItem(item.id, { ctrlKey: true });
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.shiftKey && event.key === 'F10') {
      event.preventDefault();
      openItemMenu(item, kind, more);
      return;
    }
    if (event.target !== name) return;
    if (!['Enter', 'F2', 'Delete'].includes(event.key)) return;
    event.preventDefault();
    if (event.repeat) return;
    if (event.key === 'Delete' && selection.has(item.id) && selection.size > 1) {
      if (!uploading) openBatch('trash');
      return;
    }
    clearSelection();
    selectItem(item.id);
    if (event.key === 'Enter') openItem(item, kind);
    else if (!uploading && event.key === 'F2') openEdit(item, kind);
    else if (!uploading) openDelete(item, kind);
  };
  return {name, more};
}
function folderCard(folder) {
  const card = node('div', '', 'folder-card');
  const {name, more} = itemControls(card, folder, 'folders');
  card.append(name, more);
  return card;
}
function busy(dialog, control, label) {
  const buttons = Array.from(dialog.querySelectorAll('button, input, select'));
  const previous = control.textContent;
  const enabled = buttons.filter(element => !element.disabled);
  dialog.setAttribute('aria-busy', 'true');
  enabled.forEach(element => { element.disabled = true; });
  control.textContent = label;
  return () => {
    control.textContent = previous;
    enabled.forEach(element => { element.disabled = false; });
    dialog.removeAttribute('aria-busy');
    if (dialog.open) control.focus();
  };
}
document.addEventListener('cancel', event => {
  if (event.target.getAttribute('aria-busy') === 'true') event.preventDefault();
}, true);
function selectLayout(useGrid) {
  grid = useGrid;
  try { localStorage.setItem(viewPreference, grid ? 'grid' : 'list'); } catch {}
  render();
}
el('listView').onclick = () => selectLayout(false);
el('gridView').onclick = () => selectLayout(true);
el('closePreview').onclick = () => el('previewDialog').close();
let previewRequest;
let previewObjectUrl;
el('previewDialog').onclose = () => {
  previewRequest?.abort();
  el('previewStage').replaceChildren();
  if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
  previewObjectUrl = null;
};
async function openPreview(file, url) {
  const isPdf = fileType(file) === 'pdf';
  el('previewTitle').textContent = file.name;
  el('previewDownload').href = url;
  el('previewDownload').download = file.name;
  el('previewDownload').textContent = isPdf ? 'Tải PDF xuống' : 'Tải ảnh xuống';
  el('previewDialog').showModal();
  if (isPdf) {
    const controller = new AbortController();
    previewRequest = controller;
    el('previewStatus').textContent = 'Đang mở PDF…';
    try {
      const response = await fetch(url, {signal: controller.signal});
      if (!response.ok) throw new Error();
      const bytes = await response.arrayBuffer();
      if (controller.signal.aborted) return;
      if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new Error();
      const viewer = document.createElement('object');
      viewer.type = 'application/pdf';
      previewObjectUrl = URL.createObjectURL(new Blob([bytes], {type: 'application/pdf'}));
      viewer.data = previewObjectUrl;
      viewer.setAttribute('aria-label', file.name);
      viewer.textContent = 'Trình duyệt chưa hỗ trợ xem PDF. Hãy tải tệp xuống để mở.';
      el('previewStage').replaceChildren(viewer);
      el('previewStatus').textContent = '';
    } catch {
      if (!controller.signal.aborted) el('previewStatus').textContent = 'Không mở được PDF. Hãy tải tệp xuống để kiểm tra.';
    }
    return;
  }
  const img = new Image();
  const status = el('previewStatus');
  img.alt = file.name;
  img.hidden = true;
  img.onload = () => {
    if (!img.isConnected) return;
    img.hidden = false;
    status.textContent = '';
  };
  img.onerror = () => {
    if (img.isConnected) status.textContent = 'Không mở được bản xem trước. Hãy tải ảnh xuống để mở trên thiết bị.';
  };
  el('previewStage').replaceChildren(img);
  status.textContent = 'Đang tải ảnh…';
  img.src = url;
}
function fileRow(file) {
  const row = node('div', '', 'row');
  row.dataset.fileId = file.id;
  const {name, more} = itemControls(row, file, 'files');
  if (grid) {
    const preview = node('div', '', 'file-type');
    const extension = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1];
    preview.textContent = extension?.toUpperCase() || 'Tệp';
    preview.setAttribute('aria-hidden', 'true');
    if (imageFile(file)) {
      preview.classList.add('thumbnail');
      const img = new Image();
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.onerror = () => img.remove();
      img.src = fileUrl(file);
      preview.append(img);
    }
    row.append(preview);
  }
  row.append(name, node('span', formatBytes(file.size), 'file-size'), more);
  return row;
}
function render() {
  closeItemMenu();
  const { shared, trash, parent, missing } = view();
  const parentId = parent?.id || null;
  const term = el('search').value.trim().toLocaleLowerCase('vi');
  const matches = item => item.name.toLocaleLowerCase('vi').includes(term);
  const type = el('fileType').value;
  const searching = Boolean(term || type);
  const folders = missing || shared || trash || (type && type !== 'folder') ? [] : db.folders.filter(f => (searching || f.parentId === parentId) && matches(f));
  const files = missing ? [] : db.files.filter(f => (shared ? f.share : searching || f.parentId === parentId) && matches(f) && (!type || fileType(f) === type));
  const discarded = (db.trash || []).filter(item => matches(item) &&
    (!type || (item.kind === 'folders' ? 'folder' : fileType(item)) === type));
  const order = el('sort').value;
  if (order) {
    const collator = new Intl.Collator('vi', { numeric: true });
    for (const items of [folders, files, discarded]) {
      items.sort((a, b) => collator.compare(a.name, b.name) * (order === 'asc' ? 1 : -1));
    }
  }
  const searchingDrive = Boolean(searching && !shared && !trash && !missing);
  const title = missing ? 'Thư mục không còn khả dụng' : trash ? 'Thùng rác' : shared ? 'Tệp đang chia sẻ' : (parent?.name || 'Kho của tôi');
  el('search').placeholder = trash ? 'Tìm trong thùng rác' : shared ? 'Tìm trong tệp đang chia sẻ' : 'Tìm trong kho';
  el('search').setAttribute('aria-label', el('search').placeholder);
  el('title').textContent = searchingDrive ? 'Kết quả tìm kiếm' : title;
  el('count').textContent = ready ? folders.length + ' thư mục · ' + files.length + ' tệp' : 'Đang mở kho lưu trữ…';
  if (missing) el('count').textContent = 'Chọn Kho của tôi để tiếp tục.';
  if (ready && trash) el('count').textContent = discarded.length + ' mục';
  el('used').textContent = ready ? formatBytes([...db.files, ...(db.trash || [])].reduce((n, f) => n + f.size, 0)) : '…';
  for (const id of ['home', 'trash', 'shared']) {
    const active = id === (trash ? 'trash' : shared ? 'shared' : 'home');
    el(id).classList.toggle('active', active);
    if (active) el(id).setAttribute('aria-current', 'page');
    else el(id).removeAttribute('aria-current');
  }
  el('deleteFolder').hidden = !parent || searchingDrive;
  el('deleteFolder').disabled = uploading;
  el('editFolder').hidden = !parent || searchingDrive;
  el('editFolder').disabled = uploading;
  for (const id of ['newFolder', 'upload']) {
    el(id).hidden = shared || trash;
    el(id).disabled = uploading || !ready || missing;
  }
  el('createMenu').hidden = missing || shared || trash || searchingDrive;
  el('createMenu').open = false;
  el('mainContent').classList.toggle('list-layout', !grid);
  document.querySelector('.view-switch').hidden = trash;
  const crumbs = el('crumbs');
  crumbs.hidden = !parent && !shared && !trash && !missing;
  crumbs.replaceChildren(button('Kho của tôi', 'plain', () => navigate(null)));
  let current = parent;
  const chain = [];
  const visited = new Set();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    chain.unshift(current);
    current = db.folders.find(f => f.id === current.parentId);
  }
  for (const item of chain) crumbs.append(' / ', button(item.name, 'plain', () => navigate(item.id)));
  if (shared || trash) crumbs.append(' / ', title);
  el('trashSection').hidden = !trash;
  syncEmptyTrash();
  el('fileSection').hidden = missing || trash || type === 'folder';
  if (trash) {
    const rows = discarded.map(item => {
      const row = node('div', '', 'row');
      const title = node('div', '', 'filelink');
      title.append(node('strong', item.name), node('small', item.kind === 'files' ? 'Tệp' : 'Thư mục'));
      const restore = button('Khôi phục', 'plain', async event => {
          const control = event.currentTarget;
          if (restoring.has(item.id)) return;
          restoring.add(item.id);
          syncEmptyTrash();
          control.disabled = true;
          control.textContent = 'Đang khôi phục…';
          try {
            db = await api('/api/' + item.kind + '/' + encodeURIComponent(item.id) + '/restore', { method: 'POST' });
            render();
            const name = db[item.kind].find(f => f.id === item.id).name;
            el('notice').textContent = 'Đã khôi phục “' + name + '”.';
            if (view().trash && document.activeElement === document.body) el('title').focus();
          } catch (error) { el('notice').textContent = error.message; }
          finally {
            restoring.delete(item.id);
            syncEmptyTrash();
            const current = document.getElementById('restore-' + item.id);
            if (current) { current.disabled = false; current.textContent = 'Khôi phục'; }
          }
        });
      restore.id = 'restore-' + item.id;
      restore.disabled = restoring.has(item.id);
      if (restore.disabled) restore.textContent = 'Đang khôi phục…';
      restore.title = 'Khôi phục ' + item.name;
      restore.setAttribute('aria-description', item.name);
      row.append(title, node('span', formatBytes(item.size)), restore);
      return row;
    });
    if (ready && !rows.length) rows.push(node('p', db.trash.length ? 'Không tìm thấy mục đã xóa. Hãy đổi tên tìm kiếm hoặc loại mục.' : 'Thùng rác trống. Tệp và thư mục đã xóa sẽ xuất hiện ở đây để bạn có thể khôi phục.', 'empty'));
    el('trashRows').replaceChildren(...rows);
  }
  visibleIds = trash ? [] : [...folders, ...files].map(item => item.id);
  const visible = new Set(visibleIds);
  for (const id of selection) if (!visible.has(id)) selection.delete(id);
  el('folders').replaceChildren(...folders.map(folderCard));
  const noFolders = ready && !missing && !trash && type === 'folder' && !folders.length;
  el('folderSection').hidden = !folders.length && !noFolders;
  if (noFolders) {
    const message = shared ? 'Chỉ tệp có thể chia sẻ. Hãy chọn loại mục khác.' :
      term ? 'Không tìm thấy thư mục. Hãy thử tên khác.' :
      'Kho chưa có thư mục. Chọn Tất cả rồi mở Mới để tạo thư mục.';
    el('folders').append(node('p', message, 'empty'));
  }
  el('fileSection').classList.toggle('grid-view', grid);
  el('listView').setAttribute('aria-pressed', String(!grid));
  el('gridView').setAttribute('aria-pressed', String(grid));
  const rows = trash ? [] : files.map(fileRow);
  if (!rows.length && ready) rows.push(node('p', searching ? 'Không tìm thấy tệp. Hãy đổi tên tìm kiếm hoặc loại mục.' : shared ? 'Chưa có liên kết. Mở menu của tệp trong kho rồi chọn Chia sẻ.' : 'Thư mục chưa có tệp. Chọn Mới → Tải tệp lên để thêm tệp.', 'empty'));
  el('files').replaceChildren(...rows);
  showSelection();
  if (searchingDrive) {
    const byId = new Map(db.folders.map(folder => [folder.id, folder]));
    const items = new Map([...folders, ...files].map(item => [item.id, item]));
    for (const card of document.querySelectorAll('[data-item-id]')) {
      const path = [];
      const visited = new Set();
      let parent = byId.get(items.get(card.dataset.itemId)?.parentId);
      while (parent && !visited.has(parent.id)) {
        visited.add(parent.id);
        path.unshift(parent.name);
        parent = byId.get(parent.parentId);
      }
      const control = card.querySelector('.item-name');
      const caption = node('span', ['Kho của tôi', ...path].join(' / '), 'item-path');
      const label = node('span', control.textContent, 'search-result');
      label.append(caption);
      control.replaceChildren(label);
      control.setAttribute('aria-label', control.getAttribute('aria-label') + ', ' + caption.textContent);
    }
  }
}
el('home').onclick = () => navigate(null);
el('shared').onclick = () => navigate('shared');
el('trash').onclick = () => navigate('trash');
el('branchSettings').onclick = async () => {
  if (uploading || restoring.size) {
    el('notice').textContent = 'Chờ thao tác hiện tại hoàn tất rồi chọn nhánh.';
    return;
  }
  el('branchDialog').showModal();
  await loadBranches();
};
el('refreshBranches').onclick = loadBranches;
el('cancelBranch').onclick = () => el('branchDialog').close();
el('branchDialog').oncancel = event => {
  if (el('branchDialog').hasAttribute('aria-busy')) event.preventDefault();
};
el('branchSearch').oninput = filterBranches;
el('branchSelect').onchange = previewBranch;
async function applyBranch(withWindows) {
  const branch = el('branchSelect').value;
  if (!branch || !branchInfo) return;
  const dialog = el('branchDialog');
  const input = el('connectionLink');
  let selectLink = false;
  const done = busy(dialog, el(withWindows ? 'copyConnection' : 'saveBranch'), 'Đang kết nối…');
  ++previewVersion;
  el('branchError').textContent = '';
  try {
    const result = await api('/api/branch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ branch }) });
    branchInfo.selectedBranch = result.branch;
    el('branchKind').textContent = branchKindLabel(result.kind);
    currentBranch = result.branch;
    ready = false;
    clearSelection();
    location.hash = '';
    await refresh();
    if (currentBranch !== result.branch) throw new Error('Nhánh đang dùng đã thay đổi. Hãy quét lại.');
    el('notice').textContent = 'Đang dùng nhánh “' + currentBranch + '”.';
    if (!withWindows) {
      dialog.close();
      return;
    }
    input.value = 'https://github.com/' + branchInfo.repo + '/tree/' + currentBranch.split('/').map(encodeURIComponent).join('/');
    try {
      await navigator.clipboard.writeText(input.value);
      el('connectionStatus').textContent = 'Đã sao chép liên kết nhánh “' + currentBranch + '”. Dán vào ô repo trên app Windows.';
    } catch {
      input.hidden = false;
      selectLink = true;
      el('connectionStatus').textContent = 'Sao chép liên kết bên dưới rồi dán vào ô repo trên app Windows.';
    }
  } catch (error) { el('branchError').textContent = error.message; }
  finally {
    done();
    if (selectLink) { input.focus(); input.select(); }
  }
}
el('copyConnection').onclick = () => applyBranch(true);
el('branchForm').onsubmit = event => {
  event.preventDefault();
  applyBranch(false);
};
function syncEmptyTrash() {
  el('emptyTrash').disabled = !ready || !db.trash.length || uploading || restoring.size > 0;
}
el('emptyTrash').onclick = () => {
  const count = db.trash.length.toLocaleString('vi-VN');
  confirmedTrashVersion = db.trashVersion;
  el('emptyTrashHelp').textContent = 'Tất cả ' + count + ' mục trong thùng rác sẽ bị xóa, kể cả nội dung thư mục và các mục đang ẩn do bộ lọc. Bạn sẽ không thể khôi phục chúng trong CloudNest.';
  el('confirmEmptyTrash').textContent = 'Xóa vĩnh viễn ' + count + ' mục';
  el('emptyTrashError').textContent = '';
  el('emptyTrashDialog').showModal();
};
el('cancelEmptyTrash').onclick = () => el('emptyTrashDialog').close();
el('confirmEmptyTrash').onclick = async () => {
  const dialog = el('emptyTrashDialog');
  const done = busy(dialog, el('confirmEmptyTrash'), 'Đang dọn…');
  try {
    db = await api('/api/trash', { method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashVersion: confirmedTrashVersion }) });
    dialog.close();
    el('fileType').value = '';
    el('search').value = '';
    render();
    el('title').focus();
    el('notice').textContent = 'Đã dọn thùng rác.';
  } catch (error) {
    if (error.status === 409) {
      dialog.close();
      ready = false;
      await loadDrive();
      if (ready) el('notice').textContent = error.message;
      el('title').focus();
    } else {
      el('emptyTrashError').textContent = error.message;
    }
  } finally { done(); }
};
el('sort').onchange = render;
document.addEventListener('pointerdown', event => {
  if (!el('contextMenu').contains(event.target)) closeItemMenu();
  if (!el('createMenu').contains(event.target)) el('createMenu').open = false;
});
document.addEventListener('keydown', event => {
  const menu = el('contextMenu');
  if (!menu.hidden) {
    const items = Array.from(menu.querySelectorAll('button:not([hidden]):enabled'));
    const index = items.indexOf(document.activeElement);
    if (event.key === 'Escape' || event.key === 'Tab') {
      closeItemMenu(true);
      if (event.key === 'Escape') event.preventDefault();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 };
      items[(next[event.key] + items.length) % items.length].focus();
    }
    return;
  }
  if (document.querySelector('dialog[open]')) return;
  if (event.key === 'Escape' && el('createMenu').open) {
    el('createMenu').open = false;
    el('createMenu').querySelector('summary').focus();
  } else if (event.key === 'Escape') selectItem(null);
  else if (event.key === '/' && !event.target.closest('input,select,textarea') &&
      !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    el('search').focus();
  }
});
function destinationOptions(excluded) {
  const children = new Map();
  for (const folder of db.folders) {
    if (!children.has(folder.parentId)) children.set(folder.parentId, []);
    children.get(folder.parentId).push(folder);
  }
  const options = [];
  const pending = [{ id: null, path: 'Kho của tôi' }];
  const visited = new Set();
  while (pending.length) {
    const parent = pending.pop();
    if (visited.has(parent.id) || excluded.has(parent.id)) continue;
    visited.add(parent.id);
    options.push(new Option(parent.path, parent.id || ''));
    for (const child of [...(children.get(parent.id) || [])].reverse()) {
      pending.push({ id: child.id, path: parent.path + ' / ' + child.name });
    }
  }
  return options;
}
function openBatch(action) {
  if (!selection.size || uploading) return;
  if (selection.size > 1000) {
    el('notice').textContent = 'Mỗi lần có thể chuyển tối đa 1.000 mục. Hãy chọn ít mục hơn.';
    return;
  }
  batchAction = { action, ids: [...selection] };
  const moving = action === 'move';
  const count = selection.size;
  el('batchTitle').textContent = moving ? 'Di chuyển ' + count + ' mục' : 'Chuyển ' + count + ' mục vào thùng rác?';
  el('batchHelp').textContent = moving ? 'Các thư mục được di chuyển cùng nội dung bên trong.' :
    'Nội dung bên trong thư mục cũng sẽ vào thùng rác. Các liên kết chia sẻ liên quan sẽ bị thu hồi.';
  el('batchLocation').hidden = !moving;
  if (moving) el('batchDestination').replaceChildren(...destinationOptions(selection));
  el('batchError').textContent = '';
  el('confirmBatch').textContent = moving ? 'Di chuyển đến đây' : 'Chuyển vào thùng rác';
  el('confirmBatch').className = moving ? 'primary' : 'danger';
  el('batchDialog').showModal();
}
el('batchMove').onclick = () => openBatch('move');
el('batchTrash').onclick = () => openBatch('trash');
el('cancelBatch').onclick = () => el('batchDialog').close();
el('batchForm').onsubmit = async event => {
  event.preventDefault();
  const input = { ...batchAction, parentId: el('batchDestination').value || null };
  const done = busy(el('batchDialog'), el('confirmBatch'), 'Đang chuyển…');
  try {
    db = await api('/api/selection', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    clearSelection();
    el('batchDialog').close();
    render();
    el('title').focus();
    el('notice').textContent = 'Đã chuyển ' + input.ids.length + ' mục' + (input.action === 'trash' ? ' vào thùng rác.' : '.');
  } catch (error) {
    el('batchError').textContent = error.message;
  } finally { done(); }
};
function openEdit(item, kind) {
  editTarget = { item, kind };
  const isFolder = kind === 'folders';
  el('editTitle').textContent = isFolder ? 'Chỉnh sửa thư mục' : 'Chỉnh sửa tệp';
  el('editName').value = item.name;
  el('editError').textContent = '';
  el('deleteFile').hidden = isFolder;
  el('destination').replaceChildren(...destinationOptions(new Set([item.id])));
  el('destination').value = item.parentId || '';
  el('editDialog').showModal();
  el('editName').select();
}
el('editFolder').onclick = () => openEdit(view().parent, 'folders');
el('cancelEdit').onclick = () => el('editDialog').close();
el('editDialog').oncancel = event => { if (el('saveEdit').disabled) event.preventDefault(); };
el('editForm').onsubmit = async event => {
  event.preventDefault();
  const { item, kind } = editTarget;
  const changes = {};
  if (el('editName').value !== item.name) changes.name = el('editName').value;
  const destination = el('destination').value || null;
  if (destination !== item.parentId) changes.parentId = destination;
  if (!Object.keys(changes).length) return el('editDialog').close();
  const done = busy(el('editDialog'), el('saveEdit'), 'Đang lưu…');
  try {
    db = await api('/api/' + kind + '/' + encodeURIComponent(item.id), {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes)
    });
    el('editDialog').close();
    render();
    const updated = db[kind].find(entry => entry.id === item.id);
    focusItem(item.id);
    el('notice').textContent = 'Đã lưu thay đổi cho “' + updated.name + '”.';
  } catch (error) { el('editError').textContent = error.message; }
  finally { done(); }
};
function openDelete(item, kind) {
  deleteTarget = { item, kind };
  const folder = kind === 'folders';
  el('deleteTitle').textContent = folder ? 'Chuyển thư mục vào thùng rác?' : 'Chuyển tệp vào thùng rác?';
  el('deleteHelp').textContent = '“' + item.name + (folder
    ? '” cùng toàn bộ tệp và thư mục con sẽ được chuyển vào thùng rác. Các liên kết chia sẻ bên trong sẽ bị thu hồi.'
    : '” sẽ được chuyển vào thùng rác.' + (item.share ? ' Liên kết chia sẻ sẽ bị thu hồi.' : ''));
  el('deleteError').textContent = '';
  el('deleteDialog').showModal();
}
el('deleteFolder').onclick = () => openDelete(view().parent, 'folders');
el('deleteFile').onclick = () => {
  el('editDialog').close();
  openDelete(editTarget.item, 'files');
};
el('cancelDelete').onclick = () => el('deleteDialog').close();
el('deleteDialog').oncancel = event => { if (el('confirmDelete').disabled) event.preventDefault(); };
el('confirmDelete').onclick = async () => {
  const { item, kind } = deleteTarget;
  const done = busy(el('deleteDialog'), el('confirmDelete'), 'Đang chuyển…');
  try {
    db = await api('/api/' + kind + '/' + encodeURIComponent(item.id), { method: 'DELETE' });
    el('deleteDialog').close();
    if (kind === 'folders' && location.hash.slice(1) === item.id) navigate(item.parentId);
    else { render(); el('title').focus(); }
    el('notice').textContent = 'Đã chuyển “' + item.name + '” vào thùng rác.';
  } catch (error) { el('deleteError').textContent = error.message; }
  finally { done(); }
};
let renderedHash = location.hash;
window.addEventListener('hashchange', () => {
  if (renderedHash === location.hash) return;
  renderedHash = location.hash;
  clearSelection();
  el('fileType').value = '';
  el('search').value = '';
  render();
});
el('fileType').onchange = () => { clearSelection(); render(); };
el('search').oninput = () => { clearSelection(); render(); };
let newFolderParent;
el('newFolder').onclick = () => {
  if (view().missing) return;
  newFolderParent = view().parent?.id;
  el('createMenu').open = false;
  el('folderName').value = '';
  el('folderError').textContent = '';
  el('folderDialog').showModal();
  el('folderName').focus();
};
el('cancelFolder').onclick = () => el('folderDialog').close();
el('folderForm').onsubmit = async event => {
  event.preventDefault();
  const done = busy(el('folderDialog'), el('createFolder'), 'Đang tạo…');
  try {
    const folder = await api('/api/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: el('folderName').value, parentId: newFolderParent }) });
    db.folders.push(folder);
    el('search').value = '';
    render();
    el('folderDialog').close();
    el('notice').textContent = 'Đã tạo thư mục “' + folder.name + '”.';
  } catch (error) { el('folderError').textContent = error.message; }
  finally { done(); }
};
el('upload').onclick = () => { el('createMenu').open = false; el('picker').click(); };
async function uploadFile(file, params, branch) {
  if (file.size > maxFileSize) throw new Error('Hãy chọn tệp có dung lượng tối đa ' + (maxFileSize / 1_000_000) + ' MB.');
  if (!uploadPartSize || file.size <= uploadPartSize) return api('/api/files?' + params, { method: 'POST', body: file }, branch);
  const parts = [];
  for (let offset = 0; offset < file.size; offset += uploadPartSize) {
    parts.push(await api('/api/upload-parts', { method: 'POST', body: file.slice(offset, offset + uploadPartSize) }, branch));
  }
  return api('/api/files/complete?' + params, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ size: file.size, parts })
  }, branch);
}
el('picker').onchange = async () => {
  const selected = Array.from(el('picker').files);
  if (!selected.length || view().missing) return;
  const branch = currentBranch;
  const parentId = view().parent?.id;
  el('picker').value = '';
  uploading = true;
  render();
  let saved = 0;
  const errors = [];
  try {
    for (const [index, file] of selected.entries()) {
      el('notice').textContent = 'Đang tải tệp ' + (index + 1) + '/' + selected.length + ' · ' + file.name;
      try {
        const params = new URLSearchParams({ name: file.name });
        if (parentId) params.set('parentId', parentId);
        const item = await uploadFile(file, params, branch);
        db.files.push(item);
        saved++;
        render();
      } catch (error) { errors.push(file.name + ' — ' + error.message); }
    }
  } finally {
    uploading = false;
    el('notice').textContent = ['Đã lưu ' + saved + '/' + selected.length + ' tệp.', ...errors].join(' ');
    render();
  }
};
function renderShare() {
  const active = Boolean(fileToShare.share);
  el('shareName').textContent = fileToShare.name;
  const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
  el('shareHelp').textContent = local ? 'Liên kết bản cục bộ chỉ mở được trên máy này.' : 'Bất kỳ ai có liên kết đều có thể mở tệp đến khi bạn thu hồi liên kết.';
  el('urlLabel').hidden = el('shareUrl').hidden = el('revoke').hidden = !active;
  const branchQuery = currentBranch ? '?branch=' + encodeURIComponent(currentBranch) : '';
  el('shareUrl').value = active ? location.origin + '/s/' + fileToShare.share + branchQuery : '';
  el('shareAction').textContent = active ? 'Sao chép liên kết' : 'Tạo liên kết';
}
function openShare(file) {
  shareOpener = file.id;
  fileToShare = file;
  el('shareStatus').textContent = '';
  renderShare();
  el('shareDialog').showModal();
}
function focusItem(id) {
  const control = document.querySelector('[data-item-id="' + CSS.escape(id) + '"] .folder-menu');
  (control || el('title')).focus();
}
el('shareDialog').onclose = () => focusItem(shareOpener);
async function updateShare(method) {
  const file = fileToShare;
  const done = busy(el('shareDialog'), method === 'DELETE' ? el('revoke') : el('shareAction'),
    method === 'DELETE' ? 'Đang thu hồi…' : 'Đang tạo…');
  try {
    const result = await api('/api/files/' + file.id + '/share', { method });
    file.share = result.share;
    render();
    if (file === fileToShare) {
      renderShare();
      el('shareStatus').textContent = result.share ? 'Đã tạo liên kết.' : 'Đã thu hồi liên kết.';
    }
  } catch (error) { el('shareStatus').textContent = error.message; }
  finally { done(); renderShare(); el('shareAction').focus(); }
}
el('closeShare').onclick = () => el('shareDialog').close();
el('revoke').onclick = () => {
  el('revokeHelp').textContent = 'Người đang có liên kết đến “' + fileToShare.name + '” sẽ không thể mở tệp bằng địa chỉ này nữa.';
  el('revokeDialog').showModal();
};
el('keepShare').onclick = () => el('revokeDialog').close();
el('confirmRevoke').onclick = () => {
  el('revokeDialog').close();
  updateShare('DELETE');
};
el('shareAction').onclick = async () => {
  if (!fileToShare.share) return updateShare('POST');
  try {
    await navigator.clipboard.writeText(el('shareUrl').value);
    el('shareStatus').textContent = 'Đã sao chép liên kết.';
  } catch {
    el('shareUrl').select();
    el('shareStatus').textContent = 'Hãy sao chép địa chỉ đã chọn.';
  }
};
document.querySelector('.skip').onclick = event => {
  event.preventDefault();
  el('mainContent').focus();
};
async function loadDrive() {
  el('retryLoad').hidden = true;
  el('notice').textContent = '';
  render();
  try { await refresh(); }
  catch (error) {
    el('count').textContent = '';
    el('notice').textContent = error.message;
    el('retryLoad').hidden = false;
  }
}
el('retryLoad').onclick = loadDrive;
loadDrive();
let checking = false;
function idleView() {
  return ready && !document.hidden && !el('createMenu').open && !uploading && !restoring.size && !document.querySelector('dialog[open]') && !menuOpener;
}
async function checkRemote() {
  if (checking || !idleView()) return;
  checking = true;
  const before = db;
  try {
    const state = await api('/api/state');
    if (db === before && idleView() && JSON.stringify(state) !== JSON.stringify(db)) {
      const active = document.activeElement;
      const focusedItem = active.closest('[data-item-id]')?.dataset.itemId;
      const itemControl = active.classList.contains('folder-menu') ? '.folder-menu' : '.item-name';
      db = state;
      currentBranch = state.branch;
      el('branchCurrent').textContent = currentBranch ? 'Nhánh đang dùng · ' + currentBranch : '';
      render();
      if (!active.isConnected) {
        const replacement = focusedItem
          ? document.querySelector('[data-item-id="' + CSS.escape(focusedItem) + '"] ' + itemControl)
          : active.id && el(active.id);
        (replacement || el('title')).focus({preventScroll: true});
      }
    }
  } catch (error) { el('notice').textContent = error.message; }
  finally { checking = false; }
}
window.addEventListener('focus', checkRemote);
setInterval(checkRemote, 60000);
