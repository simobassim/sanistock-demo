(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const Errors = NS.Errors;
  const { genUuid } = NS.Utils;
  const IDB = NS.IDB;
  const Supabase = NS.Supabase;

  const MAX_AUTO_ATTEMPTS = 5;
  const MAX_SYNCED_HISTORY = 25;

  const TYPE_LABELS = {
    finalize_sale: 'فاتورة بيع (BL)',
    finalize_purchase: 'فاتورة شراء',
    create_avoir: 'سند إرجاع (Avoir)',
    adjust_stock: 'جرد مخزن',
    degroup_stock: 'تفكيك (Dégroupage)',
    record_loss: 'تالف / استعمال داخلي'
  };

  let syncInFlight = false;
  let lastSyncAt = '';
  let lastSyncState = 'idle'; // 'idle' | 'local-only' | 'offline' | 'auth-required' | 'syncing' | 'synced' | 'conflict' | 'error'
  let memoryFallbackOps = [];
  const listeners = new Set();

  function onChange(fn) {
    if (typeof fn === 'function') listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function emit() {
    getSummary().then((summary) => {
      listeners.forEach((fn) => {
        try { fn(summary); } catch (err) { Errors.record(err, 'sync.onChange'); }
      });
    });
  }

  function useIdb() {
    return Boolean(IDB && IDB.isSupported && IDB.isSupported());
  }

  async function saveOp(op) {
    if (useIdb()) {
      const res = await IDB.putPendingOp(op);
      if (res.ok) return op;
    }
    const idx = memoryFallbackOps.findIndex((x) => x.id === op.id);
    if (idx >= 0) memoryFallbackOps[idx] = op;
    else memoryFallbackOps.push(op);
    return op;
  }

  async function findOp(id) {
    if (useIdb()) {
      return IDB.getPendingOp(id);
    }
    return memoryFallbackOps.find((x) => x.id === id) || null;
  }

  async function listOps(statusFilter) {
    if (useIdb()) {
      return IDB.listPendingOps(statusFilter);
    }
    let items = memoryFallbackOps.slice();
    if (statusFilter) items = items.filter((o) => o.status === statusFilter);
    items.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    return items;
  }

  async function removeOp(id) {
    if (useIdb()) {
      await IDB.deletePendingOp(id);
      return;
    }
    memoryFallbackOps = memoryFallbackOps.filter((x) => x.id !== id);
  }

  async function pruneSyncedHistory() {
    const synced = await listOps('synced');
    if (synced.length <= MAX_SYNCED_HISTORY) return;
    const toRemove = synced.slice(0, synced.length - MAX_SYNCED_HISTORY);
    for (const op of toRemove) {
      await removeOp(op.id);
    }
  }

  function classifyError(res) {
    const status = Number(res && res.status || 0);
    const msg = String((res && (res.error || (res.data && res.data.message))) || '');
    const code = String((res && res.data && res.data.code) || '');

    // Duplicate key / idempotent replay on client_op_id
    if (code === '23505' || /client_op_id/i.test(msg)) {
      return 'idempotent_replay';
    }
    // Business/validation/stock/state conflicts must not blindly retry forever
    if (
      status === 400 ||
      status === 404 ||
      status === 409 ||
      status === 422 ||
      /منع البيع بالسالب|غير موجود|أكبر من المتبقي|المتوفر|غير صالح|سبب/.test(msg)
    ) {
      return 'conflict';
    }
    // Auth / network / 5xx are retryable transient errors
    return 'failed';
  }

  async function dispatchToServer(op) {
    const p = op.payload || {};
    switch (op.type) {
      case 'finalize_sale':
        return Supabase.finalizeSaleRpc({ ...p, p_client_op_id: op.id });
      case 'finalize_purchase':
        return Supabase.finalizePurchaseRpc(p);
      case 'create_avoir':
        return Supabase.createAvoirRpc(p);
      case 'adjust_stock':
        return Supabase.adjustStockRpc(p);
      case 'degroup_stock':
        return Supabase.degroupStockRpc(p);
      case 'record_loss':
        return Supabase.recordLossRpc(p);
      default:
        return { ok: false, status: 400, error: `نوع عملية غير مدعوم للمزامنة: ${op.type}` };
    }
  }

  /**
   * Queue an operation idempotently by client_op_id (UUID v4).
   * Prevents duplicate sales or double stock mutations on retries.
   */
  async function enqueueOp(type, payload, meta = {}) {
    if (!TYPE_LABELS[type]) {
      return { ok: false, error: `نوع العملية غير صالح: ${type}` };
    }
    const id = String(meta.clientOpId || (payload && payload.p_client_op_id) || genUuid()).trim();
    const existing = await findOp(id);
    if (existing) {
      return { ok: true, duplicate: true, op: existing };
    }
    const now = new Date().toISOString();
    const op = {
      id,
      type,
      label: meta.label || TYPE_LABELS[type],
      payload: payload || {},
      businessId: meta.businessId || '',
      storeId: meta.storeId || '',
      status: 'pending',
      attempts: 0,
      lastError: '',
      createdAt: now,
      updatedAt: now
    };
    await saveOp(op);
    emit();
    return { ok: true, duplicate: false, op };
  }

  async function flushQueue(options = {}) {
    if (syncInFlight) return { ok: false, reason: 'in-flight' };
    const configured = Supabase && Supabase.isConfigured && Supabase.isConfigured();
    if (!configured) {
      lastSyncState = 'local-only';
      emit();
      return { ok: false, reason: 'local-only', synced: 0, conflicts: 0, failed: 0 };
    }
    if (global.navigator && global.navigator.onLine === false) {
      lastSyncState = 'offline';
      emit();
      return { ok: false, reason: 'offline', synced: 0, conflicts: 0, failed: 0 };
    }
    const session = Supabase.getSession ? Supabase.getSession() : null;
    if (!session || !session.access_token) {
      lastSyncState = 'auth-required';
      emit();
      return { ok: false, reason: 'auth-required', synced: 0, conflicts: 0, failed: 0 };
    }

    syncInFlight = true;
    lastSyncState = 'syncing';
    emit();

    let synced = 0;
    let conflicts = 0;
    let failed = 0;

    try {
      const all = await listOps();
      const eligible = all.filter((op) => {
        if (op.status === 'pending') return true;
        if (op.status === 'failed' && (options.forceRetry || Number(op.attempts || 0) < MAX_AUTO_ATTEMPTS)) return true;
        return false;
      });

      for (const op of eligible) {
        op.status = 'syncing';
        op.updatedAt = new Date().toISOString();
        await saveOp(op);

        const res = await dispatchToServer(op);
        if (res && res.ok) {
          op.status = 'synced';
          op.lastError = '';
          op.idempotentReplay = Boolean(res.data && res.data.idempotent_replay);
          op.serverResponse = res.data || null;
          op.updatedAt = new Date().toISOString();
          await saveOp(op);
          synced++;
        } else {
          const kind = classifyError(res);
          if (kind === 'idempotent_replay') {
            op.status = 'synced';
            op.idempotentReplay = true;
            op.lastError = '';
            op.updatedAt = new Date().toISOString();
            await saveOp(op);
            synced++;
          } else if (kind === 'conflict') {
            op.status = 'conflict';
            op.attempts = Number(op.attempts || 0) + 1;
            op.lastError = (res && res.error) || 'تعارض مع بيانات الخادم';
            op.updatedAt = new Date().toISOString();
            await saveOp(op);
            conflicts++;
          } else {
            op.status = 'failed';
            op.attempts = Number(op.attempts || 0) + 1;
            op.lastError = (res && res.error) || 'تعذر الاتصال بالخادم';
            op.updatedAt = new Date().toISOString();
            await saveOp(op);
            failed++;
          }
        }
      }

      await pruneSyncedHistory();
      lastSyncAt = new Date().toISOString();
      lastSyncState = conflicts > 0 ? 'conflict' : (failed > 0 ? 'error' : 'synced');
      return { ok: conflicts === 0 && failed === 0, synced, conflicts, failed };
    } catch (err) {
      Errors.record(err, 'sync.flushQueue');
      lastSyncState = 'error';
      return { ok: false, error: err.message, synced, conflicts, failed };
    } finally {
      syncInFlight = false;
      emit();
    }
  }

  async function retryOp(id) {
    const op = await findOp(id);
    if (!op) return { ok: false, error: 'العملية غير موجودة.' };
    op.status = 'pending';
    op.attempts = 0;
    op.lastError = '';
    op.updatedAt = new Date().toISOString();
    await saveOp(op);
    emit();
    return flushQueue({ forceRetry: true });
  }

  async function discardOp(id) {
    await removeOp(id);
    emit();
    return { ok: true };
  }

  async function getSummary() {
    const ops = await listOps();
    const pending = ops.filter((o) => o.status === 'pending' || o.status === 'syncing').length;
    const failed = ops.filter((o) => o.status === 'failed').length;
    const conflicts = ops.filter((o) => o.status === 'conflict').length;
    const synced = ops.filter((o) => o.status === 'synced').length;
    const configured = Boolean(Supabase && Supabase.isConfigured && Supabase.isConfigured());
    const online = !global.navigator || global.navigator.onLine !== false;
    const state = !configured
      ? (pending + conflicts + failed > 0 ? (conflicts > 0 ? 'conflict' : 'pending-local') : 'local-only')
      : (!online ? 'offline' : (syncInFlight ? 'syncing' : (conflicts > 0 ? 'conflict' : (failed > 0 ? 'error' : (pending > 0 ? 'pending' : lastSyncState === 'auth-required' ? 'auth-required' : 'synced')))));
    return {
      state,
      configured,
      online,
      syncInFlight,
      pending,
      failed,
      conflicts,
      synced,
      totalOpen: pending + failed + conflicts,
      lastSyncAt,
      ops
    };
  }

  function init() {
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('online', () => {
        if (Supabase && Supabase.isConfigured && Supabase.isConfigured()) {
          flushQueue();
        } else {
          emit();
        }
      });
      global.addEventListener('offline', () => emit());
    }
    emit();
  }

  NS.Sync = {
    TYPE_LABELS,
    onChange,
    enqueueOp,
    flushQueue,
    retryOp,
    discardOp,
    listOps,
    getSummary,
    classifyError,
    init
  };
})(window);
