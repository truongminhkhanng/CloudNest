const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function main() {
  const { driveApi, newDrive, DriveError } = await import('./drive.mjs');
  const directory = process.env.CLOUDNEST_DATA_DIR || path.join(__dirname, 'data');
  const manifest = path.join(directory, 'db.json');
  const blobPath = id => {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid blob ID');
    return path.join(directory, 'blobs', id);
  };
  const store = {
    read() {
      let data;
      try { data = fs.readFileSync(manifest, 'utf8'); }
      catch (error) {
        if (error.code === 'ENOENT') return newDrive();
        throw error;
      }
      const db = JSON.parse(data);
      if (!Array.isArray(db.folders) || !Array.isArray(db.files)) throw new Error('Invalid manifest');
      return db;
    },
    change(update, blob) {
      fs.mkdirSync(directory, { recursive: true });
      const lock = path.join(directory, '.write-lock');
      try { fs.mkdirSync(lock); }
      catch (error) {
        if (error.code === 'EEXIST') throw new DriveError(409, 'Kho lưu trữ đang bận. Hãy thử lại.');
        throw error;
      }
      const temp = path.join(directory, randomUUID() + '.tmp');
      let writtenBlob;
      try {
        const db = this.read();
        const removedBlobs = new Set(db.pendingBlobDeletes || []);
        const result = update(db, removedBlobs);
        if (blob) {
          fs.mkdirSync(path.join(directory, 'blobs'), { recursive: true });
          fs.writeFileSync(blobPath(blob.id), blob.bytes, { flag: 'wx' });
          writtenBlob = blobPath(blob.id);
        }
        const saveManifest = () => {
          fs.writeFileSync(temp, JSON.stringify(db), { flag: 'wx' });
          fs.renameSync(temp, manifest);
        };
        if (removedBlobs.size) db.pendingBlobDeletes = [...removedBlobs];
        saveManifest();
        writtenBlob = undefined;
        // Commit the manifest before unlinking. A later write retries interrupted cleanup.
        if (removedBlobs.size) {
          for (const id of removedBlobs) {
            try { fs.rmSync(blobPath(id), { force: true }); removedBlobs.delete(id); }
            catch { /* Keep the pending entry if the file is locked. */ }
          }
          if (removedBlobs.size < db.pendingBlobDeletes.length) {
            if (removedBlobs.size) db.pendingBlobDeletes = [...removedBlobs];
            else delete db.pendingBlobDeletes;
            try { saveManifest(); }
            catch { /* The committed queue remains safe to replay. */ }
          }
        }
        return result;
      } catch (error) {
        if (writtenBlob) fs.rmSync(writtenBlob, { force: true });
        throw error;
      } finally {
        fs.rmSync(temp, { force: true });
        fs.rmdirSync(lock);
      }
    },
    bytes(id) { return fs.readFileSync(blobPath(id)); }
  };
  const assets = { '/': 'index.html', '/index.html': 'index.html', '/drive.js': 'drive.js', '/drive.css': 'drive.css', '/robots.txt': 'robots.txt' };
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' };
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex');
    try {
      const port = server.address().port;
      const host = req.headers.host;
      if (![ 'localhost:' + port, '127.0.0.1:' + port ].includes(host) || !req.url.startsWith('/') || req.url.startsWith('//')) {
        res.writeHead(403).end();
        return;
      }
      const url = new URL('http://' + host + req.url);
      if ((req.method === 'GET' || req.method === 'HEAD') && Object.hasOwn(assets, url.pathname)) {
        const name = assets[url.pathname];
        res.writeHead(200, { 'Content-Type': types[path.extname(name)] + '; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        res.end(fs.readFileSync(path.join(__dirname, 'public', name)));
        return;
      }
      const init = { method: req.method, headers: req.headers };
      if (!['GET', 'HEAD'].includes(req.method)) {
        const limit = url.pathname === '/api/files' ? 4194304 : url.pathname === '/api/selection' ? 65536 : 4096;
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size <= limit) chunks.push(chunk);
        }
        if (size > limit) {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Dữ liệu quá lớn. Hãy chọn tệp tối đa 4 MiB.' }));
          return;
        }
        init.body = Buffer.concat(chunks);
      }
      const result = await driveApi(new Request(url, init), store, randomUUID);
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.listen(Number(process.env.PORT || 8787), '127.0.0.1', () => {
    console.log('CloudNest Drive http://127.0.0.1:' + server.address().port);
  });
}
main().catch(() => { console.error('CloudNest Drive could not start.'); process.exitCode = 1; });

