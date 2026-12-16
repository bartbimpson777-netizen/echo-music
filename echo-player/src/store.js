// Крошечное JSON-хранилище в папке userData + шифрование токена через safeStorage.
const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

class Store {
  constructor(name) {
    this.file = path.join(app.getPath('userData'), name + '.json');
    this.data = {};
    this.timer = null;
    try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* первый запуск */ }
  }
  get(key, def) { return key in this.data ? this.data[key] : def; }
  set(key, value) {
    this.data[key] = value;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 400);
  }
  del(key) { delete this.data[key]; this.set('_', 0); }
  flush() {
    clearTimeout(this.timer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.data));
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (e) { console.error('store flush', e); }
  }
  saveToken(token) {
    if (safeStorage.isEncryptionAvailable()) {
      this.set('tokenEnc', safeStorage.encryptString(token).toString('base64'));
      delete this.data.token;
    } else {
      this.set('token', token);
    }
  }
  loadToken() {
    try {
      if (this.data.tokenEnc) return safeStorage.decryptString(Buffer.from(this.data.tokenEnc, 'base64'));
    } catch { /* ключ недоступен */ }
    return this.data.token || null;
  }
  clearToken() { delete this.data.token; delete this.data.tokenEnc; this.set('_', 0); }
}

module.exports = { Store };
