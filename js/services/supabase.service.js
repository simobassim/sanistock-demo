(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const Errors = NS.Errors;

  const CFG_KEY = 'sanistock_demo_supabase_cfg';
  const SESSION_KEY = 'sanistock_demo_supabase_session';

  /**
   * Detect and strictly block Supabase service_role / secret keys in frontend code.
   */
  function isForbiddenSecretKey(key) {
    const k = String(key || '').trim();
    if (!k) return false;
    if (/^sb_secret_/i.test(k)) return true;
    const parts = k.split('.');
    if (parts.length === 3) {
      try {
        const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const json = JSON.parse(atob(b64));
        if (json && String(json.role || '').toLowerCase() === 'service_role') return true;
      } catch (e) {
        // Non-JWT or malformed base64 — handled by normal key validation
      }
    }
    return false;
  }

  function validateConfig(url, anonKey) {
    const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
    const cleanKey = String(anonKey || '').trim();
    if (!cleanUrl && !cleanKey) return { ok: true, url: '', anonKey: '', empty: true };
    if (!/^https:\/\/[a-z0-9.-]+/i.test(cleanUrl) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(cleanUrl)) {
      return { ok: false, error: 'رابط Supabase غير صالح (خاصو يبدأ بـ https://).' };
    }
    if (!cleanKey) return { ok: false, error: 'مفتاح anon العام مطلوب.' };
    if (isForbiddenSecretKey(cleanKey)) {
      return { ok: false, error: '⛔ خطر أمني: ممنوع إدخال مفتاح service_role في الواجهة الأمامية! استعمل فقط مفتاح anon العام.' };
    }
    return { ok: true, url: cleanUrl, anonKey: cleanKey, empty: false };
  }

  function getConfig() {
    try {
      const raw = global.localStorage.getItem(CFG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.url && parsed.anonKey && !isForbiddenSecretKey(parsed.anonKey)) {
          return { url: String(parsed.url).replace(/\/+$/, ''), anonKey: String(parsed.anonKey) };
        }
      }
    } catch (err) {
      Errors.record(err, 'supabase.getConfig');
    }
    const def = (NS.Config && NS.Config.BACKEND && NS.Config.BACKEND.supabase) || {};
    if (def.url && def.anonKey && !isForbiddenSecretKey(def.anonKey)) {
      return { url: String(def.url).replace(/\/+$/, ''), anonKey: String(def.anonKey) };
    }
    return { url: '', anonKey: '' };
  }

  function saveConfig(url, anonKey) {
    const check = validateConfig(url, anonKey);
    if (!check.ok) return check;
    try {
      if (check.empty) {
        global.localStorage.removeItem(CFG_KEY);
        global.localStorage.removeItem(SESSION_KEY);
      } else {
        global.localStorage.setItem(CFG_KEY, JSON.stringify({ url: check.url, anonKey: check.anonKey }));
      }
      return { ok: true, cleared: !!check.empty };
    } catch (err) {
      Errors.record(err, 'supabase.saveConfig');
      return { ok: false, error: 'تعذر حفظ إعدادات Supabase محلياً.' };
    }
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.url && cfg.anonKey);
  }

  function getSession() {
    try {
      const raw = global.localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      Errors.record(err, 'supabase.getSession');
      return null;
    }
  }

  function setSession(session) {
    try {
      if (!session) global.localStorage.removeItem(SESSION_KEY);
      else global.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (err) {
      Errors.record(err, 'supabase.setSession');
    }
  }

  async function request(path, options = {}) {
    const cfg = getConfig();
    if (!cfg.url || !cfg.anonKey) {
      return { ok: false, status: 0, error: 'Supabase غير مربوط بعد (الوضع المحلي نشط).' };
    }
    const session = getSession();
    const headers = {
      apikey: cfg.anonKey,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };
    if (!headers.Authorization && session && session.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
    } else if (!headers.Authorization) {
      headers.Authorization = `Bearer ${cfg.anonKey}`;
    }
    try {
      const res = await fetch(`${cfg.url}${path}`, { ...options, headers });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
      if (!res.ok) {
        const msg = (data && (data.msg || data.message || data.error_description || data.error)) || `HTTP ${res.status}`;
        return { ok: false, status: res.status, error: String(msg), data };
      }
      return { ok: true, status: res.status, data };
    } catch (err) {
      Errors.record(err, `supabase.request(${path})`);
      return { ok: false, status: 0, error: 'تعذر الاتصال بخادم Supabase (تأكد من الإنترنت).' };
    }
  }

  async function signUp(email, password) {
    const res = await request('/auth/v1/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    if (res.ok && res.data && res.data.access_token) setSession(res.data);
    return res;
  }

  async function signIn(email, password) {
    const res = await request('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    if (res.ok && res.data && res.data.access_token) setSession(res.data);
    return res;
  }

  async function signOut() {
    const session = getSession();
    if (session && session.access_token) {
      await request('/auth/v1/logout', { method: 'POST' });
    }
    setSession(null);
    return { ok: true };
  }

  // Multi-tenant RPC / REST endpoints (aligned with migrations 0001–0003)
  async function createBusinessWithDefaultStore(payload) {
    return request('/rest/v1/rpc/create_business_with_default_store', {
      method: 'POST',
      body: JSON.stringify({
        p_name: payload.name,
        p_city: payload.city || 'CASABLANCA',
        p_phone: payload.phone || '',
        p_ice: payload.ice || '',
        p_store_name: payload.storeName || 'المحل الرئيسي'
      })
    });
  }

  async function fetchMyMemberships() {
    return request('/rest/v1/business_memberships?select=*,businesses(*),stores:default_store_id(*)&is_active=eq.true', {
      method: 'GET'
    });
  }

  async function fetchStores(businessId) {
    return request(`/rest/v1/stores?business_id=eq.${encodeURIComponent(businessId)}&is_active=eq.true&order=created_at.asc`, {
      method: 'GET'
    });
  }

  async function createStore(businessId, payload) {
    return request('/rest/v1/stores', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        business_id: businessId,
        code: String(payload.code || '').trim().toUpperCase(),
        name: String(payload.name || '').trim(),
        city: String(payload.city || '').trim(),
        address: String(payload.address || '').trim(),
        phone: String(payload.phone || '').trim()
      })
    });
  }

  // --- Phase 3: Transactional Business Operations RPCs (migration 0004) ---
  async function rpc(fnName, params) {
    return request(`/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      body: JSON.stringify(params || {})
    });
  }

  NS.Supabase = {
    isForbiddenSecretKey,
    validateConfig,
    getConfig,
    saveConfig,
    isConfigured,
    getSession,
    setSession,
    signUp,
    signIn,
    signOut,
    createBusinessWithDefaultStore,
    fetchMyMemberships,
    fetchStores,
    createStore,
    finalizeSaleRpc: (params) => rpc('rpc_finalize_sale', params),
    finalizePurchaseRpc: (params) => rpc('rpc_finalize_purchase', params),
    createAvoirRpc: (params) => rpc('rpc_create_avoir', params),
    adjustStockRpc: (params) => rpc('rpc_adjust_stock', params),
    degroupStockRpc: (params) => rpc('rpc_degroup_stock', params),
    recordLossRpc: (params) => rpc('rpc_record_loss', params),
    getFinancialSummaryRpc: (params) => rpc('rpc_store_financial_summary', params),
    getBusinessUsageRpc: (params) => rpc('rpc_get_business_usage', params),
    checkBusinessLimitRpc: (params) => rpc('rpc_check_business_limit', params),
    adminListBusinessesRpc: () => rpc('rpc_admin_list_businesses', {}),
    adminSetSubscriptionRpc: (params) => rpc('rpc_admin_set_subscription', params)
  };
})(window);
