(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const { genId } = NS.Utils;

  const ROLE_LABELS = {
    owner: 'مالك (Owner)',
    admin: 'مدير (Admin)',
    manager: 'مسؤول (Manager)',
    cashier: 'بائع (Cashier)',
    storekeeper: 'مسؤول مخزن (Storekeeper)'
  };

  const ADMIN_ROLES = ['owner', 'admin', 'manager'];

  function roleIsAdminLike(role) {
    return ADMIN_ROLES.includes(String(role || '').toLowerCase());
  }

  function ensureTenantDefaults(stateObj) {
    const s = stateObj.settings || {};
    if (!stateObj.tenant || typeof stateObj.tenant !== 'object') {
      const bizId = 'biz_default';
      const storeId = 'store_main';
      stateObj.tenant = {
        activeBusinessId: bizId,
        activeStoreId: storeId,
        businesses: [{
          id: bizId,
          name: s.name || 'SANI MEHDI CHIGUER',
          city: s.city || 'CASABLANCA',
          address: s.address || '',
          phone: s.phone || '',
          ice: s.ice || '',
          currency: 'MAD',
          mode: 'local'
        }],
        stores: [{
          id: storeId,
          businessId: bizId,
          code: 'MAIN',
          name: 'المحل الرئيسي',
          city: s.city || 'CASABLANCA',
          address: s.address || '',
          phone: s.phone || '',
          isDefault: true,
          isActive: true
        }],
        memberships: [{
          id: 'mem_owner',
          businessId: bizId,
          displayName: 'Admin',
          role: 'owner',
          defaultStoreId: storeId,
          isActive: true
        }]
      };
    } else {
      const t = stateObj.tenant;
      t.businesses = Array.isArray(t.businesses) && t.businesses.length > 0 ? t.businesses : [{
        id: 'biz_default',
        name: s.name || 'SANI MEHDI CHIGUER',
        city: s.city || 'CASABLANCA',
        address: s.address || '',
        phone: s.phone || '',
        ice: s.ice || '',
        currency: 'MAD',
        mode: 'local'
      }];
      t.stores = Array.isArray(t.stores) && t.stores.length > 0 ? t.stores : [{
        id: 'store_main',
        businessId: t.businesses[0].id,
        code: 'MAIN',
        name: 'المحل الرئيسي',
        city: s.city || 'CASABLANCA',
        address: s.address || '',
        phone: s.phone || '',
        isDefault: true,
        isActive: true
      }];
      t.memberships = Array.isArray(t.memberships) && t.memberships.length > 0 ? t.memberships : [{
        id: 'mem_owner',
        businessId: t.businesses[0].id,
        displayName: 'Admin',
        role: 'owner',
        defaultStoreId: t.stores[0].id,
        isActive: true
      }];
      if (!t.businesses.some(b => b.id === t.activeBusinessId)) t.activeBusinessId = t.businesses[0].id;
      if (!t.stores.some(st => st.id === t.activeStoreId && st.businessId === t.activeBusinessId)) {
        const first = t.stores.find(st => st.businessId === t.activeBusinessId) || t.stores[0];
        t.activeStoreId = first.id;
      }
    }
    return stateObj.tenant;
  }

  function getActiveBusiness(stateObj) {
    const t = ensureTenantDefaults(stateObj);
    return t.businesses.find(b => b.id === t.activeBusinessId) || t.businesses[0];
  }

  function getActiveStore(stateObj) {
    const t = ensureTenantDefaults(stateObj);
    return t.stores.find(st => st.id === t.activeStoreId) || t.stores[0];
  }

  function listStores(stateObj, businessId) {
    const t = ensureTenantDefaults(stateObj);
    const bid = businessId || t.activeBusinessId;
    return t.stores.filter(st => st.businessId === bid && st.isActive !== false);
  }

  function listMembers(stateObj, businessId) {
    const t = ensureTenantDefaults(stateObj);
    const bid = businessId || t.activeBusinessId;
    return t.memberships.filter(m => m.businessId === bid && m.isActive !== false);
  }

  function addStore(stateObj, payload) {
    const t = ensureTenantDefaults(stateObj);
    const biz = getActiveBusiness(stateObj);
    const name = String(payload && payload.name || '').trim();
    const code = String(payload && payload.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (name.length < 2) return { ok: false, error: 'اسم المحل قصير بزاف (على الأقل حرفين).' };
    if (!code) return { ok: false, error: 'رمز المحل (Code) مطلوب (مثلاً: BR2).' };
    if (t.stores.some(st => st.businessId === biz.id && st.code.toUpperCase() === code)) {
      return { ok: false, error: `الرمز ${code} ديجا مستعمل فـ هاد المقاولة.` };
    }
    const store = {
      id: genId('store'),
      businessId: biz.id,
      code,
      name,
      city: String(payload.city || biz.city || '').trim(),
      address: String(payload.address || '').trim(),
      phone: String(payload.phone || '').trim(),
      isDefault: false,
      isActive: true
    };
    t.stores.push(store);
    return { ok: true, store };
  }

  function setActiveStore(stateObj, storeId) {
    const t = ensureTenantDefaults(stateObj);
    const found = t.stores.find(st => st.id === storeId && st.businessId === t.activeBusinessId && st.isActive !== false);
    if (!found) return { ok: false, error: 'المحل غير موجود.' };
    t.activeStoreId = found.id;
    return { ok: true, store: found };
  }

  function addMember(stateObj, payload) {
    const t = ensureTenantDefaults(stateObj);
    const biz = getActiveBusiness(stateObj);
    const displayName = String(payload && payload.displayName || '').trim();
    const role = String(payload && payload.role || 'cashier').toLowerCase();
    const allowedRoles = Object.keys(ROLE_LABELS);
    if (displayName.length < 2) return { ok: false, error: 'اسم العضو قصير بزاف.' };
    if (!allowedRoles.includes(role)) return { ok: false, error: 'الدور (Role) غير صالح.' };
    const defaultStoreId = payload.defaultStoreId || t.activeStoreId;
    const member = {
      id: genId('mem'),
      businessId: biz.id,
      displayName,
      email: String(payload.email || '').trim().toLowerCase(),
      role,
      defaultStoreId,
      isActive: true
    };
    t.memberships.push(member);
    return { ok: true, member };
  }

  function removeMember(stateObj, memberId) {
    const t = ensureTenantDefaults(stateObj);
    const target = t.memberships.find(m => m.id === memberId && m.businessId === t.activeBusinessId);
    if (!target) return { ok: false, error: 'العضو غير موجود.' };
    if (target.role === 'owner') {
      const otherOwners = t.memberships.filter(m => m.businessId === target.businessId && m.role === 'owner' && m.isActive !== false && m.id !== target.id);
      if (otherOwners.length === 0) {
        return { ok: false, error: 'لا يمكن حذف آخر مالك (Owner) للمقاولة.' };
      }
    }
    target.isActive = false;
    return { ok: true };
  }

  function syncActiveBusinessFromSettings(stateObj) {
    const biz = getActiveBusiness(stateObj);
    const s = stateObj.settings || {};
    biz.name = s.name || biz.name;
    biz.city = s.city || biz.city;
    biz.address = s.address || '';
    biz.phone = s.phone || '';
    biz.ice = s.ice || '';
    return biz;
  }

  NS.Tenant = {
    ROLE_LABELS,
    roleIsAdminLike,
    ensureTenantDefaults,
    getActiveBusiness,
    getActiveStore,
    listStores,
    listMembers,
    addStore,
    setActiveStore,
    addMember,
    removeMember,
    syncActiveBusinessFromSettings
  };
})(window);
