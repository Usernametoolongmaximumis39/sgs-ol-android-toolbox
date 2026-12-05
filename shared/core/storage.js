export class Settings {
  constructor(storage, prefix = 'sgstoolbox:', listeners = new Set(), temporary = new Map()) {
    this.storage = storage; this.prefix = prefix; this.listeners = listeners; this.temporary = temporary;
  }
  get(key, fallback) {
    const fullKey = this.prefix + key;
    if (this.temporary.has(fullKey)) return this.temporary.get(fullKey);
    try { const raw = this.storage?.getItem(fullKey); return raw === null || raw === undefined ? fallback : JSON.parse(raw); }
    catch { return fallback; }
  }
  set(key, value, temporaryFallback = false) {
    const fullKey = this.prefix + key;
    try {
      if (!this.storage) throw new Error('浏览器未提供本机存储');
      this.storage.setItem(fullKey, JSON.stringify(value));
      this.temporary.delete(fullKey);
    } catch (error) {
      if (!temporaryFallback) throw error;
      this.temporary.set(fullKey, value);
      return value;
    }
    for (const listener of this.listeners) {
      try { listener(fullKey); } catch { /* The setting has already been saved. */ }
    }
    return value;
  }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  namespace(id) { return new Settings(this.storage, this.prefix + id + ':', this.listeners, this.temporary); }
}

const PACKAGE_DATABASE = 'sgs-ol-toolbox';
const PACKAGE_STORE = 'plugins';

export function readSavedPackage(indexedDB, id) {
  if (!indexedDB) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(PACKAGE_DATABASE);
    let missing = false;
    open.onupgradeneeded = () => { missing = true; open.transaction.abort(); };
    open.onerror = () => missing ? resolve(undefined) : reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const request = db.transaction(PACKAGE_STORE).objectStore(PACKAGE_STORE).get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

export class PackageStore {
  constructor(indexedDB, databaseName = PACKAGE_DATABASE) { this.indexedDB = indexedDB; this.databaseName = databaseName; this.dbPromise = null; }
  open() {
    if (!this.indexedDB) return Promise.reject(new Error('浏览器未提供 IndexedDB，无法保存插件安装。'));
    if (this.dbPromise) return this.dbPromise;
    const opening = new Promise((resolve, reject) => {
      const request = this.indexedDB.open(this.databaseName, 1);
      let blocked = false;
      request.onupgradeneeded = () => request.result.createObjectStore(PACKAGE_STORE, { keyPath: 'id' });
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        const clear = () => { if (this.dbPromise === opening) this.dbPromise = null; };
        db.onversionchange = () => { clear(); db.close(); };
        db.onclose = clear;
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => { blocked = true; reject(new Error('插件存储被其他页面占用')); };
    });
    this.dbPromise = opening;
    void opening.catch(() => { if (this.dbPromise === opening) this.dbPromise = null; });
    return opening;
  }
  async list() { const db = await this.open(); return new Promise((resolve, reject) => { const req = db.transaction(PACKAGE_STORE).objectStore(PACKAGE_STORE).getAll(); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); }); }
  put(record) { return this.putMany([record]); }
  async putMany(records) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(PACKAGE_STORE, 'readwrite');
      const store = tx.objectStore(PACKAGE_STORE);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('插件存储事务已中止'));
      try { for (const record of records) store.put(record); }
      catch (error) { tx.abort(); reject(error); }
    });
  }
  async delete(id) { const db = await this.open(); return new Promise((resolve, reject) => { const tx = db.transaction(PACKAGE_STORE, 'readwrite'); tx.objectStore(PACKAGE_STORE).delete(id); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); }); }
}

export function packageInstallationKey(record) {
  if (!record) return '';
  return JSON.stringify([
    record.active?.sha256 || null, record.previous?.sha256 || (record.previous?.builtin ? 'builtin' : null),
    record.uninstalled === true, record.mergedInto || null, record.appliedBuiltinMigrations || []
  ]);
}
