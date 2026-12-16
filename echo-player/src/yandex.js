// Клиент неофициального API Яндекс Музыки (api.music.yandex.net).
// API закрытый и может меняться — все нестабильные места помечены "FRAGILE".
const crypto = require('crypto');
const { net } = require('electron');

const BASE = 'https://api.music.yandex.net';
// client_id мобильного приложения Яндекс Музыки (используется всеми неофициальными клиентами)
const CLIENT_ID = '23cabbbdc6cd418abb4b39c32c41195d';
const CLIENT_HEADER = 'YandexMusicAndroid/24022571';
const SIGN_KEY = 'p93jhgh689SBReK6ghtw62';       // FRAGILE: новый download-info (HMAC-SHA256)
const LEGACY_SALT = 'XGRlBW9FXlekgbPrRHuSiA';    // FRAGILE: старый get-mp3 (MD5)
const WAVE = 'user:onyourwave';

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const coverUrl = (uri, size) => (uri ? 'https://' + uri.replace('%%', `${size}x${size}`) : null);

function mapTrack(t) {
  if (!t || (t.id == null && t.realId == null)) return null;
  const album = (t.albums && t.albums[0]) || {};
  const credits=Array.from(new Map((t.artists||[]).filter(a=>a?.name).map(a=>[
    String(a.id??a.name),{id:a.id==null?null:String(a.id),name:a.name,portrait:coverUrl(a.cover?.uri||a.coverUri,400)}
  ])).values());
  return {
    source: 'ym',
    id: String(t.id ?? t.realId),
    albumId: album.id != null ? String(album.id) : null,
    title: t.title + (t.version ? ` (${t.version})` : ''),
    artist: credits.map(a=>a.name).join(', '),
    artistId: credits[0]?.id||null, credits,
    album: album.title || '',
    clip: t.backgroundVideoUri || null,
    genre: album.genre, year: album.year,
    cover: coverUrl(t.coverUri || t.ogImage, 400),
    thumb: coverUrl(t.coverUri || t.ogImage, 100),
    duration: Math.round((t.durationMs || 0) / 1000),
    available: t.available !== false,
    explicit: t.contentWarning === 'explicit',
  };
}

class YandexMusic {
  constructor() { this.token = null; this.uid = null; this.stationFrom = {}; }

  setToken(t) { this.token = t; if (!t) this.uid = null; }

  async req(path, { method = 'GET', query, form, json } = {}) {
    const url = new URL(path.startsWith('http') ? path : BASE + path);
    if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
    const headers = { 'X-Yandex-Music-Client': CLIENT_HEADER, 'Accept-Language': 'ru' };
    const initial=this.token;
    if(this.token && url.origin===BASE) headers.Authorization = 'OAuth ' + this.token;
    let body;
    if (form) { body = new URLSearchParams(form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (json) { body = JSON.stringify(json); headers['Content-Type'] = 'application/json'; }
    const res = await net.fetch(url.toString(), { method, headers, body, credentials:'omit',cache:'no-store' });
    const text = await res.text();
    if(initial!==this.token)throw Error("Аккаунт изменился");
    let data = null;
    try { data = JSON.parse(text); } catch { /* не JSON */ }
    if (!res.ok) {
      const err = new Error((data && (data.error?.message || data.result)) || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data && data.result !== undefined ? data.result : data;
  }

  // ---------- аккаунт ----------
  async status() {
    const r = await this.req('/account/status');
    const a = r.account || {};
    this.uid = a.uid != null ? String(a.uid) : null;
    return { uid: this.uid, login: a.login, name: a.displayName || a.fullName || a.login, plus: !!(r.plus && r.plus.hasPlus) };
  }

  // ---------- треки ----------
  async tracksByIds(refs) {
    const out = [];
    for (let i = 0; i < refs.length; i += 100) {
      const chunk = refs.slice(i, i + 100);
      const r = await this.req('/tracks', { method: 'POST', form: { 'track-ids': chunk.join(',') } });
      const map = new Map((r || []).map((t) => [String(t.id), t]));
      for (const ref of chunk) { const t = mapTrack(map.get(String(ref).split(':')[0])); if (t) out.push(t); }
    }
    return out;
  }

  async likedRefs() {
    const r = await this.req(`/users/${this.uid}/likes/tracks`);
    return ((r.library && r.library.tracks) || []).map((t) => (t.albumId ? `${t.id}:${t.albumId}` : String(t.id)));
  }

  async like(id, on = true) {
    return this.req(`/users/${this.uid}/likes/tracks/${on ? 'add-multiple' : 'remove'}`, { method: 'POST', form: { 'track-ids': id } });
  }

  // ---------- плейлисты ----------
  async playlists() {
    const r = await this.req(`/users/${this.uid}/playlists/list`);
    return (r || []).map((p) => ({
      uid: String(p.owner ? p.owner.uid : this.uid), kind: String(p.kind), title: p.title, count: p.trackCount || 0,
      cover: coverUrl((p.cover && (p.cover.uri || (p.cover.itemsUri && p.cover.itemsUri[0]))) || p.ogImage, 200),
    }));
  }

  async playlistRefs(uid, kind) {
    const r = await this.req(`/users/${uid}/playlists/${kind}`);
    return ((r && r.tracks) || []).map((t) => (t.albumId ? `${t.id}:${t.albumId}` : String(t.id)));
  }

  // ---------- поиск и каталог ----------
  async search(text) {
    const r = await this.req('/search', { query: { text, nocorrect: 'false', type: 'all', page: 0 } });
    const list = (k) => (r[k] && r[k].results) || [];
    return {
      tracks: list('tracks').map(mapTrack).filter(Boolean),
      artists: list('artists').map((a) => ({ id: String(a.id), name: a.name, cover: coverUrl(a.cover && a.cover.uri, 200) })),
      albums: list('albums').map((a) => ({
        id: String(a.id), title: a.title, artist: (a.artists || []).map((x) => x.name).join(', '), year: a.year,
        cover: coverUrl(a.coverUri, 200),
      })),
      playlists: list('playlists').map((p) => ({
        uid: String(p.uid || (p.owner && p.owner.uid)), kind: String(p.kind), title: p.title, count: p.trackCount || 0,
        cover: coverUrl((p.cover && (p.cover.uri || (p.cover.itemsUri && p.cover.itemsUri[0]))) || p.ogImage, 200),
      })),
    };
  }

  async artistTracks(id) {
    const r = await this.req(`/artists/${id}/tracks`, { query: { page: 0, 'page-size': 100 } });
    return ((r && r.tracks) || []).map(mapTrack).filter(Boolean);
  }

  async albumTracks(id) {
    const r = await this.req(`/albums/${id}/with-tracks`);
    return ((r && r.volumes) || []).flat().map(mapTrack).filter(Boolean);
  }

  // ---------- Моя волна (rotor) ----------
  async stations() {
    const r = await this.req('/rotor/stations/list', { query: { language: 'ru' } });
    return (r || []).filter((s) => s.station && s.station.id).map((s) => {
      const id = `${s.station.id.type}:${s.station.id.tag}`;
      this.stationFrom[id] = s.station.idForFrom;
      return { id, type: s.station.id.type, name: s.station.name };
    });
  }

  async similar(id) {
    if (!/^[0-9]+$/.test(id)) return [];
    const response = await this.req("/tracks/" + id + "/similar");
    return (response.similarTracks || []).map(mapTrack).filter(Boolean);
  }

  async waveStart(station = WAVE) {
    try {
      await this.req(`/rotor/station/${station}/feedback`, {
        method: 'POST', json: { type: 'radioStarted', timestamp: new Date().toISOString(), from: this.stationFrom[station] || 'wave' },
      });
    } catch { /* не критично */ }
    return this.waveTracks(station);
  }

  async waveTracks(station = WAVE, queue) {
    const r = await this.req(`/rotor/station/${station}/tracks`, { query: { settings2: 'true', queue } });
    return { batchId: r.batchId, tracks: ((r.sequence) || []).map((s) => mapTrack(s.track)).filter(Boolean) };
  }

  // type: trackStarted | trackFinished | skip
  async waveFeedback(station, type, trackId, seconds, batchId) {
    try {
      await this.req(`/rotor/station/${station || WAVE}/feedback`, {
        method: 'POST', query: { 'batch-id': batchId },
        json: { type, timestamp: new Date().toISOString(), trackId: String(trackId), totalPlayedSeconds: seconds || 0 },
      });
    } catch { /* не критично */ }
  }

  // Статистика прослушивания (попадает в историю Яндекс Музыки)
  async playAudio(t, seconds, duration) {
    try {
      await this.req('/play-audio', {
        method: 'POST',
        form: {
          'track-id': t.id, 'album-id': t.albumId || '', from: 'desktop_win-own_tracks-track-main', 'play-id': crypto.randomUUID(),
          uid: this.uid, timestamp: new Date().toISOString(), 'track-length-seconds': duration || 0,
          'total-played-seconds': seconds, 'end-position-seconds': seconds, 'client-now': new Date().toISOString(),
        },
      });
    } catch { /* не критично */ }
  }

  // ---------- ссылка на поток ----------
  // Возвращает { url, kind: 'hls' | 'file' }
  async streamUrl(id, quality = 'high') {
    let items;
    try {
      const ts = Math.floor(Date.now() / 1000);
      const sign = crypto.createHmac('sha256', SIGN_KEY).update(`${id}${ts}`).digest('base64');
      items = await this.req(`/tracks/${id}/download-info`, { query: { can_use_streaming: 'true', ts, sign } });
    } catch {
      items = await this.req(`/tracks/${id}/download-info`);
    }
    items = (Array.isArray(items) ? items : []).filter((i) => !i.preview);
    if (!items.length) throw new Error('Нет доступных потоков для трека');
    const byBitrate = (a, b) => (quality === 'low' ? a.bitrateInKbps - b.bitrateInKbps : b.bitrateInKbps - a.bitrateInKbps);

    const hls = items.filter((i) => i.container === 'hls' && i.downloadInfoUrl).sort(byBitrate)[0];
    if (hls) return { url: hls.downloadInfoUrl, kind: 'hls' };

    return this.mp3File(items,byBitrate);
  }

  async downloadUrl(id) {
    if(!this.token||!/^\d{1,20}$/.test(id))throw Error('Войдите в Яндекс Музыку');
    const items=await this.req('/tracks/'+id+'/download-info',{query:{can_use_streaming:'false'}});
    const files=(Array.isArray(items)?items:[]).filter(i=>!i.preview&&!i.drm&&i.container!=='hls'&&i.availableForDownload!==false);
    return this.mp3File(files,(a,b)=>b.bitrateInKbps-a.bitrateInKbps);
  }

  async mp3File(items,byBitrate) {
    // старый формат: downloadInfoUrl -> host/path/ts/s -> md5-подпись
    const mp3 = items.filter((i) => i.codec === 'mp3' && i.downloadInfoUrl).sort(byBitrate)[0];
    if (!mp3) throw new Error('Не удалось подобрать поток');
    const u = mp3.downloadInfoUrl + (mp3.downloadInfoUrl.includes('?') ? '&' : '?') + 'format=json';
    const d = await this.req(u);
    const sign = md5(LEGACY_SALT + d.path.slice(1) + d.s);
    return { url: `https://${d.host}/get-mp3/${sign}/${d.ts}${d.path}`, kind: 'file' };
  }
}

const ALLOWED = new Set([
  'status', 'tracksByIds', 'likedRefs', 'like', 'playlists', 'playlistRefs', 'search', 'artistTracks', 'albumTracks',
  'similar', 'stations', 'waveStart', 'waveTracks', 'waveFeedback', 'playAudio', 'streamUrl',
]);

module.exports = { YandexMusic, CLIENT_ID, ALLOWED };
