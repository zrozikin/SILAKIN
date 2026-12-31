/**
 * storage-db.js
 * Penyimpanan persisten berbasis IndexedDB agar cicilan foto harian lintas
 * hari/minggu selama satu triwulan (ratusan foto di banyak RHK) tersimpan
 * aman tanpa terbentur batas kuota ~5MB milik localStorage.
 */

const DB_NAME = 'SiLakinDB';
const DB_VERSION = 1;
const STORE_NAME = 'workspace';
const STATE_KEY = 'current_state_v3';

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia pada peramban ini.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadWorkspaceState() {
  try {
    const db = await openDb();
    const data = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(STATE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (data) return data;
  } catch (err) {
    console.warn('Gagal membaca IndexedDB, mencoba localStorage:', err);
  }

  // Fallback / migration from older localStorage keys
  for (const key of ['silakin_ekinerja_state_v3', 'silakin_ekinerja_state_v2', 'silakin_ekinerja_state_v1']) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch {
      // continue
    }
  }
  return null;
}

export async function saveWorkspaceState(state) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(state, STATE_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    return { engine: 'IndexedDB', ok: true, savedAt: new Date().toISOString() };
  } catch (err) {
    console.warn('Gagal menyimpan ke IndexedDB, mencoba localStorage:', err);
    try {
      localStorage.setItem('silakin_ekinerja_state_v3', JSON.stringify(state));
      return { engine: 'localStorage', ok: true, savedAt: new Date().toISOString() };
    } catch {
      return { engine: 'memory', ok: false, savedAt: new Date().toISOString() };
    }
  }
}

export async function getStorageEstimateMb() {
  try {
    if (navigator.storage?.estimate) {
      const { usage = 0 } = await navigator.storage.estimate();
      return (usage / (1024 * 1024)).toFixed(1);
    }
  } catch {
    // ignore
  }
  return null;
}

export function createDraftBackupBlob(state) {
  const payload = {
    app: 'SiLakin',
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    state,
  };
  return new Blob([JSON.stringify(payload)], { type: 'application/json;charset=utf-8' });
}

export async function parseDraftBackupFile(file) {
  const text = await file.text();
  const parsed = JSON.parse(text);
  if (parsed?.app === 'SiLakin' && parsed.state) {
    return parsed.state;
  }
  if (parsed?.rhkList && parsed?.pegawai) {
    return parsed;
  }
  throw new Error('Format file cadangan draf SiLakin tidak dikenali.');
}
