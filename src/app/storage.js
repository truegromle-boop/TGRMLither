/* Local-first storage bridge: synchronous localStorage + asynchronous IndexedDB mirror and recovery. */
const TGRM_IDB_NAME = "tgrmlither-storage-v1";
const TGRM_IDB_STORE = "entries";
const TGRM_IDB_VERSION = 1;
const tgrmIdbPendingWrites = new Map();
let tgrmIdbState = "unknown";
let tgrmIdbDb = null;
let tgrmIdbFlushScheduled = false;
let tgrmIdbRestoredCount = 0;
let tgrmIdbLastError = "";
let tgrmStorageUiTimer = 0;

function tgrmIdbOpen() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("IndexedDB недоступна")); return; }
    let request;
    try { request = indexedDB.open(TGRM_IDB_NAME, TGRM_IDB_VERSION); } catch (error) { reject(error); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(TGRM_IDB_STORE)) db.createObjectStore(TGRM_IDB_STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
    request.onblocked = () => reject(new Error("IndexedDB blocked"));
  });
}

async function tgrmIdbReady() {
  if (tgrmIdbState === "ready" && tgrmIdbDb) return tgrmIdbDb;
  if (tgrmIdbState === "failed") return null;
  try {
    const db = await tgrmIdbOpen();
    db.onversionchange = () => { try { db.close(); } catch (error) {} tgrmIdbDb = null; tgrmIdbState = "unknown"; };
    tgrmIdbDb = db; tgrmIdbState = "ready";
    return db;
  } catch (error) {
    tgrmIdbState = "failed";
    tgrmIdbLastError = error?.message || "IndexedDB недоступна";
    return null;
  }
}

function tgrmIdbGetAll() {
  return new Promise(resolve => {
    tgrmIdbReady().then(db => {
      if (!db) { resolve([]); return; }
      try {
        const tx = db.transaction(TGRM_IDB_STORE, "readonly");
        const request = tx.objectStore(TGRM_IDB_STORE).getAll();
        request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
        request.onerror = () => { tgrmIdbLastError = request.error?.message || "IndexedDB read failed"; resolve([]); };
      } catch (error) { tgrmIdbLastError = error?.message || "IndexedDB read failed"; resolve([]); }
    });
  });
}

function tgrmIdbWriteBatch(entries) {
  return new Promise(resolve => {
    tgrmIdbReady().then(db => {
      if (!db || !entries.length) { resolve(false); return; }
      try {
        const tx = db.transaction(TGRM_IDB_STORE, "readwrite");
        const store = tx.objectStore(TGRM_IDB_STORE);
        const now = Date.now();
        for (const [key, raw] of entries) store.put({ key, raw, updatedAt: now, bytes: raw.length });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { tgrmIdbLastError = tx.error?.message || "IndexedDB write failed"; resolve(false); };
        tx.onabort = () => { tgrmIdbLastError = tx.error?.message || "IndexedDB write failed"; resolve(false); };
      } catch (error) { tgrmIdbLastError = error?.message || "IndexedDB write failed"; resolve(false); }
    });
  });
}

async function tgrmIdbFlushPendingWrites() {
  tgrmIdbFlushScheduled = false;
  if (!tgrmIdbPendingWrites.size) return;
  const batch = [...tgrmIdbPendingWrites.entries()];
  tgrmIdbPendingWrites.clear();
  const ok = await tgrmIdbWriteBatch(batch);
  if (!ok) tgrmIdbLastError = tgrmIdbLastError || "IndexedDB write skipped";
  if (tgrmIdbPendingWrites.size && !tgrmIdbFlushScheduled) {
    tgrmIdbFlushScheduled = true;
    Promise.resolve().then(tgrmIdbFlushPendingWrites);
  }
  tgrmScheduleStorageUI();
}

function tgrmQueueIdbWrite(key, raw) {
  if (typeof key !== "string" || typeof raw !== "string") return;
  tgrmIdbPendingWrites.set(key, raw);
  if (!tgrmIdbFlushScheduled) {
    tgrmIdbFlushScheduled = true;
    Promise.resolve().then(tgrmIdbFlushPendingWrites);
  }
}

function tgrmValidJsonRaw(raw) {
  if (typeof raw !== "string" || !raw) return false;
  try { JSON.parse(raw); return true; } catch (error) { return false; }
}

// Runs before the app reads settings. Restores only missing/corrupted localStorage keys, so a valid
// localStorage value from another open tab is never silently reverted by an older mirror entry.
async function tgrmHydrateStorageFromIndexedDB() {
  const entries = await tgrmIdbGetAll();
  let restored = 0, skipped = 0;
  for (const entry of entries) {
    if (!entry || typeof entry.key !== "string" || typeof entry.raw !== "string") { skipped++; continue; }
    if (entry.key.startsWith("tgrmlither-backup-v1:") || entry.key === "tgrmlither-last-seen-version") { skipped++; continue; }
    if (!tgrmValidJsonRaw(entry.raw)) { skipped++; continue; }
    let current = null;
    try { current = localStorage.getItem(entry.key); } catch (error) { current = null; }
    let needsRestore = current === null;
    if (!needsRestore) { try { JSON.parse(current); } catch (error) { needsRestore = true; } }
    if (!needsRestore) { skipped++; continue; }
    if (current !== null) {
      // Corrupted primary record with a local last-known-good backup: let loadStore() restore it and show its notice.
      let hasBackup = false;
      try { hasBackup = localStorage.getItem("tgrmlither-backup-v1:" + entry.key) !== null; } catch (error) {}
      if (hasBackup) { skipped++; continue; }
    }
    try {
      localStorage.setItem(entry.key, entry.raw);
      if (localStorage.getItem(entry.key) === entry.raw) restored++;
    } catch (error) { tgrmIdbLastError = error?.message || "localStorage quota"; }
  }
  tgrmIdbRestoredCount = restored;
  return { entries: entries.length, restored, skipped };
}

// First boot after upgrade: copy existing localStorage-only user data into the IndexedDB mirror
// without overwriting entries that are already there (those may be newer than localStorage).
async function tgrmSeedIndexedDBFromLocalStorage(keys) {
  const db = await tgrmIdbReady();
  if (!db) return 0;
  const existing = await tgrmIdbGetAll();
  const known = new Set(existing.map(entry => entry?.key).filter(Boolean));
  const batch = [];
  for (const key of keys) {
    if (typeof key !== "string" || known.has(key)) continue;
    let raw = null;
    try { raw = localStorage.getItem(key); } catch (error) { raw = null; }
    if (tgrmValidJsonRaw(raw)) batch.push([key, raw]);
  }
  if (!batch.length) return 0;
  const ok = await tgrmIdbWriteBatch(batch);
  if (ok) tgrmScheduleStorageUI();
  return ok ? batch.length : 0;
}

function tgrmFormatStorageBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return Math.round(bytes) + " Б";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " КБ";
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " МБ";
  return (bytes / 1024 / 1024 / 1024).toFixed(2) + " ГБ";
}

async function tgrmStorageSnapshot() {
  const db = await tgrmIdbReady();
  let entries = 0;
  if (db) entries = (await tgrmIdbGetAll()).length;
  let persisted = null, estimate = null;
  try { if (navigator.storage?.persisted) persisted = await navigator.storage.persisted(); } catch (error) {}
  try { if (navigator.storage?.estimate) estimate = await navigator.storage.estimate(); } catch (error) {}
  let localStorageBytes = 0;
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index), value = key ? localStorage.getItem(key) : "";
      if (key && value) localStorageBytes += (key.length + value.length) * 2;
    }
  } catch (error) {}
  return {
    idbAvailable: tgrmIdbState === "ready",
    entries,
    persisted,
    usage: Number(estimate?.usage) || 0,
    quota: Number(estimate?.quota) || 0,
    localStorageBytes,
    restoredOnBoot: tgrmIdbRestoredCount,
    lastError: tgrmIdbLastError
  };
}

function tgrmScheduleStorageUI() {
  if (tgrmStorageUiTimer) return;
  tgrmStorageUiTimer = setTimeout(() => { tgrmStorageUiTimer = 0; tgrmUpdateStorageUI(); }, 180);
}

async function tgrmUpdateStorageUI() {
  const node = $("storageStatus");
  if (!node) return;
  const snapshot = await tgrmStorageSnapshot();
  if (!node.isConnected) return;
  const parts = [
    snapshot.idbAvailable ? `IndexedDB: ${snapshot.entries} записей` : "IndexedDB недоступна · localStorage",
    snapshot.persisted === true ? "постоянное хранилище" : snapshot.persisted === false ? "временное хранилище" : "статус хранилища неизвестен"
  ];
  if (snapshot.quota > 0) parts.push(`занято ${tgrmFormatStorageBytes(snapshot.usage)} из ${tgrmFormatStorageBytes(snapshot.quota)}`);
  node.textContent = parts.join(" · ");
  node.title = snapshot.lastError ? "IndexedDB: " + snapshot.lastError : "Копия пользовательских данных хранится в IndexedDB; постоянное хранилище запрашивается кнопкой «Постоянное хранилище».";
  const persistButton = $("persistStorage");
  if (persistButton) persistButton.title = snapshot.persisted === true ? "Браузер уже хранит данные постоянно" : "Попросить браузер не очищать данные при нехватке места";
}

async function tgrmRequestPersistentStorage() {
  if (!navigator.storage?.persist) { say("Браузер не поддерживает постоянное хранилище"); return false; }
  let granted = false;
  try { granted = await navigator.storage.persist(); } catch (error) { granted = false; }
  await tgrmUpdateStorageUI();
  say(granted ? "Постоянное хранилище включено" : "Браузер не предоставил постоянное хранилище — данные остаются локальными");
  return granted;
}

async function tgrmRestoreFromIndexedDB() {
  const entries = await tgrmIdbGetAll();
  const usable = entries.filter(entry => entry && typeof entry.key === "string" && typeof entry.raw === "string" &&
    !entry.key.startsWith("tgrmlither-backup-v1:") && entry.key !== "tgrmlither-last-seen-version" && tgrmValidJsonRaw(entry.raw));
  if (!usable.length) { say("В IndexedDB пока нет сохранённых данных"); return false; }
  if (typeof confirm === "function" && !confirm("Восстановить " + usable.length + " разделов из IndexedDB? Текущие настройки в localStorage будут заменены.")) return false;
  let restored = 0, failed = 0;
  for (const entry of usable) {
    try {
      localStorage.setItem(entry.key, entry.raw);
      if (localStorage.getItem(entry.key) === entry.raw) restored++; else failed++;
    } catch (error) { failed++; }
  }
  if (!restored) { say("Не удалось восстановить данные из IndexedDB: проверьте свободное место"); return false; }
  say(failed ? `Восстановлено разделов: ${restored} · ошибок: ${failed}` : "Данные восстановлены из IndexedDB · перезагрузка…");
  if (!failed) setTimeout(() => location.reload(), 700);
  tgrmScheduleStorageUI();
  return true;
}

function bindStorageControls() {
  const persist = $("persistStorage"), restore = $("restoreIndexedDB");
  if (persist) persist.onclick = () => tgrmRequestPersistentStorage();
  if (restore) restore.onclick = () => tgrmRestoreFromIndexedDB();
  tgrmUpdateStorageUI();
}
