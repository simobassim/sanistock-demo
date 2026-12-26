(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const Errors = NS.Errors;
  const { todayStr } = NS.Utils;

  const DB_NAME = 'sanistock_demo_idb_v1';
  const DB_VERSION = 1;
  const STATE_KEY = 'app_state';
  const MAX_IDB_SNAPSHOTS = 14;

  let dbPromise = null;

  function isSupported() {
    try {
      return typeof global.indexedDB !== 'undefined' && global.indexedDB !== null;
    } catch (e) {
      return false;
    }
  }

  function open() {
    if (!isSupported()) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = global.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (ev) => {
          const db = ev.target.result;
          if (!db.objectStoreNames.contains('kv')) {
            db.createObjectStore('kv', { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains('snapshots')) {
            db.createObjectStore('snapshots', { keyPath: 'date' });
          }
          // Schema prepared for Phase 5 offline synchronization queue
          if (!db.objectStoreNames.contains('pending_ops')) {
            const ops = db.createObjectStore('pending_ops', { keyPath: 'id' });
            ops.createIndex('by_status', 'status', { unique: false });
            ops.createIndex('by_created', 'createdAt', { unique: false });
          }
        };
        req.onsuccess = (ev) => resolve(ev.target.result);
        req.onerror = () => {
          Errors.record(req.error || new Error('IDB open failed'), 'idb.open');
          dbPromise = null;
          resolve(null);
        };
        req.onblocked = () => {
          Errors.record(new Error('IDB open blocked'), 'idb.blocked');
          resolve(null);
        };
      } catch (err) {
        Errors.record(err, 'idb.openException');
        dbPromise = null;
        resolve(null);
      }
    });
    return dbPromise;
  }

  function txPromise(storeName, mode, runner) {
    return open().then((db) => {
      if (!db) return { ok: false, unsupported: true };
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(storeName, mode);
          const store = tx.objectStore(storeName);
          const req = runner(store);
          tx.oncomplete = () => resolve({ ok: true, value: req ? req.result : undefined });
          tx.onerror = () => {
            Errors.record(tx.error || new Error('IDB tx error'), `idb.${storeName}`);
            resolve({ ok: false, error: tx.error });
          };
          tx.onabort = () => {
            Errors.record(tx.error || new Error('IDB tx aborted'), `idb.${storeName}`);
            resolve({ ok: false, error: tx.error });
          };
        } catch (err) {
          Errors.record(err, `idb.${storeName}`);
          resolve({ ok: false, error: err });
        }
      });
    });
  }

  async function getState() {
    const res = await txPromise('kv', 'readonly', (s) => s.get(STATE_KEY));
    if (!res.ok || !res.value) return null;
    return res.value.value || null;
  }

  async function putState(stateObj) {
    return txPromise('kv', 'readwrite', (s) => s.put({
      key: STATE_KEY,
      value: stateObj,
      updatedAt: new Date().toISOString()
    }));
  }

  async function pruneSnapshots() {
    const all = await txPromise('snapshots', 'readonly', (s) => s.getAllKeys());
    if (!all.ok || !Array.isArray(all.value)) return;
    const sorted = all.value.map(String).sort().reverse();
    const oldKeys = sorted.slice(MAX_IDB_SNAPSHOTS);
    if (oldKeys.length === 0) return;
    await txPromise('snapshots', 'readwrite', (s) => {
      oldKeys.forEach((k) => s.delete(k));
      return null;
    });
  }

  async function putSnapshot(stateObj, dateStr) {
    const dt = dateStr || todayStr();
    const res = await txPromise('snapshots', 'readwrite', (s) => s.put({
      date: dt,
      value: stateObj,
      savedAt: new Date().toISOString()
    }));
    if (res.ok) await pruneSnapshots();
    return res;
  }

  async function listSnapshots() {
    const res = await txPromise('snapshots', 'readonly', (s) => s.getAllKeys());
    if (!res.ok || !Array.isArray(res.value)) return [];
    return res.value.map(String).sort().reverse();
  }

  async function getSnapshot(dateStr) {
    const res = await txPromise('snapshots', 'readonly', (s) => s.get(dateStr));
    if (!res.ok || !res.value) return null;
    return res.value.value || null;
  }

  // --- Phase 5: pending_ops queue CRUD ---
  async function putPendingOp(op) {
    return txPromise('pending_ops', 'readwrite', (s) => s.put(op));
  }

  async function getPendingOp(id) {
    const res = await txPromise('pending_ops', 'readonly', (s) => s.get(id));
    return res.ok && res.value ? res.value : null;
  }

  async function listPendingOps(statusFilter) {
    const res = await txPromise('pending_ops', 'readonly', (s) => s.getAll());
    if (!res.ok || !Array.isArray(res.value)) return [];
    let items = res.value;
    if (statusFilter) items = items.filter((op) => op.status === statusFilter);
    items.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    return items;
  }

  async function deletePendingOp(id) {
    return txPromise('pending_ops', 'readwrite', (s) => s.delete(id));
  }

  async function getStats() {
    if (!isSupported()) return { supported: false, snapshotsCount: 0, pendingOpsCount: 0, hasState: false };
    const db = await open();
    if (!db) return { supported: false, snapshotsCount: 0, pendingOpsCount: 0, hasState: false };
    const [snaps, ops, st] = await Promise.all([
      listSnapshots(),
      listPendingOps(),
      txPromise('kv', 'readonly', (s) => s.count())
    ]);
    return {
      supported: true,
      dbName: DB_NAME,
      dbVersion: DB_VERSION,
      snapshotsCount: snaps.length,
      pendingOpsCount: ops.filter((o) => o.status !== 'synced').length,
      conflictOpsCount: ops.filter((o) => o.status === 'conflict').length,
      hasState: st.ok && Number(st.value || 0) > 0
    };
  }

  NS.IDB = {
    DB_NAME,
    DB_VERSION,
    isSupported,
    open,
    getState,
    putState,
    putSnapshot,
    listSnapshots,
    getSnapshot,
    putPendingOp,
    getPendingOp,
    listPendingOps,
    deletePendingOp,
    getStats
  };
})(window);
