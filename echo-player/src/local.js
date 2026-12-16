// Локальные файлы: поиск, чтение тегов и обложек.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

// Форматы, которые Chromium (Electron) воспроизводит без конвертации
const EXT = new Set(['.mp3', '.flac', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.webm']);
exports.EXT = EXT;

async function walk(dir, out) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (EXT.has(path.extname(e.name).toLowerCase())) out.push(p);
  }
}
exports.scanFolder = async (dir) => { const out = []; await walk(dir, out); return out; };

let mmPromise = null;
const loadMM = () => (mmPromise ||= import('music-metadata').catch(() => null));

async function readMeta(file, coversDir) {
  const t = {
    source: 'local', id: 'local:' + file, path: file, url: pathToFileURL(file).href,
    title: path.basename(file, path.extname(file)), artist: '', album: '', duration: 0, cover: null, thumb: null,
  };
  const mm = await loadMM();
  if (!mm) return t;
  try {
    const m = await mm.parseFile(file, { duration: true });
    const c = m.common;
    t.title = c.title || t.title;
    t.artist = c.artist || c.albumartist || '';
    const names=c.artists?.length?c.artists:[t.artist];
    t.credits=[...new Set(names.filter(Boolean))].map(name=>({name}));
    if(t.credits.length>1)t.artist=t.credits.map(a=>a.name).join(', ');
    t.album = c.album || '';
    t.genre = c.genre?.[0]; t.year = c.year;
    t.duration = Math.round(m.format.duration || 0);
    const pic = c.picture && c.picture[0];
    if (pic) {
      const ext = /png/i.test(pic.format) ? '.png' : '.jpg';
      const f = path.join(coversDir, crypto.createHash('md5').update(pic.data).digest('hex') + ext);
      if (!fs.existsSync(f)) { fs.mkdirSync(coversDir, { recursive: true }); fs.writeFileSync(f, pic.data); }
      t.cover = t.thumb = pathToFileURL(f).href;
    }
  } catch { /* битые теги — оставляем имя файла */ }
  return t;
}

exports.readAll = async (files, coversDir, concurrency = 4) => {
  const out = new Array(files.length);
  let i = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (i < files.length) { const n = i++; out[n] = await readMeta(files[n], coversDir); }
  }));
  return out;
};
