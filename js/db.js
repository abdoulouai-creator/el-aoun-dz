/**
 * js/db.js — v2
 * إدارة قاعدة البيانات المحلية IndexedDB لتطبيق «العون الذكي» (v2)
 * - تخزين 100% محلي للمعاينات الرسمية، الصور المضغوطة، الإعدادات (أسماء الفرقة، نقطة التحليل).
 * - قفل خصوصية محلي مشفر ببصمة SHA-256 عبر Web Crypto API مع خيار إعادة الضبط ومسح الأرشيف.
 * - تصدير واستعادة النسخ الاحتياطية بصيغة JSON (مع خيار تضمين أو استثناء الصور).
 */

export const DB_NAME = 'ElAounDZ_DB';
export const DB_VERSION = 2;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('inspections')) {
        const store = db.createObjectStore('inspections', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('photos')) {
        const store = db.createObjectStore('photos', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
        store.createIndex('aiStatus', 'aiStatus', { unique: false });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function generateInspectionNumber() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = String(Math.floor(1000 + Math.random() * 9000));
  return `DZ-${y}${m}${d}-${rand}`;
}

/* ==================== Inspections ==================== */

export async function saveInspection(record) {
  const db = await openDB();
  const tx = db.transaction('inspections', 'readwrite');
  const item = {
    id: record.id || `insp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    inspectionNumber: String(record.inspectionNumber || generateInspectionNumber()).trim(),
    shopName: String(record.shopName || '').trim(),
    activity: String(record.activity || '').trim(),
    rcNumber: String(record.rcNumber || '').trim(),
    nifNumber: String(record.nifNumber || '').trim(),
    managerName: String(record.managerName || '').trim(),
    address: String(record.address || '').trim(),
    teamMembers: String(record.teamMembers || '').trim(),
    inspectorNote: String(record.inspectorNote || '').trim(),
    measureTaken: String(record.measureTaken || '').trim(),
    violationIds: Array.isArray(record.violationIds) ? record.violationIds : [],
    photoIds: Array.isArray(record.photoIds) ? record.photoIds : [],
    recidivismFlags: record.recidivismFlags || { isRecidivist: false, hasMultipleOffenses: false, hasHarm: false },
    createdAt: record.createdAt || new Date().toISOString()
  };
  tx.objectStore('inspections').put(item);
  await txDone(tx);
  return item;
}

export async function getAllInspections() {
  const db = await openDB();
  const tx = db.transaction('inspections', 'readonly');
  const rows = await reqPromise(tx.objectStore('inspections').getAll());
  return rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

export async function deleteInspection(id) {
  const db = await openDB();
  const tx = db.transaction('inspections', 'readwrite');
  tx.objectStore('inspections').delete(id);
  await txDone(tx);
}

/* ==================== Photos & Offline Vision Queue ==================== */

export async function savePhoto(photoObj) {
  const db = await openDB();
  const tx = db.transaction('photos', 'readwrite');
  const item = {
    id: photoObj.id || `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    dataUrl: photoObj.dataUrl,
    sizeKb: photoObj.sizeKb || 0,
    width: photoObj.width || 0,
    height: photoObj.height || 0,
    capturedAt: photoObj.capturedAt || new Date().toISOString(),
    createdAt: photoObj.createdAt || new Date().toISOString(),
    aiStatus: photoObj.aiStatus || 'offline_queued',
    aiResult: photoObj.aiResult || null
  };
  tx.objectStore('photos').put(item);
  await txDone(tx);
  return item;
}

export async function getAllPhotos() {
  const db = await openDB();
  const tx = db.transaction('photos', 'readonly');
  const rows = await reqPromise(tx.objectStore('photos').getAll());
  return rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

export async function getPhotoById(id) {
  const db = await openDB();
  const tx = db.transaction('photos', 'readonly');
  return reqPromise(tx.objectStore('photos').get(id));
}

export async function updatePhotoAIResult(id, aiStatus, aiResult) {
  const db = await openDB();
  const tx = db.transaction('photos', 'readwrite');
  const store = tx.objectStore('photos');
  const existing = await reqPromise(store.get(id));
  if (!existing) return null;
  existing.aiStatus = aiStatus;
  existing.aiResult = aiResult;
  store.put(existing);
  await txDone(tx);
  return existing;
}

export async function deletePhoto(id) {
  const db = await openDB();
  const tx = db.transaction('photos', 'readwrite');
  tx.objectStore('photos').delete(id);
  await txDone(tx);
}

/* ==================== Settings & SHA-256 PIN Lock ==================== */

export async function getSetting(key, fallback = null) {
  try {
    const db = await openDB();
    const tx = db.transaction('settings', 'readonly');
    const row = await reqPromise(tx.objectStore('settings').get(key));
    return row ? row.value : fallback;
  } catch {
    return fallback;
  }
}

export async function setSetting(key, value) {
  const db = await openDB();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({ key, value });
  await txDone(tx);
}

export async function hashPin(pin) {
  const clean = String(pin || '').trim();
  const salted = `el-aoun-dz-pin-sha256-v2:${clean}`;
  if (window.crypto && window.crypto.subtle) {
    const data = new TextEncoder().encode(salted);
    const hashBuf = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('المتصفح لا يدعم Web Crypto API (SHA-256) في هذا السياق.');
}

export async function isPinEnabled() {
  const stored = await getSetting('pinHash', null);
  return Boolean(stored);
}

export async function setPinCode(pin4Digits) {
  if (!/^\d{4}$/.test(String(pin4Digits))) {
    throw new Error('الرمز السري يجب أن يتكون من 4 أرقام فقط.');
  }
  const hashed = await hashPin(pin4Digits);
  await setSetting('pinHash', hashed);
  return true;
}

export async function clearPinCode() {
  await setSetting('pinHash', null);
}

export async function verifyPinCode(pin4Digits) {
  const stored = await getSetting('pinHash', null);
  if (!stored) return true;
  const candidate = await hashPin(pin4Digits);
  // Support legacy v1 hash migration if user set PIN in v1
  if (candidate === stored) return true;
  if (window.crypto && window.crypto.subtle) {
    const legacySalted = `el-aoun-dz-pin-v1:${String(pin4Digits || '').trim()}`;
    const legacyBuf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(legacySalted));
    const legacyHex = Array.from(new Uint8Array(legacyBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    if (legacyHex === stored) {
      await setSetting('pinHash', candidate); // upgrade to v2 hash transparently
      return true;
    }
  }
  return false;
}

/**
 * إعادة ضبط القفل عند نسيان الرمز مع مسح الأرشيف المحلي بالكامل حفاظاً على الخصوصية
 */
export async function resetPinAndWipeArchive() {
  const db = await openDB();
  const tx = db.transaction(['inspections', 'photos', 'settings'], 'readwrite');
  tx.objectStore('inspections').clear();
  tx.objectStore('photos').clear();
  tx.objectStore('settings').put({ key: 'pinHash', value: null });
  await txDone(tx);
  return true;
}

/* ==================== JSON Backup & Restore ==================== */

export async function exportBackupJSON({ includePhotos = false } = {}) {
  const inspections = await getAllInspections();
  const photos = includePhotos ? await getAllPhotos() : [];
  const defaultTeamMembers = await getSetting('defaultTeamMembers', '');
  return {
    app: 'el-aoun-dz',
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    includesPhotos: Boolean(includePhotos),
    defaultTeamMembers,
    inspections,
    photos
  };
}

export async function importBackupJSON(payload) {
  if (!payload || payload.app !== 'el-aoun-dz' || !Array.isArray(payload.inspections)) {
    throw new Error('ملف النسخة الاحتياطية غير صالح أو لا يخص تطبيق «العون الذكي».');
  }
  const db = await openDB();
  const tx = db.transaction(['inspections', 'photos', 'settings'], 'readwrite');
  const inspStore = tx.objectStore('inspections');
  const photoStore = tx.objectStore('photos');

  let importedInspections = 0;
  for (const row of payload.inspections) {
    if (row && row.id) {
      inspStore.put(row);
      importedInspections++;
    }
  }

  let importedPhotos = 0;
  if (Array.isArray(payload.photos)) {
    for (const p of payload.photos) {
      if (p && p.id && p.dataUrl) {
        photoStore.put(p);
        importedPhotos++;
      }
    }
  }

  if (typeof payload.defaultTeamMembers === 'string' && payload.defaultTeamMembers.trim()) {
    tx.objectStore('settings').put({ key: 'defaultTeamMembers', value: payload.defaultTeamMembers.trim() });
  }

  await txDone(tx);
  return { importedInspections, importedPhotos };
}
