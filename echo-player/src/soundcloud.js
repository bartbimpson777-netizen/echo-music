// Запасной источник: если трека нет в Яндекс Музыке, ищем его в SoundCloud.
// Используется api-v2.soundcloud.com — тот же API, что и у сайта. Он неофициальный и может измениться.
// client_id можно задать вручную в настройках; если не задан — берём его со страницы soundcloud.com.
const { net } = require('electron');

const API = 'https://api-v2.soundcloud.com';

const norm = (s) => String(s || '').toLowerCase()
  .replace(/[\(\[][^)\]]*[\)\]]/g, ' ')            // (feat. …), [Remix] и т.п.
  .replace(/\b(feat|ft|prod)\b.*$/, ' ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

class SoundCloud {
  constructor(store) {
    this.store = store;
    this.clientId = store.get('scClientId', null);
    this.manual = !!this.clientId;
    this.cache = new Map();   // "artist|title" -> результат поиска (или null)
  }

  setClientId(id) {
    id = (id || '').trim();
    this.clientId = id || null;
    this.manual = !!id;
    this.store.set('scClientId', id || null);
    this.cache.clear();
    return this.status();
  }
  status() { return { clientId: !!this.clientId, manual: this.manual }; }

  async getJson(url) {
    const r = await net.fetch(url, { headers: { Accept: 'application/json' } });
    if (r.status === 401 || r.status === 403) { const e = new Error('SoundCloud отклонил client_id'); e.auth = true; throw e; }
    if (!r.ok) throw new Error('SoundCloud: HTTP ' + r.status);
    return r.json();
  }

  // Достаём client_id из скриптов главной страницы (неофициально, может перестать работать)
  async discoverClientId() {
    const html = await (await net.fetch('https://soundcloud.com/')).text();
    const scripts = [...html.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1]).reverse();
    for (const src of scripts) {
      try {
        const js = await (await net.fetch(src)).text();
        const m = /client_id\s*[:=]\s*"([a-zA-Z0-9]{32})"/.exec(js);
        if (m) { this.clientId = m[1]; return m[1]; }
      } catch { /* следующий скрипт */ }
    }
    throw new Error('Не удалось получить client_id SoundCloud — укажите его вручную в настройках');
  }

  async call(path, params = {}, retry = true) {
    if (!this.clientId) await this.discoverClientId();
    const u = new URL(path.startsWith('http') ? path : API + path);
    for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
    u.searchParams.set('client_id', this.clientId);
    try { return await this.getJson(u.toString()); }
    catch (e) {
      if (e.auth && retry && !this.manual) { this.clientId = null; return this.call(path, params, false); }
      throw e;
    }
  }

  score(want, c) {
    const wt = norm(want.title), wa = norm(want.artist);
    const ct = norm(c.title), ca = norm(c.user && c.user.username), cfull = ct + ' ' + ca;
    let s = 0;
    if (ct === wt) s += 5; else if (ct.includes(wt) || wt.includes(ct)) s += 3;
    else if (wt.split(' ').filter((w) => w.length > 2 && cfull.includes(w)).length >= Math.max(1, wt.split(' ').length - 1)) s += 2;
    else return 0;
    const first = wa.split(' ')[0];
    if (wa && (cfull.includes(wa) || (first && first.length > 2 && cfull.includes(first)))) s += 3;
    if (want.duration && c.duration) {
      const d = Math.abs(want.duration - c.duration / 1000);
      if (d <= 4) s += 2; else if (d <= 12) s += 1; else if (d > 40) s -= 3;
    }
    if (/\b(cover|karaoke|instrumental|slowed|sped up|nightcore|remix|bass boosted|8d)\b/i.test(c.title) && !/\b(cover|karaoke|instrumental|slowed|sped up|nightcore|remix|bass boosted|8d)\b/i.test(want.title)) s -= 4;
    return s;
  }

  // Ищет трек и возвращает { url, kind, match } для воспроизведения
  async findStream(want) {
    const key = norm(want.artist) + '|' + norm(want.title);
    let best = this.cache.get(key);
    if (best === undefined) {
      const q = `${want.artist} ${want.title}`.replace(/\s+/g, ' ').trim();
      const r = await this.call('/search/tracks', { q, limit: 12 });
      best = (r.collection || [])
        .filter((c) => c.streamable !== false && c.policy !== 'BLOCK' && c.policy !== 'SNIP') // SNIP — только 30-секундный фрагмент
        .map((c) => ({ c, s: this.score(want, c) }))
        .filter((x) => x.s >= 8)   // нужно совпадение и названия, и исполнителя
        .sort((a, b) => b.s - a.s)[0] || null;
      this.cache.set(key, best);
      if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value);
    }
    if (!best) throw new Error('Не нашёл этот трек и в SoundCloud');
    const c = best.c;
    const tcs = (c.media && c.media.transcodings) || [];
    // предпочитаем прогрессивный mp3 (проще, без hls.js), затем HLS
    const pick = tcs.find((t) => t.format.protocol === 'progressive' && /mpeg/.test(t.format.mime_type))
      || tcs.find((t) => t.format.protocol === 'hls' && /mpeg|mp4|opus|ogg/.test(t.format.mime_type));
    if (!pick) throw new Error('У трека в SoundCloud нет доступного потока');
    const r = await this.call(pick.url, { track_authorization: c.track_authorization });
    if (!r.url) throw new Error('SoundCloud не вернул ссылку на поток');
    return {
      url: r.url, kind: pick.format.protocol === 'hls' ? 'hls' : 'file',
      match: { title: c.title, artist: c.user && c.user.username, link: c.permalink_url },
    };
  }
}

const ALLOWED = new Set(['findStream', 'setClientId', 'status']);
module.exports = { SoundCloud, ALLOWED };
