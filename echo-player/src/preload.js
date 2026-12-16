const { contextBridge, ipcRenderer } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  genius: query=>call('lyrics:genius',query),
  openService: name => call('service:open',name),
  echoSession: token => call('echo:session',token),
  youtubeInfo: id => call('youtube:info',id),
  deezer: (id, index) => call('deezer', id, index),
  auth: {
    status: () => call('auth:status'),
    login: () => call('auth:login'),
    logout: () => call('auth:logout'),
  },
  ym: (method, ...args) => call('ym', method, ...args),
  sc: (method, ...args) => call('sc', method, ...args),
  offline:{
    list:()=>call('offline:list'),
    url:id=>call('offline:url',id),
    save:track=>call('offline:save',track),
    remove:id=>call('offline:remove',id),
    cancel:id=>call('offline:cancel',id)
  },
  local: {
    list: () => call('local:list'),
    addFiles: () => call('local:addFiles'),
    addFolder: () => call('local:addFolder'),
    remove: (id) => call('local:remove', id),
  },
  imgData: (url) => call('img:data', url),
  toggleFullscreen: () => call('win:fullscreen'),
});
