(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const Config = NS.Config;
  const Errors = NS.Errors;
  const { todayStr } = NS.Utils;

  const STORAGE_KEY = Config.STORAGE_KEY;
  const AUTOBACKUP_PREFIX = Config.AUTOBACKUP_PREFIX;
  const THEME_KEY = Config.THEME_KEY;
  const MAX_LOCAL_SNAPSHOTS = Config.MAX_LOCAL_SNAPSHOTS || 7;

  const saveListeners = new Set();

  function onSave(fn) {
    if (typeof fn === 'function') saveListeners.add(fn);
    return () => saveListeners.delete(fn);
  }

  function readLocalJson(key) {
    try {
      const raw = global.localStorage.getItem(key);
      return { ok: true, value: raw ? JSON.parse(raw) : null };
    } catch (err) {
      Errors.record(err, `localStorage.read(${key})`);
      return { ok: false, error: err, value: null };
    }
  }

  function writeLocalJson(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      Errors.record(err, `localStorage.write(${key})`);
      return false;
    }
  }

  function loadLocalState(migrateFn, defaultFn) {
    const res = readLocalJson(STORAGE_KEY);
    if (res.ok && res.value) {
      return { state: migrateFn(res.value), storageOk: true };
    }
    const def = migrateFn(defaultFn());
    const saved = writeLocalJson(STORAGE_KEY, def);
    return { state: def, storageOk: res.ok && saved };
  }

  function saveLocalState(stateObj) {
    const ok = writeLocalJson(STORAGE_KEY, stateObj);
    createDailySnapshot(stateObj);
    if (NS.IDB && typeof NS.IDB.putState === 'function') {
      NS.IDB.putState(stateObj).catch(err => Errors.record(err, 'idb.mirrorState'));
    }
    saveListeners.forEach(fn => {
      try { fn(stateObj); } catch (err) { Errors.record(err, 'storage.onSave'); }
    });
    return ok;
  }

  function createDailySnapshot(stateObj) {
    const key = AUTOBACKUP_PREFIX + todayStr();
    const ok = writeLocalJson(key, stateObj);
    if (NS.IDB && typeof NS.IDB.putSnapshot === 'function') {
      NS.IDB.putSnapshot(stateObj, todayStr()).catch(err => Errors.record(err, 'idb.mirrorSnapshot'));
    }
    if (!ok) return false;
    try {
      const keys = [];
      for (let i = 0; i < global.localStorage.length; i++) {
        const k = global.localStorage.key(i);
        if (k && k.startsWith(AUTOBACKUP_PREFIX)) keys.push(k);
      }
      keys.sort().reverse();
      keys.slice(MAX_LOCAL_SNAPSHOTS).forEach(old => global.localStorage.removeItem(old));
      return true;
    } catch (err) {
      Errors.record(err, 'localStorage.pruneSnapshots');
      return false;
    }
  }

  function listLocalSnapshots() {
    const items = [];
    try {
      for (let i = 0; i < global.localStorage.length; i++) {
        const k = global.localStorage.key(i);
        if (k && k.startsWith(AUTOBACKUP_PREFIX)) items.push(k);
      }
      items.sort().reverse();
    } catch (err) {
      Errors.record(err, 'localStorage.listSnapshots');
    }
    return items;
  }

  function readLocalSnapshot(key) {
    return readLocalJson(key);
  }

  function getSavedTheme(fallback) {
    try {
      const local = global.localStorage.getItem(THEME_KEY);
      if (local === 'dark' || local === 'light') return local;
    } catch (err) {
      Errors.record(err, 'theme.read');
    }
    return fallback === 'dark' ? 'dark' : 'light';
  }

  function setSavedTheme(mode) {
    try {
      global.localStorage.setItem(THEME_KEY, mode === 'dark' ? 'dark' : 'light');
      return true;
    } catch (err) {
      Errors.record(err, 'theme.write');
      return false;
    }
  }

  // --- Local Desktop Server API Adapter (future Phase 2 will add SupabaseAdapter with same contract) ---
  async function fetchJson(url, options = {}) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  const LocalApi = {
    async loadState() {
      return fetchJson('/api/state', { cache: 'no-store' });
    },
    async saveState(stateObj) {
      return fetchJson('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: stateObj })
      });
    },
    async listBackups() {
      return fetchJson('/api/backups');
    },
    async createBackup() {
      return fetchJson('/api/backups/create', { method: 'POST' });
    },
    async restoreBackup(name) {
      return fetchJson('/api/backups/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
    },
    async parseXlsx(base64Data) {
      return fetchJson('/api/parse-xlsx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: base64Data })
      });
    },
    async openBackupsFolder() {
      return fetchJson('/api/open-backups', { method: 'POST' });
    }
  };

  NS.Storage = {
    STORAGE_KEY,
    AUTOBACKUP_PREFIX,
    THEME_KEY,
    onSave,
    readLocalJson,
    writeLocalJson,
    loadLocalState,
    saveLocalState,
    createDailySnapshot,
    listLocalSnapshots,
    readLocalSnapshot,
    getSavedTheme,
    setSavedTheme,
    LocalApi
  };
})(window);
