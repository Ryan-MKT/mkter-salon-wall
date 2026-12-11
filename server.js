// 便條貼網站：零依賴 Node 伺服器。資料存 data/notes.json，圖片存 data/img/
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA = path.join(__dirname, 'data');
const IMG = path.join(DATA, 'img');
const DB = path.join(DATA, 'notes.json');
const PUBLIC = path.join(__dirname, 'public');
fs.mkdirSync(IMG, { recursive: true });
let notes = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB, 'utf8')) : [];

const save = () => fs.writeFileSync(DB, JSON.stringify(notes));
const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
};
const readBody = (req) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 6 * 1024 * 1024) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });

// 圖片：前端已轉成 JPEG data URL
function storeImage(dataUrl) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new Error('bad image');
  const file = crypto.randomBytes(12).toString('hex') + '.jpg';
  fs.writeFileSync(path.join(IMG, file), Buffer.from(m[1], 'base64'));
  return file;
}
// 社群連結：選填，只收 http(s) 網址，避免 javascript: 之類的連結
const parseLink = (v) => {
  const s = String(v || '').trim().slice(0, 300);
  if (s && !/^https?:\/\//i.test(s)) throw new Error('社群連結要用 http:// 或 https:// 開頭');
  return s;
};
const removeImage = (file) => {
  if (file) fs.rmSync(path.join(IMG, file), { force: true });
};

const publicNote = (n, owner) => ({
  id: n.id,
  name: n.name,
  title: n.title || '',
  link: n.link || '',
  text: n.text,
  image: n.image ? '/img/' + n.image : null,
  updatedAt: n.updatedAt,
  mine: !!owner && n.owner === owner,
});

const MIME = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css' };
function serveFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const owner = req.headers['x-owner'] || '';

    if (url.pathname === '/api/notes' && req.method === 'GET') {
      return json(res, 200, notes.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((n) => publicNote(n, owner)));
    }

    if (url.pathname === '/api/notes' && req.method === 'POST') {
      if (!owner) return json(res, 400, { error: 'no owner' });
      if (notes.some((n) => n.owner === owner)) return json(res, 409, { error: '你已經貼過便條了，請用修改' });
      const b = JSON.parse(await readBody(req));
      const name = String(b.name || '').trim().slice(0, 20);
      const title = String(b.title || '').trim().slice(0, 40);
      const text = String(b.text || '').trim().slice(0, 100);
      if (!name || !title || !text) return json(res, 400, { error: '暱稱、標題和內文都要填' });
      const link = parseLink(b.link);
      const note = { id: crypto.randomBytes(6).toString('hex'), owner, name, title, link, text, image: b.image ? storeImage(b.image) : null, updatedAt: Date.now() };
      notes.push(note);
      save();
      return json(res, 200, publicNote(note, owner));
    }

    const m = /^\/api\/notes\/([a-f0-9]+)$/.exec(url.pathname);
    if (m && (req.method === 'PUT' || req.method === 'DELETE')) {
      const note = notes.find((n) => n.id === m[1]);
      if (!note) return json(res, 404, { error: '找不到便條' });
      if (!owner || note.owner !== owner) return json(res, 403, { error: '只能改自己的便條' });
      if (req.method === 'DELETE') {
        removeImage(note.image);
        notes = notes.filter((n) => n !== note);
        save();
        return json(res, 200, { ok: true });
      }
      const b = JSON.parse(await readBody(req));
      const name = String(b.name || '').trim().slice(0, 20);
      const title = String(b.title || '').trim().slice(0, 40);
      const text = String(b.text || '').trim().slice(0, 100);
      if (!name || !title || !text) return json(res, 400, { error: '暱稱、標題和內文都要填' });
      const link = parseLink(b.link);
      // b.image：undefined＝不變、null＝移除、data URL＝換新圖
      if (b.image === null) { removeImage(note.image); note.image = null; }
      else if (typeof b.image === 'string') { removeImage(note.image); note.image = storeImage(b.image); }
      note.name = name;
      note.title = title;
      note.link = link;
      note.text = text;
      note.updatedAt = Date.now();
      save();
      return json(res, 200, publicNote(note, owner));
    }

    if (req.method === 'GET' && url.pathname.startsWith('/img/')) {
      const f = path.basename(url.pathname);
      return serveFile(res, path.join(IMG, f));
    }
    if (req.method === 'GET' && /^\/notes\/note-[1-9]\.png$/.test(url.pathname)) {
      return serveFile(res, path.join(PUBLIC, url.pathname));
    }
    if (req.method === 'GET' && /^\/assets\/[\w-]+\.png$/.test(url.pathname)) {
      return serveFile(res, path.join(PUBLIC, url.pathname));
    }
    if (req.method === 'GET' && (url.pathname === '/'||url.pathname === '/index.html')) {
      return serveFile(res, path.join(PUBLIC, 'index.html'));
    }
    res.writeHead(404); res.end('Not found');
  } catch (e) {
    json(res, 400, { error: e.message });
  }
}).listen(PORT, () => console.log('便條貼網站已啟動： http://localhost:' + PORT));
