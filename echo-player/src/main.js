const { app, BrowserWindow, ipcMain, dialog, session, Menu, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { fileURLToPath } = require('url');
const {owner,callback,restore}=require('./account');
const {randomUUID}=require('node:crypto');
const { Store } = require('./store');
const { YandexMusic, CLIENT_ID, ALLOWED } = require('./yandex');
const local = require('./local');
const { SoundCloud, ALLOWED: SC_ALLOWED } = require('./soundcloud');

// Медиаклавиши и системный виджет "Сейчас играет" через Chromium (без глобальных хуков — легче)
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService');

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null;
let store, ym, sc, echoSession;
const {Offline}=require('./offline');
let downloads;
let generation=0;
function resetYandex(){
  downloads?.unlink(ym.token);
  generation++;
  ym.setToken(null);
  ym=new YandexMusic();
  store.clearToken();
  store.del('owner');
  store.flush();
}
const imgCache = new Map(); // url -> dataURL (маленький LRU)

function createWindow() {
  const isMac = process.platform === 'darwin';
  win = new BrowserWindow({
    width: 1280, height: 780, minWidth: 980, minHeight: 620,
    backgroundColor: '#0a0a0c',
    autoHideMenuBar: true,
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#0a0a0c', symbolColor: '#ffffff', height: 44 } }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      spellcheck: false, devTools: !app.isPackaged,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
}

// hls.js грузит сегменты из рендерера — разрешаем CORS для доменов Яндекса
function allowYandexCors() {
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ['https://*.yandex.ru/*', 'https://*.yandex.net/*', 'https://*.yandex.com/*', 'https://*.sndcdn.com/*', 'https://*.soundcloud.cloud/*'] },
    (details, cb) => {
      const h = details.responseHeaders;
      for (const k of Object.keys(h)) if (k.toLowerCase().startsWith('access-control-allow-')) delete h[k];
      h['Access-Control-Allow-Origin'] = ['*'];
      h['Access-Control-Allow-Headers'] = ['*'];
      cb({ responseHeaders: h });
    },
  );
}

// ---------- OAuth (implicit flow: токен приходит во фрагменте редиректа) ----------
function oauthLogin() {
  return new Promise((resolve) => {
    const state=randomUUID();
    let done = false;
    const w = new BrowserWindow({
      width: 520, height: 720, parent: win, modal: true, autoHideMenuBar: true, title: 'Вход через Яндекс',
      webPreferences: { partition: 'yandex-'+state, sandbox:true, contextIsolation:true, nodeIntegration:false },
    });
    const finish = (token) => { if (done) return; done = true; resolve(token); if (!w.isDestroyed()) w.destroy(); };
    const check = (e, url) => {
      const token=callback(url,state);
      if (token) { e?.preventDefault?.();finish(token); }
    };
    w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    w.webContents.on('will-redirect', check);
    w.webContents.on('will-navigate', check);
    w.webContents.on('did-navigate', (e, url) => check(null, url));
    w.webContents.on('did-navigate-in-page', (e, url) => check(null, url));
    w.on('closed', () => finish(null));
    w.loadURL(`https://oauth.yandex.ru/authorize?response_type=token&client_id=${CLIENT_ID}&force_confirm=yes&state=${state}`);
  });
}

async function authStatus() {
  if (!ym.token) return { loggedIn: false };
  const client=ym;
  try {
    const s = await client.status();
    if(client!==ym)return {loggedIn:false};
    if(!s.uid||s.uid==='0'){resetYandex();return {loggedIn:false,error:'Выберите свой аккаунт Яндекса'}}
    return { loggedIn: true, ...s };
  } catch (e) {
    if(client===ym && (e.status===401 || e.status===403))resetYandex();
    return { loggedIn: false, error: e.message };
  }
}

function setupIpc() {
  const {shell} = require('electron');
  const credentials = new Store('echo-account');
  echoSession=credentials.loadToken()||'';
  ym.setToken(restore(store,echoSession));
  downloads=new Offline(path.join(app.getPath('userData'),'offline'),(url,options)=>net.fetch(url,options),()=>ym);
  ipcMain.handle('offline:list',()=>downloads.list());
  ipcMain.handle('offline:url',(_,id)=>downloads.url(id));
  ipcMain.handle('offline:save',(_,track)=>downloads.save(track));
  ipcMain.handle('offline:remove',(_,id)=>downloads.remove(id));
  ipcMain.handle('offline:cancel',(_,id)=>downloads.cancel(id));
  ipcMain.handle('echo:session', (_,token) => {
    if(token===undefined)return echoSession;
    if(typeof token!=='string'||(token&&!/^[a-f0-9]{64}$/.test(token)))throw Error('Неверная сессия');
    if(echoSession!==token)resetYandex();
    echoSession=token;
    credentials.clearToken();
    if(token&&require('electron').safeStorage.isEncryptionAvailable())credentials.saveToken(token);
    credentials.flush();
  });
  ipcMain.handle('lyrics:genius',(_,query)=>{
    if(typeof query!=='string'||!query.trim())return;
    return shell.openExternal('https://genius.com/search?q='+encodeURIComponent(query.slice(0,320)));
  });
  ipcMain.handle('service:open', (_,url) => {
    const target = new URL(url);
    if (['https://accounts.spotify.com/authorize','https://accounts.google.com/o/oauth2/v2/auth','https://secure.soundcloud.com/authorize','https://connect.deezer.com/oauth/auth.php'].includes(target.origin+target.pathname)) return shell.openExternal(target.href);
  });
  ipcMain.handle('youtube:info', async (_,id) => {
    if (!/^[\w-]{11}$/.test(id)) throw Error('Неверный ID видео');
    const url = new URL('https://www.youtube.com/oembed');
    url.searchParams.set('url','https://www.youtube.com/watch?v='+id);
    url.searchParams.set('format','json');
    const response=await net.fetch(url.href,{signal:AbortSignal.timeout(8000)});
    return response.ok ? response.json() : null;
  });
  ipcMain.handle('deezer', async (_, id, index) => {
    if (!/^\d+$/.test(id) || !Number.isInteger(index)) throw new Error('Неверная ссылка');
    const r = await net.fetch('https://api.deezer.com/playlist/' + id + '/tracks?limit=100&index=' + index, { signal: AbortSignal.timeout(15000) });
    return r.json();
  });
  ipcMain.handle('auth:status', authStatus);
  ipcMain.handle('auth:login', async () => {
    const active=generation;
    const token = await oauthLogin();
    if (!token||active!==generation) return { loggedIn: false, cancelled: true };
    resetYandex();
    ym.setToken(token);
    const result=await authStatus();
    if(result.loggedIn&&echoSession&&require('electron').safeStorage.isEncryptionAvailable()){
      store.set('owner',owner(echoSession));
      store.saveToken(token);
      store.flush();
    }
    return result;
  });
  ipcMain.handle('auth:logout', async () => {
    resetYandex();
    await session.fromPartition('persist:yandex-auth').clearStorageData();
    return { loggedIn: false };
  });

  ipcMain.handle('ym', async (e, method, ...args) => {
    if (!ALLOWED.has(method)) throw new Error('Неизвестный метод: ' + method);
    const client=ym;
    if(!client.token||!client.uid)throw Error('Войдите в Яндекс Музыку');
    const result=await client[method](...args);
    if(client!==ym)throw Error('Аккаунт изменился');
    return result;
  });

  ipcMain.handle('sc', async (e, method, ...args) => {
    if (!SC_ALLOWED.has(method)) throw new Error('Неизвестный метод: ' + method);
    return sc[method](...args);
  });

  // Картинка -> data URL: обходит CORS и позволяет читать пиксели для динамического фона
  ipcMain.handle('img:data', async (e, url) => {
    if (!url) return null;
    if (imgCache.has(url)) { const v = imgCache.get(url); imgCache.delete(url); imgCache.set(url, v); return v; }
    try {
      let buf, mime = 'image/jpeg';
      if (url.startsWith('file:')) {
        const p = fileURLToPath(url);
        buf = fs.readFileSync(p);
        if (p.toLowerCase().endsWith('.png')) mime = 'image/png';
      } else {
        const r = await net.fetch(url);
        if (!r.ok) return null;
        mime = r.headers.get('content-type') || mime;
        buf = Buffer.from(await r.arrayBuffer());
      }
      const data = `data:${mime};base64,${buf.toString('base64')}`;
      imgCache.set(url, data);
      if (imgCache.size > 24) imgCache.delete(imgCache.keys().next().value);
      return data;
    } catch { return null; }
  });

  // ---------- локальная библиотека ----------
  const coversDir = () => path.join(app.getPath('userData'), 'covers');
  const merge = (tracks) => {
    const lib = store.get('local', []);
    const known = new Set(lib.map((t) => t.id));
    const fresh = tracks.filter((t) => !known.has(t.id));
    store.set('local', lib.concat(fresh));
    return fresh.length;
  };
  ipcMain.handle('local:list', () => store.get('local', []));
  ipcMain.handle('local:addFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Добавить музыку', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Аудио', extensions: [...local.EXT].map((x) => x.slice(1)) }],
    });
    if (r.canceled) return { added: 0, tracks: store.get('local', []) };
    const added = merge(await local.readAll(r.filePaths, coversDir()));
    return { added, tracks: store.get('local', []) };
  });
  ipcMain.handle('local:addFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Добавить папку с музыкой', properties: ['openDirectory'] });
    if (r.canceled) return { added: 0, tracks: store.get('local', []) };
    const files = await local.scanFolder(r.filePaths[0]);
    const added = merge(await local.readAll(files, coversDir()));
    return { added, tracks: store.get('local', []) };
  });
  ipcMain.handle('local:remove', (e, id) => {
    store.set('local', store.get('local', []).filter((t) => t.id !== id));
    return store.get('local', []);
  });

  ipcMain.handle('win:fullscreen', () => { if (win) win.setFullScreen(!win.isFullScreen()); });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  store = new Store('echo-player');
  ym = new YandexMusic();
  sc = new SoundCloud(store);
  session.fromPartition('persist:yandex-auth').clearStorageData().catch(()=>{});
  allowYandexCors();
  setupIpc();
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('before-quit', () => store && store.flush());
app.on('window-all-closed', () => app.quit());
