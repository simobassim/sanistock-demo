// --- Phase 1 Modular Services (window.SaniStock.*) ---
const SS = window.SaniStock;
const { STORAGE_KEY, AUTOBACKUP_PREFIX, THEME_KEY, I18N, ADMIN_ONLY_TABS, MAX_AUDIT_LOGS, MAX_MOVEMENTS } = SS.Config;
const Errors = SS.Errors;
const {
  escapeHtml, fmt, fmtQty, fmtDate, nowStamp, todayStr,
  daysSince, daysUntil, inDateRange, normalizeSearchText, isMeasureUnit,
  parseStrictNonNegNumber, genUuid
} = SS.Utils;
const { numberToFrenchWords } = SS.FrenchWords;
const StorageService = SS.Storage;
const FinanceService = SS.Finance;
const InventoryService = SS.Inventory;
const CsvService = SS.Csv;
const StateService = SS.State;
const TenantService = SS.Tenant;
const WarehouseService = SS.Warehouse;
const SubscriptionService = SS.Subscription;
const SupabaseService = SS.Supabase;
const IdbService = SS.IDB;
const PwaService = SS.PWA;
const SyncService = SS.Sync;
let storageOk = true;
let dirtySinceExport = false;
let diskDbOnline = false;
let confirmCallback = null;
let currentUser = { role: 'admin', name: 'Admin' };
let builderMode = 'bon';
let editingDevisId = null;
let cart = [];
let purchaseCart = [];
let activeTab = 'dashboard';
let transferCart = [];
let stockViewFilter = '';
function activeWhId() { const w = WarehouseService.getActiveWarehouse(state); return w ? w.id : 'wh_main'; }
function activeStoreId() { const st = TenantService.getActiveStore(state); return st ? st.id : 'store_main'; }


function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(showToast._tm);
  showToast._tm = setTimeout(() => t.classList.add('hidden'), 2800);
}
Errors.setNotifier(showToast);
Errors.installGlobalHandlers();

function askConfirm(title, msg, onYes) {
  confirmCallback = onYes;
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-msg').textContent = msg;
  document.getElementById('confirm-modal').classList.remove('hidden');
}
function closeConfirm(ok) {
  document.getElementById('confirm-modal').classList.add('hidden');
  const cb = confirmCallback; confirmCallback = null;
  if (ok && typeof cb === 'function') cb();
}

// --- THEME (LIGHT / DARK MODE) ---
function getSavedTheme() {
  const fallback = (typeof state !== 'undefined' && state.settings && state.settings.theme === 'dark') ? 'dark' : 'light';
  return StorageService.getSavedTheme(fallback);
}
function applyTheme(mode) {
  const clean = mode === 'dark' ? 'dark' : 'light';
  if (clean === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) {
    btn.innerHTML = clean === 'dark' ? '☀<span class="hidden sm:inline"> العادي</span>' : '🌙<span class="hidden sm:inline"> الليلي</span>';
    btn.title = clean === 'dark' ? 'الرجوع للوضع العادي (Light Mode)' : 'تفعيل الوضع الليلي (Dark Mode)';
  }
  StorageService.setSavedTheme(clean);
}
function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  const next = cur === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  if (typeof state !== 'undefined' && state.settings) {
    state.settings.theme = next;
    saveState();
  }
  try { window.dispatchEvent(new Event('themechange')); } catch (e) {}
  showToast(next === 'dark' ? 'تم تفعيل الوضع الليلي' : 'تم تفعيل الوضع العادي');
}

const getDefaultData = StateService.getDefaultData;
const migrateState = StateService.migrateState;

function loadState() {
  const loaded = StorageService.loadLocalState(migrateState, getDefaultData);
  storageOk = loaded.storageOk;
  return loaded.state;
}

let state = loadState();

function saveState() {
  dirtySinceExport = true;
  const ok = StorageService.saveLocalState(state);
  if (!ok) storageOk = false;
}

function createDailySnapshot(forceToast) {
  const ok = StorageService.createDailySnapshot(state);
  if (!ok) {
    storageOk = false;
    if (forceToast) showToast('تعذر حفظ اللقطة الاحتياطية الداخلية');
    return;
  }
  if (forceToast) { showToast('تم حفظ لقطة احتياطية داخلية بنجاح'); renderAutoBackups(); }
}

let saleInFlight = false;
let pendingImportData = null;
let reportPreset = 'all';
let lastStatementCtx = null;
let priceTier = 'detail'; // 'detail' or 'gros'
let lastPrintedDoc = null;

function logAudit(action, detail) {
  state.auditLogs = Array.isArray(state.auditLogs) ? state.auditLogs : [];
  state.auditLogs.unshift({
    date: nowStamp(),
    user: `${currentUser.name} (${currentUser.role})`,
    action,
    detail: String(detail || '')
  });
  if (state.auditLogs.length > MAX_AUDIT_LOGS) state.auditLogs = state.auditLogs.slice(0, MAX_AUDIT_LOGS);
}

function logMovement(type, productName, qty, ref, meta = {}) {
  const storeId = meta.storeId || ((TenantService && TenantService.getActiveStore) ? TenantService.getActiveStore(state).id : '');
  const warehouseId = meta.warehouseId || activeWhId();
  const entry = InventoryService.createMovementEntry({
    date: nowStamp(),
    type,
    productId: meta.productId,
    productName,
    oldQty: meta.oldQty,
    newQty: meta.newQty,
    deltaQty: qty,
    reason: meta.reason,
    ref,
    user: `${currentUser.name} (${currentUser.role})`,
    storeId
  });
  entry.warehouseId = warehouseId;
  state.movements.unshift(entry);
  if (state.movements.length > MAX_MOVEMENTS) state.movements = state.movements.slice(0, MAX_MOVEMENTS);
}

// --- RETURN / AVOIR HELPERS (delegated to FinanceService) ---
function getSaleReturnedTotal(saleId) { return FinanceService.getSaleReturnedTotal(state.avoirs, saleId); }
function getSaleNetTotal(sale) { return FinanceService.getSaleNetTotal(state.avoirs, sale); }
function getSaleReturnedQtyForProduct(saleId, lineIdx, productId, name) {
  return FinanceService.getSaleReturnedQtyForProduct(state.avoirs, saleId, lineIdx, productId, name);
}

// --- ROLES ---
function isAdmin() { return currentUser.role === 'admin'; }
function applyRoleUI() {
  const btn = document.getElementById('role-badge-btn');
  btn.textContent = isAdmin() ? `🔐 Admin: ${currentUser.name}` : `👤 Vendeur: ${currentUser.name}`;
  document.querySelectorAll('.admin-only').forEach(el => {
    if (el.classList.contains('tab-btn')) el.classList.toggle('hidden', !isAdmin());
    else el.classList.toggle('hidden', !isAdmin());
  });
  document.getElementById('neg-stock-override-wrap').classList.toggle('hidden', !(isAdmin() && state.settings.allowNegativeStock));
  document.getElementById('neg-stock-override-wrap').classList.toggle('flex', isAdmin() && state.settings.allowNegativeStock);
  const needsBackup = isAdmin() && !diskDbOnline && state.settings.lastBackupDate !== todayStr();
  document.getElementById('backup-reminder-bar').classList.toggle('hidden', !needsBackup);
  if (!isAdmin() && ADMIN_ONLY_TABS.includes(activeTab)) switchTab('sales');
}
function openRoleModal() {
  document.getElementById('role-select').value = currentUser.role;
  document.getElementById('role-user-name').value = currentUser.name;
  document.getElementById('role-pin').value = '';
  document.getElementById('role-error').classList.add('hidden');
  document.getElementById('role-modal').classList.remove('hidden');
}
function applyRoleSwitch() {
  const role = document.getElementById('role-select').value;
  const pin = document.getElementById('role-pin').value;
  const expected = role === 'admin' ? (state.settings.adminPin || '1234') : (state.settings.vendeurPin || '0000');
  if (pin !== expected) {
    const err = document.getElementById('role-error');
    err.textContent = 'الرمز السري (PIN) غير صحيح!'; err.classList.remove('hidden'); return;
  }
  currentUser = { role, name: (document.getElementById('role-user-name').value || (role === 'admin' ? 'Admin' : 'Vendeur')).trim() };
  document.getElementById('role-modal').classList.add('hidden');
  applyRoleUI(); renderAll();
  showToast(role === 'admin' ? 'تم الدخول بحساب Admin' : 'تم الدخول بحساب Vendeur (صلاحيات محدودة)');
}

// --- MOBILE DRAWER & BOTTOM NAV ---
function openMobileMenu() {
  const sb = document.getElementById('app-sidebar');
  const bd = document.getElementById('sidebar-backdrop');
  if (sb) sb.classList.add('is-open');
  if (bd) bd.classList.remove('hidden');
}
function closeMobileMenu() {
  const sb = document.getElementById('app-sidebar');
  const bd = document.getElementById('sidebar-backdrop');
  if (sb) sb.classList.remove('is-open');
  if (bd) bd.classList.add('hidden');
}
function updateBottomNav() {
  const lang = state.lang || 'ar';
  const bdict = (I18N[lang] && I18N[lang].bnav) || {};
  document.querySelectorAll('#mobile-bottom-nav .bnav-btn').forEach(btn => {
    const key = btn.getAttribute('data-bnav');
    const lbl = btn.querySelector('.bnav-lbl');
    if (lbl && bdict[key]) lbl.textContent = bdict[key];
    const isDirect = key && key !== 'more';
    if (isDirect) {
      btn.classList.toggle('is-active', key === activeTab);
    } else if (key === 'more') {
      const moreTabs = ['devis', 'purchases', 'expenses', 'reports', 'settings'];
      btn.classList.toggle('is-active', moreTabs.includes(activeTab));
    }
  });
}

// --- LANG & TABS ---
function toggleLang() { state.lang = state.lang === 'ar' ? 'fr' : 'ar'; saveState(); applyLang(); setBuilderMode(builderMode); renderAll(); }
function applyLang() {
  const lang = state.lang || 'ar';
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  const dict = I18N[lang];
  document.querySelectorAll('[data-i18n]').forEach(el => { if (dict[el.getAttribute('data-i18n')]) el.textContent = dict[el.getAttribute('data-i18n')]; });
  if (dict.sections) {
    document.querySelectorAll('[data-i18n-sec]').forEach(el => {
      const key = el.getAttribute('data-i18n-sec');
      if (dict.sections[key]) el.textContent = dict.sections[key];
    });
  }
  document.querySelectorAll('.tab-btn').forEach(btn => {
    const tab = btn.getAttribute('data-tab');
    const lbl = btn.querySelector('.nav-lbl');
    if (lbl) lbl.textContent = dict.tabs[tab];
    else btn.textContent = dict.tabs[tab];
    const hideAdmin = !isAdmin() && btn.classList.contains('admin-only');
    btn.classList.toggle('hidden', hideAdmin);
    btn.classList.toggle('is-active', tab === activeTab);
  });
  const titleEl = document.getElementById('page-title');
  if (titleEl && dict.tabs[activeTab]) titleEl.textContent = dict.tabs[activeTab];
  updateBottomNav();
  if (typeof updateMobileCartBar === 'function') updateMobileCartBar();
}
function switchTab(tab) {
  if (!isAdmin() && ADMIN_ONLY_TABS.includes(tab)) { showToast('هاد الصفحة خاصة بالأدمين فقط'); return; }
  activeTab = tab;
  closeMobileMenu();
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
  document.getElementById(`tab-${tab}`).classList.remove('hidden');
  applyLang(); renderAll();
  const activeBtn = document.querySelector(`.tab-btn[data-tab="${tab}"]`);
  if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
    activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  if (tab === 'sales') setTimeout(() => { const el = document.getElementById('pos-search'); if (el) el.focus(); }, 60);
}
function openQuickSale() { editingDevisId = null; setBuilderMode('bon'); switchTab('sales'); document.getElementById('pos-search').focus(); }
function openNewDevis() {
  editingDevisId = null; cart = []; document.getElementById('sale-client').value = '';
  document.getElementById('sale-ref').value = ''; document.getElementById('devis-validity').value = 15;
  document.getElementById('sale-discount').value = 0; document.getElementById('sale-tva').checked = false;
  setBuilderMode('devis'); switchTab('sales'); document.getElementById('pos-search').focus();
}

function setBuilderMode(mode) {
  builderMode = mode === 'devis' ? 'devis' : 'bon';
  const isDevis = builderMode === 'devis';
  document.getElementById('mode-btn-bon').className = !isDevis ? 'py-1.5 px-3 rounded-md text-xs font-bold transition cursor-pointer bg-[var(--primary)] text-[var(--primary-foreground)]' : 'py-1.5 px-3 rounded-md text-xs font-bold transition cursor-pointer text-[var(--muted-foreground)] hover:bg-[var(--sidebar)]';
  document.getElementById('mode-btn-devis').className = isDevis ? 'py-1.5 px-3 rounded-md text-xs font-bold transition cursor-pointer bg-[var(--warning)] text-white' : 'py-1.5 px-3 rounded-md text-xs font-bold transition cursor-pointer text-[var(--muted-foreground)] hover:bg-[var(--sidebar)]';
  document.getElementById('pos-mode-hint').classList.toggle('hidden', !isDevis);
  document.getElementById('sale-mode-wrap').classList.toggle('hidden', isDevis);
  document.getElementById('sale-status-wrap').classList.toggle('hidden', isDevis);
  document.getElementById('sale-echeance-wrap').classList.toggle('hidden', isDevis);
  document.getElementById('devis-validity-wrap').classList.toggle('hidden', !isDevis);
  if (isDevis) document.getElementById('sale-paid-wrap').classList.add('hidden'); else togglePaidAmount();
  const dv = editingDevisId ? state.devis.find(x => x.id === editingDevisId) : null;
  document.getElementById('builder-title').textContent = isDevis ? (dv ? `تعديل عرض الثمن (${dv.number})` : 'إنشاء عرض ثمن (DEVIS) — لا ينقص من المخزن') : 'إنشاء بون خروج (Bon de Sortie)';
  const btnDevis = document.getElementById('btn-save-devis'), btnSale = document.getElementById('btn-save-sale');
  if (isDevis) {
    btnSale.classList.add('hidden');
    btnDevis.className = 'px-4 py-2.5 rounded-lg bg-[var(--warning)] text-white text-xs font-bold cursor-pointer';
    btnDevis.textContent = editingDevisId ? '✓ حفظ التعديلات وطباعة Devis' : '✓ حفظ وطباعة Devis';
  } else {
    btnSale.classList.remove('hidden');
    btnDevis.className = 'px-3 py-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-xs font-semibold hover:bg-[var(--sidebar)] cursor-pointer';
    btnDevis.textContent = '📄 حفظ كـ Devis';
  }
  renderPosProducts(); renderCart();
}

function setPriceTier(tier) {
  priceTier = tier === 'gros' ? 'gros' : 'detail';
  const isGros = priceTier === 'gros';
  const dBtn = document.getElementById('tier-btn-detail');
  const gBtn = document.getElementById('tier-btn-gros');
  if (dBtn && gBtn) {
    dBtn.className = !isGros ? 'py-1 px-2.5 rounded font-bold cursor-pointer bg-[var(--primary)] text-[var(--primary-foreground)]' : 'py-1 px-2.5 rounded font-bold cursor-pointer text-[var(--muted-foreground)] hover:bg-[var(--sidebar)]';
    gBtn.className = isGros ? 'py-1 px-2.5 rounded font-bold cursor-pointer bg-teal-600 text-white' : 'py-1 px-2.5 rounded font-bold cursor-pointer text-[var(--muted-foreground)] hover:bg-[var(--sidebar)]';
  }
  // Update existing non-custom cart items cleanly
  cart.forEach(item => {
    if (item.isCustom) return;
    const p = state.products.find(x => x.id === item.productId);
    if (!p) return;
    const mult = item.usePack && p.packSize > 1 ? Number(p.packSize) : 1;
    const unitBase = isGros && Number(p.wholesalePrice) > 0 ? Number(p.wholesalePrice) : Number(p.pu || 0);
    item.pu = fmtQty(unitBase * mult);
    item.normalPu = unitBase;
  });
  renderCart(); renderPosProducts();
  showToast(isGros ? 'تم التبديل إلى أثمنة الجملة (Gros)' : 'تم التبديل إلى أثمنة التقسيط (Détail)');
}

// --- HOLD / DRAFT CARTS ---
function updateHeldBadge() {
  const btn = document.getElementById('held-carts-btn');
  if (btn) btn.textContent = `📂 المعلّقة (${(state.heldCarts || []).length})`;
}
function holdCurrentCart() {
  if (cart.length === 0) { showToast('السلة فارغة — ما كاين ما يتعلّق!'); return; }
  state.heldCarts = Array.isArray(state.heldCarts) ? state.heldCarts : [];
  state.heldCarts.unshift({
    id: 'h' + Date.now(),
    date: nowStamp(),
    client: (document.getElementById('sale-client').value || 'زبون في الانتظار').trim(),
    ref: document.getElementById('sale-ref').value.trim(),
    discount: parseFloat(document.getElementById('sale-discount').value) || 0,
    tva: document.getElementById('sale-tva').checked,
    mode: builderMode,
    priceTier,
    total: calcCartTotals().total,
    items: cart.map(c => ({ ...c }))
  });
  cart = []; editingDevisId = null;
  document.getElementById('sale-client').value = '';
  document.getElementById('sale-ref').value = '';
  document.getElementById('sale-discount').value = 0;
  document.getElementById('sale-tva').checked = false;
  logAudit('تعليق فاتورة', `تم تعليق سلة (${state.heldCarts[0].client})`);
  saveState(); renderCart(); renderPosProducts(); updateHeldBadge();
  showToast('تم تعليق الفاتورة مؤقتاً — تقدر تخدم الزبون التالي!');
}
function openHeldModal() {
  const list = state.heldCarts || [];
  document.getElementById('held-body').innerHTML = list.length === 0
    ? '<div class="p-4 text-center text-[var(--muted-foreground)]">لا توجد فواتير معلّقة حالياً.</div>'
    : list.map(h => `<div class="p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
      <div><div class="font-bold">${escapeHtml(h.client)} <span class="text-[10px] px-1.5 py-0.5 rounded bg-[var(--sidebar)]">${h.mode==='devis'?'Devis':'Bon'} • ${h.priceTier==='gros'?'جملة':'تقسيط'}</span></div><div class="text-[var(--muted-foreground)]">${escapeHtml(h.date)} • ${h.items.length} سلع • <b dir="ltr">${fmt(h.total)} DH</b></div></div>
      <div class="flex gap-1.5">
        <button type="button" onclick="resumeHeldCart('${escapeHtml(h.id)}')" class="px-2.5 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-bold cursor-pointer">استكمال</button>
        <button type="button" onclick="deleteHeldCart('${escapeHtml(h.id)}')" class="px-2 py-1 rounded text-[var(--error)] border border-[var(--border)] cursor-pointer">حذف</button>
      </div>
    </div>`).join('');
  document.getElementById('held-modal').classList.remove('hidden');
}
function resumeHeldCart(id) {
  const h = (state.heldCarts || []).find(x => x.id === id);
  if (!h) return;
  const doResume = () => {
    cart = h.items.map(i => ({ ...i }));
    document.getElementById('sale-client').value = h.client === 'زبون في الانتظار' ? '' : (h.client || '');
    document.getElementById('sale-ref').value = h.ref || '';
    document.getElementById('sale-discount').value = h.discount || 0;
    document.getElementById('sale-tva').checked = Boolean(h.tva);
    state.heldCarts = state.heldCarts.filter(x => x.id !== id);
    priceTier = h.priceTier === 'gros' ? 'gros' : 'detail';
    setBuilderMode(h.mode === 'devis' ? 'devis' : 'bon');
    saveState(); updateHeldBadge();
    document.getElementById('held-modal').classList.add('hidden');
    switchTab('sales');
    showToast('تم استرجاع السلة المعلّقة بنجاح');
  };
  if (cart.length > 0) {
    askConfirm('استبدال السلة الحالية', 'عندك سلع فالسلة الحالية. واش بغيتي تعوضها بالفاتورة المعلّقة؟', doResume);
    return;
  }
  doResume();
}
function deleteHeldCart(id) {
  askConfirm('حذف فاتورة معلّقة', 'واش متأكد بغيتي تحذف هاد السلة المعلّقة؟', () => {
    state.heldCarts = (state.heldCarts || []).filter(x => x.id !== id);
    saveState(); updateHeldBadge(); openHeldModal();
  });
}

// --- SMART ALERTS ---
function getSmartAlerts() { return InventoryService.getSmartAlerts(state.products); }
function openAlertsModal() {
  const alerts = getSmartAlerts();
  document.getElementById('alerts-modal-body').innerHTML = alerts.length === 0
    ? '<div class="p-4 text-center text-[var(--muted-foreground)]">كلشي مزيان، ما كاين حتى تنبيه!</div>'
    : alerts.map(a => {
      const cls = a.type === 'out' || a.type === 'expired' ? 'bg-red-500/15 text-[var(--error)]' : 'bg-amber-500/15 text-[var(--warning)]';
      return `<div class="flex items-center justify-between p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)]">
        <div class="min-w-0"><div class="font-bold truncate">${escapeHtml(a.product.name)}</div><div class="text-[var(--muted-foreground)]">${escapeHtml(a.product.ref || '')}</div></div>
        <span class="px-2 py-0.5 rounded font-bold shrink-0 ${cls}">${a.label}</span>
      </div>`;
    }).join('');
  document.getElementById('alerts-modal').classList.remove('hidden');
}

// --- DASHBOARD ---
function renderDashboard() {
  const today = todayStr();
  const {
    todaySalesList, todaySalesTotal, todayCash, todayCredit,
    todayOtherPaid, todayExpenses, todayLosses, todayNetProfit
  } = FinanceService.calcDashboardTodayMetrics(state, today);

  const outProducts = state.products.filter(p => Number(p.stock) <= 0).length;
  const lowOnlyProducts = state.products.filter(p => Number(p.stock) > 0 && Number(p.stock) <= Number(p.min)).length;
  const totalLowCount = outProducts + lowOnlyProducts;
  const clientCredit = state.sales.reduce((s, x) => s + Math.max(0, getSaleNetTotal(x) - Number(x.paidAmount || 0)), 0);
  const clientWithDebtCount = new Set(state.sales.filter(x => Math.max(0, getSaleNetTotal(x) - Number(x.paidAmount || 0)) > 0.01).map(x => x.client || 'CLIENT DIVERS')).size;
  const alerts = getSmartAlerts();

  const alertBtn = document.getElementById('smart-alert-btn');
  if (alerts.length > 0) { alertBtn.innerHTML = `⚠ ${alerts.length}<span class="hidden sm:inline"> تنبيه</span>`; alertBtn.classList.remove('hidden'); }
  else alertBtn.classList.add('hidden');

  const kpis = isAdmin() ? [
    {
      icon: '💳', iconBg: 'bg-blue-500/12 text-[var(--link)]',
      l: 'مبيعات اليوم (كاش vs كريدي)',
      v: `${fmt(todaySalesTotal)} DH`,
      sub: `<div class="flex flex-wrap items-center gap-1.5 mt-2"><span class="px-2 py-0.5 rounded-full bg-emerald-500/15 text-[var(--success)] font-bold text-[11px]" dir="ltr">كاش: ${fmt(todayCash)}</span><span class="px-2 py-0.5 rounded-full bg-amber-500/15 text-[var(--warning)] font-bold text-[11px]" dir="ltr">كريدي: ${fmt(todayCredit)}</span>${todayOtherPaid>0?`<span class="px-2 py-0.5 rounded-full bg-[var(--sidebar)] text-[var(--muted-foreground)] font-semibold text-[11px]" dir="ltr">أخرى: ${fmt(todayOtherPaid)}</span>`:''}</div>`,
      action: "switchTab('sales')"
    },
    {
      icon: '📈', iconBg: todayNetProfit >= 0 ? 'bg-emerald-500/12 text-[var(--success)]' : 'bg-rose-500/12 text-[var(--error)]',
      l: 'الأرباح الصافية لليوم (HT)',
      v: `${fmt(todayNetProfit)} DH`,
      sub: `<div class="text-[11px] text-[var(--muted-foreground)] mt-2">مصاريف اليوم: <span dir="ltr">${fmt(todayExpenses)}</span> • تالف: <span dir="ltr">${fmt(todayLosses)}</span></div>`,
      valCls: todayNetProfit >= 0 ? 'text-[var(--success)]' : 'text-[var(--error)]',
      action: "openEodModal()"
    },
    {
      icon: '📦', iconBg: totalLowCount > 0 ? 'bg-amber-500/12 text-[var(--warning)]' : 'bg-emerald-500/12 text-[var(--success)]',
      l: 'منتوجات قربت تسالي',
      v: `${totalLowCount} منتوج`,
      sub: `<div class="flex flex-wrap items-center gap-1.5 mt-2"><span class="px-2 py-0.5 rounded-full bg-rose-500/15 text-[var(--error)] font-semibold text-[11px]">نفد (0): ${outProducts}</span><span class="px-2 py-0.5 rounded-full bg-amber-500/15 text-[var(--warning)] font-semibold text-[11px]">قليل: ${lowOnlyProducts}</span></div>`,
      valCls: totalLowCount > 0 ? 'text-[var(--warning)]' : 'text-[var(--success)]',
      action: "openRestockModal()"
    },
    {
      icon: '📒', iconBg: clientCredit > 0 ? 'bg-amber-500/12 text-[var(--warning)]' : 'bg-emerald-500/12 text-[var(--success)]',
      l: 'مجموع الكريدي عند الكليان',
      v: `${fmt(clientCredit)} DH`,
      sub: `<div class="text-[11px] text-[var(--muted-foreground)] mt-2">${clientWithDebtCount} زبون عليه باقي • اضغط للتفاصيل</div>`,
      valCls: clientCredit > 0 ? 'text-[var(--warning)]' : 'text-[var(--success)]',
      action: "switchTab('partners')"
    }
  ] : [
    {
      icon: '🧾', iconBg: 'bg-blue-500/12 text-[var(--link)]',
      l: 'مبيعات اليوم (كاش vs كريدي)',
      v: `${todaySalesList.length} Bons`,
      sub: `<div class="flex flex-wrap items-center gap-1.5 mt-2"><span class="px-2 py-0.5 rounded-full bg-emerald-500/15 text-[var(--success)] font-bold text-[11px]" dir="ltr">كاش: ${fmt(todayCash)}</span><span class="px-2 py-0.5 rounded-full bg-amber-500/15 text-[var(--warning)] font-bold text-[11px]" dir="ltr">كريدي: ${fmt(todayCredit)}</span></div>`,
      action: "switchTab('sales')"
    },
    {
      icon: '📦', iconBg: totalLowCount > 0 ? 'bg-amber-500/12 text-[var(--warning)]' : 'bg-emerald-500/12 text-[var(--success)]',
      l: 'منتوجات قربت تسالي',
      v: `${totalLowCount} منتوج`,
      sub: `<div class="text-[11px] text-[var(--muted-foreground)] mt-2">نفد (0): ${outProducts} • قليل: ${lowOnlyProducts}</div>`,
      action: "openRestockModal()"
    },
    {
      icon: '📒', iconBg: 'bg-amber-500/12 text-[var(--warning)]',
      l: 'مجموع الكريدي عند الكليان',
      v: `${fmt(clientCredit)} DH`,
      sub: `<div class="text-[11px] text-[var(--muted-foreground)] mt-2">${clientWithDebtCount} زبون عليه باقي</div>`,
      action: "switchTab('partners')"
    },
    {
      icon: '👤', iconBg: 'bg-[var(--sidebar)] text-[var(--foreground)]',
      l: 'الحساب النشط',
      v: 'Vendeur',
      sub: `<div class="text-[11px] text-[var(--muted-foreground)] mt-2">${escapeHtml(currentUser.name)} • ${state.products.length} سلعة</div>`,
      action: "openRoleModal()"
    }
  ];
  document.getElementById('kpi-grid').innerHTML = kpis.map(k => `<button type="button" onclick="${k.action}" class="text-start bg-[var(--card)] border border-[var(--card-border)] rounded-2xl p-4 sm:p-5 transition cursor-pointer w-full">
    <div class="flex items-start justify-between gap-2">
      <div class="text-xs font-semibold text-[var(--muted-foreground)]">${k.l}</div>
      <span class="w-8 h-8 rounded-xl ${k.iconBg} flex items-center justify-center text-sm shrink-0">${k.icon}</span>
    </div>
    <div class="text-2xl font-extrabold tabular-nums mt-2 tracking-tight ${k.valCls || ''}" dir="ltr">${k.v}</div>
    <div class="text-xs">${k.sub}</div>
  </button>`).join('');

  const modes = ['Espèces', 'Chèque', 'Effet', 'Virement', 'Crédit'];
  const modeTotals = { Espèces: 0, Chèque: 0, Effet: 0, Virement: 0, Crédit: 0 };
  state.sales.forEach(s => {
    (s.payments || []).forEach(pm => { modeTotals[pm.mode] = (modeTotals[pm.mode] || 0) + pm.amount; });
    modeTotals.Crédit += Math.max(0, getSaleNetTotal(s) - (s.paidAmount || 0));
  });
  document.getElementById('dashboard-today-label').textContent = fmtDate(todayStr());
  document.getElementById('caisse-grid').innerHTML = modes.map(m => `<div class="p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)]"><div class="text-[var(--muted-foreground)]">${m}</div><div class="font-bold tabular-nums mt-0.5 ${m==='Crédit'&&modeTotals[m]>0?'text-[var(--warning)]':''}" dir="ltr">${fmt(modeTotals[m]||0)} DH</div></div>`).join('');

  document.getElementById('smart-alerts-list').innerHTML = alerts.length === 0
    ? '<div class="text-[var(--muted-foreground)] py-3 text-center">المخزن والصلاحيات كلشي مزيان!</div>'
    : alerts.slice(0, 6).map(a => `<div class="flex items-center justify-between p-2 rounded-lg bg-[var(--background)] border border-[var(--border)]"><div class="font-semibold truncate">${escapeHtml(a.product.name)}</div><span class="px-2 py-0.5 rounded font-bold shrink-0 ${a.type==='out'||a.type==='expired'?'bg-red-500/15 text-[var(--error)]':'bg-amber-500/15 text-[var(--warning)]'}">${a.label}</span></div>`).join('');

  document.getElementById('recent-sales-list').innerHTML = state.sales.slice(0, 5).map(s => {
    const net = getSaleNetTotal(s);
    const rem = Math.max(0, net - (s.paidAmount || 0));
    return `<div onclick="openBonModal('${escapeHtml(s.id)}')" class="flex items-center justify-between p-2 rounded-lg bg-[var(--background)] border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer transition">
      <div><div class="font-bold">${escapeHtml(s.blNumber)} — ${escapeHtml(s.client)}</div><div class="text-[var(--muted-foreground)]">${fmtDate(s.date)} • ${escapeHtml(s.mode)}</div></div>
      <div class="text-end"><div class="font-bold tabular-nums" dir="ltr">${fmt(net)} DH</div><div class="text-[11px] ${rem<=0.01?'text-[var(--success)]':'text-[var(--warning)]'}">${rem<=0.01?'Payé':`باقي <span dir="ltr">${fmt(rem)}</span>`}</div></div>
    </div>`;
  }).join('');
}

// --- PRODUCT PICKER & CART (Units, Decimals, Barcode, Sanity Checks) ---
function populateCategoryFilters() {
  const cats = [...new Set(state.products.map(p => p.category))];
  ['pos-cat-filter', 'stock-cat-filter'].forEach(id => {
    const el = document.getElementById(id), cur = el.value;
    el.innerHTML = `<option value="">الكل</option>` + cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    el.value = cur;
  });
}
// --- SMART SEARCH (Arabic hamza/taa-marbuta + French accents + multi-word + supplier) ---
function productMatchesSmartQuery(p, rawQuery) { return InventoryService.productMatchesSmartQuery(p, rawQuery); }
function getFilteredPosProducts() {
  const q = (document.getElementById('pos-search').value || '').trim();
  const cat = document.getElementById('pos-cat-filter').value;
  return state.products.filter(p => (!cat || p.category === cat) && productMatchesSmartQuery(p, q));
}
function handlePosSearchKey(e) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const q = (document.getElementById('pos-search').value || '').trim();
  const qLow = q.toLowerCase();
  const exactBarcode = state.products.find(p => (p.barcode || '').trim().toLowerCase() === qLow && qLow.length > 0);
  const target = exactBarcode || getFilteredPosProducts()[0];
  if (target) {
    addToCart(target.id);
    document.getElementById('pos-search').value = '';
    renderPosProducts();
  }
}
function renderPosProducts() {
  const list = getFilteredPosProducts(), isDevis = builderMode === 'devis';
  document.getElementById('pos-stock-count').textContent = `${list.length} سلعة`;
  if (list.length === 0) {
    document.getElementById('pos-product-list').innerHTML = `<div class="p-4 text-center text-xs text-[var(--muted-foreground)]">ما كايناش سلعة بهاد الاسم أو الكودبار</div>`; return;
  }
  document.getElementById('pos-product-list').innerHTML = list.map(p => {
    const inCart = cart.find(c => c.productId === p.id && !c.isCustom);
    const qtyIn = inCart ? inCart.qty : 0;
    const unit = p.baseUnit || 'pcs';
    const packInfo = p.packUnit && p.packSize > 1 ? ` • ${escapeHtml(p.packUnit)}=${p.packSize}` : '';
    const stockTxt = p.stock <= 0
      ? `<span class="text-[var(--error)] font-bold">${isDevis ? '0 (مسموح في Devis)' : 'نفد (0)'}</span>`
      : `<span class="${p.stock<=p.min?'text-[var(--warning)] font-bold':''}">${fmtQty(p.stock)} ${escapeHtml(unit)}</span>`;
    const thumbHtml = p.image
      ? `<img src="${escapeHtml(p.image)}" alt="" class="w-10 h-10 rounded-lg object-cover border border-[var(--border)] bg-white shrink-0" />`
      : `<div class="w-10 h-10 rounded-lg border border-[var(--border)] bg-[var(--card)] flex items-center justify-center text-sm text-[var(--muted-foreground)] shrink-0">📦</div>`;
    return `<div class="rounded-xl border p-2.5 ${qtyIn>0?'border-[var(--primary)] bg-[var(--sidebar)]':'border-[var(--border)] bg-[var(--background)]'} hover:border-[var(--primary)] transition space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <button type="button" onclick="addToCart('${escapeHtml(p.id)}')" class="flex items-center gap-2.5 flex-1 min-w-0 text-start cursor-pointer">
          ${thumbHtml}
          <div class="min-w-0 flex-1">
            <div class="text-xs font-bold truncate">${isMeasureUnit(unit)?'<span class="text-[10px] me-1" title="عبار / وزن سريع">⚖</span>':''}${escapeHtml(p.name)}</div>
            <div class="text-[11px] text-[var(--muted-foreground)] truncate"><span dir="ltr">${escapeHtml(p.ref||'')}</span>${packInfo}</div>
          </div>
        </button>
        <div class="text-end shrink-0">
          <div class="text-sm font-extrabold tabular-nums text-[var(--primary)] whitespace-nowrap" dir="ltr">${fmt((priceTier==='gros'&&Number(p.wholesalePrice)>0)?p.wholesalePrice:p.pu)} <span class="text-[10px] font-semibold">DH</span></div>
          ${Number(p.wholesalePrice)>0?`<div class="text-[9px] text-[var(--muted-foreground)]" dir="ltr">${priceTier==='gros'?'GROS':'G:'+fmt(p.wholesalePrice)}</div>`:''}
        </div>
      </div>
      <div class="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border)]/60">
        <div class="text-[11px] text-[var(--muted-foreground)] truncate">المتوفر: <b class="text-[var(--foreground)]">${stockTxt}</b>${p.location?` • 📍${escapeHtml(p.location)}`:''}</div>
        ${qtyIn>0 ? `<div class="flex items-center gap-1.5 bg-[var(--card)] border border-[var(--primary)]/40 rounded-lg px-1.5 py-0.5 text-xs shrink-0">
          <button type="button" onclick="decrementCartByProduct('${escapeHtml(p.id)}')" class="w-7 h-7 rounded-md font-extrabold text-base leading-none cursor-pointer">−</button>
          <span class="min-w-[22px] text-center font-extrabold tabular-nums">${fmtQty(qtyIn)}</span>
          <button type="button" onclick="addToCart('${escapeHtml(p.id)}')" class="w-7 h-7 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-extrabold text-base leading-none cursor-pointer">+</button>
        </div>` : `<button type="button" onclick="addToCart('${escapeHtml(p.id)}')" class="px-3 py-1 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] font-bold text-xs whitespace-nowrap cursor-pointer shrink-0">+ أضف</button>`}
      </div>
    </div>`;
  }).join('');
}
function canAllowNegative() {
  return builderMode === 'devis' || (isAdmin() && state.settings.allowNegativeStock && document.getElementById('sale-allow-negative').checked);
}
function addToCart(productId) {
  const p = state.products.find(x => x.id === productId);
  if (!p) return;
  const allowNeg = canAllowNegative();
  if (!allowNeg && p.stock <= 0) {
    showToast('⛔ ممنوع البيع بالسالب! (بدّل لـ Devis أو دخّل السلعة للمخزن)'); return;
  }
  const existing = cart.find(c => c.productId === productId && !c.isCustom);
  if (existing) {
    const mult = existing.usePack && p.packSize > 1 ? Number(p.packSize) : 1;
    const nextBase = (existing.qty + 1) * mult;
    if (!allowNeg && nextBase > p.stock + 0.0001) {
      showToast(`الكمية المتوفرة فقط: ${fmtQty(p.stock)} ${p.baseUnit || 'pcs'}`); return;
    }
    existing.qty = fmtQty(existing.qty + 1);
    existing.baseQty = fmtQty(existing.qty * mult);
  } else {
    cart.push({
      productId: p.id, name: p.name, qty: 1, baseQty: 1,
      unit: p.baseUnit || 'pcs', usePack: false,
      pu: (priceTier === 'gros' && Number(p.wholesalePrice) > 0) ? Number(p.wholesalePrice) : (Number(p.pu) || 0),
      pa: Number(p.pa) || 0,
      normalPu: (priceTier === 'gros' && Number(p.wholesalePrice) > 0) ? Number(p.wholesalePrice) : (Number(p.pu) || 0),
      discount: 0, isCustom: false
    });
  }
  renderCart(); renderPosProducts();
}
function decrementCartByProduct(productId) {
  const idx = cart.findIndex(c => c.productId === productId && !c.isCustom);
  if (idx === -1) return;
  const p = state.products.find(x => x.id === productId);
  const mult = cart[idx].usePack && p && p.packSize > 1 ? Number(p.packSize) : 1;
  if (cart[idx].qty > 1) { cart[idx].qty = fmtQty(cart[idx].qty - 1); cart[idx].baseQty = fmtQty(cart[idx].qty * mult); }
  else cart.splice(idx, 1);
  renderCart(); renderPosProducts();
}
function addCustomCartItem() {
  const nEl = document.getElementById('custom-item-name'), qEl = document.getElementById('custom-item-qty'), pEl = document.getElementById('custom-item-pu'), paEl = document.getElementById('custom-item-pa');
  const name = (nEl.value || '').trim(), qty = Math.max(0.01, parseFloat(qEl.value) || 1), pu = Math.max(0, parseFloat(pEl.value) || 0);
  const pa = isAdmin() && paEl ? Math.max(0, parseFloat(paEl.value) || 0) : 0;
  if (!name) { showToast('اكتب اسم المنتوج أولاً'); return; }
  cart.push({ productId: 'custom_' + Date.now(), name, qty, baseQty: qty, unit: 'pcs', usePack: false, pu, pa, normalPu: pu, isCustom: true });
  nEl.value = ''; qEl.value = '1'; pEl.value = ''; if (paEl) paEl.value = ''; renderCart();
}
function switchCartUnit(idx, usePackVal) {
  const item = cart[idx]; if (!item || item.isCustom) return;
  const p = state.products.find(x => x.id === item.productId);
  if (!p || !(p.packSize > 1)) return;
  const wantPack = usePackVal === 'pack';
  if (wantPack === item.usePack) return;
  const mult = wantPack ? Number(p.packSize) : 1;
  if (!canAllowNegative() && p.stock <= 0) {
    showToast('المخزن فارغ (0) — لا يمكن تحويل الوحدة'); renderCart(); return;
  }
  if (!canAllowNegative() && item.qty * mult > p.stock + 0.0001) {
    const fitQty = fmtQty(p.stock / mult);
    if (fitQty < 0.01) { showToast(`الكمية غير كافية لـ ${p.packUnit}`); renderCart(); return; }
    item.qty = fitQty;
    showToast(`تم تعديل الكمية للمتوفر بالمخزن (${fmtQty(p.stock)} ${p.baseUnit||'pcs'})`);
  }
  item.usePack = wantPack;
  item.unit = wantPack ? p.packUnit : (p.baseUnit || 'pcs');
  const tierBasePu = (priceTier === 'gros' && Number(p.wholesalePrice) > 0) ? Number(p.wholesalePrice) : Number(p.pu || 0);
  item.pu = fmtQty(wantPack ? (tierBasePu * p.packSize) : tierBasePu);
  item.pa = fmtQty(wantPack ? (p.pa * p.packSize) : p.pa);
  item.baseQty = fmtQty(item.qty * mult);
  renderCart(); renderPosProducts();
}
function updateCartItem(idx, field, val) {
  const item = cart[idx]; if (!item) return;
  const num = parseFloat(val);
  if (isNaN(num)) return;
  const p = !item.isCustom ? state.products.find(x => x.id === item.productId) : null;
  const mult = item.usePack && p && p.packSize > 1 ? Number(p.packSize) : 1;
  if (field === 'qty') {
    const cleanQty = Math.max(0.01, num);
    if (!canAllowNegative() && p && cleanQty * mult > p.stock + 0.0001) {
      showToast(`المتوفر بالمخزن: ${fmtQty(p.stock)} ${p.baseUnit||'pcs'}`);
      item.qty = p.stock > 0 ? fmtQty(p.stock / mult) : 0;
    } else {
      item.qty = cleanQty;
    }
    item.baseQty = fmtQty(item.qty * mult);
  } else if (field === 'discount') {
    const maxD = Math.max(0, item.qty * item.pu);
    const cleanD = Math.max(0, num);
    if (cleanD > maxD) {
      showToast('⛔ التخفيض ما يقدرش يفوت ثمن السلعة!');
      item.discount = Math.round(maxD * 100) / 100;
    } else {
      item.discount = Math.round(cleanD * 100) / 100;
    }
    renderCart(); return;
  } else if (field === 'pu') {
    const cleanPu = Math.max(0, num);
    const refPu = item.normalPu * mult;
    const doSet = () => { item.pu = cleanPu; renderCart(); };
    if (refPu > 0 && cleanPu > refPu * 5) {
      askConfirm('تنبيه خطأ محتمل في الثمن', `الثمن اللي دخلتي (${fmt(cleanPu)} DH) أكبر بزاف من الثمن العادي (${fmt(refPu)} DH). واش متأكد؟`, doSet);
      return;
    }
    if (item.pa > 0 && cleanPu < item.pa) {
      if (isAdmin()) {
        askConfirm('بيع بأقل من ثمن الشراء', `ثمن البيع (${fmt(cleanPu)} DH) أقل من ثمن الشراء (${fmt(item.pa)} DH). واش باغي تكمّل؟`, doSet);
      } else {
        showToast('⛔ هاد الثمن أقل من الحد المسموح به — راجع الأدمين');
        renderCart();
      }
      return;
    }
    doSet(); return;
  }
  renderCart(); renderPosProducts();
}
function setCartQuickQty(idx, qtyVal) {
  const item = cart[idx]; if (!item) return;
  const num = Math.round(Number(qtyVal) * 1000) / 1000;
  if (!Number.isFinite(num) || num <= 0) return;
  const p = !item.isCustom ? state.products.find(x => x.id === item.productId) : null;
  const mult = item.usePack && p && p.packSize > 1 ? Number(p.packSize) : 1;
  if (!canAllowNegative() && p && num * mult > p.stock + 0.0001) {
    showToast(`⛔ الكمية المطلوبة (${fmtQty(num * mult)}) أكبر من المتوفر بالمخزن (${fmtQty(p.stock)} ${p.baseUnit || 'pcs'})`);
    return;
  }
  item.qty = num;
  item.baseQty = fmtQty(num * mult);
  renderCart(); renderPosProducts();
}
function setCartQuickAmount(idx, dhAmount) {
  const item = cart[idx]; if (!item) return;
  const unitPrice = Number(item.pu || 0);
  if (unitPrice <= 0) { showToast('⛔ ثمن البيع خاصو يكون أكبر من 0 لحساب الكمية تلقائياً'); return; }
  const calcQty = Math.round((Number(dhAmount) / unitPrice) * 1000) / 1000;
  if (calcQty <= 0) { showToast('المبلغ صغير بزاف بالنسبة لثمن الوحدة'); return; }
  const p = !item.isCustom ? state.products.find(x => x.id === item.productId) : null;
  const mult = item.usePack && p && p.packSize > 1 ? Number(p.packSize) : 1;
  if (!canAllowNegative() && p && calcQty * mult > p.stock + 0.0001) {
    showToast(`⛔ المخزن ما كيكفيش لـ ${dhAmount} DH (${fmtQty(calcQty * mult)} المطلوب، المتوفر ${fmtQty(p.stock)} ${p.baseUnit || 'pcs'})`);
    return;
  }
  item.qty = calcQty;
  item.baseQty = fmtQty(calcQty * mult);
  renderCart(); renderPosProducts();
  showToast(`تم حساب الكمية لـ ${dhAmount} DH: ${fmtQty(calcQty)} ${item.unit || ''}`);
}
function stepCartQty(idx, delta) {
  const item = cart[idx]; if (!item) return;
  const next = Math.round((Number(item.qty) + delta) * 100) / 100;
  if (next <= 0) { removeCartItem(idx); return; }
  updateCartItem(idx, 'qty', String(next));
}
function removeCartItem(idx) { cart.splice(idx, 1); renderCart(); renderPosProducts(); }
function clearCartConfirm() {
  if (cart.length === 0) return;
  askConfirm('إفراغ السلة', 'واش متأكد بغيتي تمسح جميع السلع من السلة؟', () => {
    cart = []; editingDevisId = null; document.getElementById('sale-discount').value = 0; document.getElementById('sale-tva').checked = false;
    renderCart(); renderPosProducts();
  });
}
function togglePaidAmount() { document.getElementById('sale-paid-wrap').classList.toggle('hidden', document.getElementById('sale-status').value !== 'partial'); }
function calcCartTotals() {
  return FinanceService.calcCartTotals(
    cart,
    parseFloat(document.getElementById('sale-discount').value) || 0,
    document.getElementById('sale-tva').checked
  );
}
function renderCart() {
  document.getElementById('next-bl-label').textContent = builderMode === 'devis'
    ? ((editingDevisId && state.devis.find(x => x.id === editingDevisId)?.number) || `DEV-${state.nextDevisNumber}`)
    : `BL N°${state.nextBlNumber}`;
  const tbody = document.getElementById('cart-tbody');
  if (cart.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="p-4 text-center text-[var(--muted-foreground)]">اختر السلع بالضغط أو الكودبار أو أضف منتوج حر</td></tr>`;
  } else {
    tbody.innerHTML = cart.map((c, idx) => {
      const p = !c.isCustom ? state.products.find(x => x.id === c.productId) : null;
      const unitCell = p && p.packUnit && p.packSize > 1
        ? `<select onchange="switchCartUnit(${idx}, this.value)" class="px-1 py-1 rounded border border-[var(--border)] bg-[var(--background)] text-[11px]">
            <option value="base" ${!c.usePack?'selected':''}>${escapeHtml(p.baseUnit||'pcs')}</option>
            <option value="pack" ${c.usePack?'selected':''}>${escapeHtml(p.packUnit)} (×${p.packSize})</option>
          </select>`
        : `<span class="text-[var(--muted-foreground)]">${escapeHtml(c.unit||'pcs')}</span>`;
      const lineGross = c.qty * c.pu;
      const lineDisc = Math.min(lineGross, Math.max(0, Number(c.discount) || 0));
      const lineNet = Math.max(0, lineGross - lineDisc);
      const showQuick = isMeasureUnit(c.unit) || (p && isMeasureUnit(p.baseUnit) && !c.usePack);
      const quickBar = showQuick
        ? `<div class="mt-1 flex flex-wrap items-center gap-1 text-[10px]" dir="ltr">
            <span class="text-[var(--muted-foreground)]" dir="rtl">سريع:</span>
            <button type="button" onclick="setCartQuickQty(${idx},0.5)" class="px-1.5 py-0.5 rounded border border-[var(--border)] bg-[var(--background)] hover:border-[var(--primary)] font-bold cursor-pointer">0.5</button>
            <button type="button" onclick="setCartQuickQty(${idx},1)" class="px-1.5 py-0.5 rounded border border-[var(--border)] bg-[var(--background)] hover:border-[var(--primary)] font-bold cursor-pointer">1</button>
            <button type="button" onclick="setCartQuickAmount(${idx},5)" class="px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-[var(--success)] hover:border-emerald-500 font-bold cursor-pointer">5 DH</button>
            <button type="button" onclick="setCartQuickAmount(${idx},10)" class="px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-[var(--success)] hover:border-emerald-500 font-bold cursor-pointer">10 DH</button>
            <button type="button" onclick="setCartQuickAmount(${idx},20)" class="px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-[var(--success)] hover:border-emerald-500 font-bold cursor-pointer">20 DH</button>
          </div>`
        : '';
      return `<tr>
        <td class="p-2 text-[var(--muted-foreground)]">${idx + 1}</td>
        <td class="p-2 font-medium">${escapeHtml(c.name)}${c.isCustom?' <span class="text-[10px] px-1 rounded border border-[var(--border)]">حر</span>':''}${quickBar}</td>
        <td class="p-1.5 text-center">${unitCell}</td>
        <td class="p-1.5 text-center"><div class="inline-flex items-center gap-0.5"><button type="button" onclick="stepCartQty(${idx},-1)" class="w-5 h-5 rounded border border-[var(--border)] bg-[var(--background)] font-bold cursor-pointer">−</button><input type="number" min="0.01" step="any" dir="ltr" value="${c.qty}" onchange="updateCartItem(${idx},'qty',this.value)" class="w-16 px-1 py-0.5 rounded border border-[var(--border)] bg-[var(--background)] text-center tabular-nums" /><button type="button" onclick="stepCartQty(${idx},1)" class="w-5 h-5 rounded border border-[var(--border)] bg-[var(--background)] font-bold cursor-pointer">+</button></div></td>
        <td class="p-1.5 text-center"><input type="number" min="0" step="0.01" dir="ltr" value="${c.pu}" onchange="updateCartItem(${idx},'pu',this.value)" class="w-16 px-1 py-1 rounded border border-[var(--border)] bg-[var(--background)] text-center tabular-nums" /></td>
        <td class="p-1.5 text-center"><input type="number" min="0" step="0.01" dir="ltr" value="${lineDisc}" onchange="updateCartItem(${idx},'discount',this.value)" class="w-14 px-1 py-1 rounded border border-[var(--border)] bg-[var(--background)] text-center tabular-nums" /></td>
        <td class="p-2 text-end font-semibold tabular-nums" dir="ltr">${fmt(lineNet)}</td>
        <td class="p-2 text-center"><button type="button" onclick="removeCartItem(${idx})" class="text-[var(--error)] cursor-pointer">✕</button></td>
      </tr>`;
    }).join('');
  }
  const { subtotal, discount, tva, total } = calcCartTotals();
  document.getElementById('cart-subtotal').textContent = `${fmt(subtotal)} DH`;
  document.getElementById('cart-discount-line').classList.toggle('hidden', discount <= 0);
  document.getElementById('cart-discount-val').textContent = `-${fmt(discount)} DH`;
  document.getElementById('cart-tva-line').classList.toggle('hidden', tva <= 0);
  document.getElementById('cart-tva-val').textContent = `+${fmt(tva)} DH`;
  document.getElementById('cart-total').textContent = `${fmt(total)} DH`;
  if (typeof updateMobileCartBar === 'function') updateMobileCartBar();
}

function getClientCurrentDebt(name) {
  return FinanceService.calcClientCurrentDebt(state.sales, state.avoirs, name);
}

function finalizeSale(skipLimitWarn = false) {
  if (saleInFlight) return;
  if (cart.length === 0) { showToast('السلة فارغة!'); return; }
  const allowNeg = canAllowNegative();
  const stockCheck = InventoryService.validateSaleStock(cart, state.products, allowNeg);
  if (!stockCheck.ok) { showToast(stockCheck.error); return; }
  const { discount, tvaRate, total } = calcCartTotals();
  const status = document.getElementById('sale-status').value, mode = document.getElementById('sale-mode').value;
  const client = (document.getElementById('sale-client').value || 'CLIENT DIVERS').trim();
  let paidAmount = total;
  if (status === 'unpaid' || mode === 'Crédit') paidAmount = 0;
  if (status === 'partial') paidAmount = Math.min(total, Math.max(0, parseFloat(document.getElementById('sale-paid-amount').value) || 0));
  const newDebt = Math.max(0, total - paidAmount);
  const limit = Number((state.customerLimits || {})[client] || 0);
  if (!skipLimitWarn && limit > 0 && newDebt > 0) {
    const projected = getClientCurrentDebt(client) + newDebt;
    if (projected > limit + 0.01) {
      askConfirm('⚠ تجاوز سقف الكريدي', `الزبون "${client}" عندو سقف كريدي ${fmt(limit)} DH.
الرصيد بعد هاد البون غادي يوصل لـ ${fmt(projected)} DH.
واش متأكد باغي تكمل البيع؟`, () => finalizeSale(true));
      return;
    }
  }
  saleInFlight = true;
  const btn = document.getElementById('btn-save-sale');
  if (btn) btn.disabled = true;
  try {
    const finalStatus = paidAmount >= total - 0.01 ? 'paid' : (paidAmount > 0 ? 'partial' : 'unpaid');
    const today = todayStr(), blNumber = `BL N°${state.nextBlNumber}`;
    const clientOpId = genUuid();
    if (state.sales.some(s => s.clientOpId === clientOpId)) {
      showToast('تم منع تكرار الفاتورة');
      return;
    }
    const sale = {
      id: 's' + Date.now(), clientOpId, blNumber, date: today, echeance: document.getElementById('sale-echeance').value || today,
      storeId: activeStoreId(), warehouseId: activeWhId(),
      client, commercial: (document.getElementById('sale-commercial').value || state.settings.commercial).trim(),
      mode, ref: document.getElementById('sale-ref').value.trim(), discount, tvaRate,
      status: finalStatus, paidAmount, total, priceTier, user: currentUser.name,
      payments: paidAmount > 0 ? [{ date: today, amount: paidAmount, mode: mode === 'Crédit' ? 'Espèces' : mode, user: currentUser.name }] : [],
      items: cart.map(c => ({ productId: c.productId, name: c.name, qty: c.qty, baseQty: c.baseQty, unit: c.unit, pu: c.pu, pa: c.pa, discount: Math.min(c.qty * c.pu, Math.max(0, Number(c.discount) || 0)), isCustom: c.isCustom }))
    };
    cart.forEach(c => {
      if (!c.isCustom) {
        const p = state.products.find(x => x.id === c.productId);
        if (p) {
          const { oldQty: oldQ, newQty } = WarehouseService.adjustStockBy(state, p.id, -c.baseQty, sale.warehouseId);
          logMovement('OUT', p.name, -c.baseQty, blNumber, { productId: p.id, oldQty: oldQ, newQty, reason: 'بيع', storeId: sale.storeId, warehouseId: sale.warehouseId });
        }
      }
    });
    state.nextBlNumber += 1; state.sales.unshift(sale);
    logAudit('بيع جديد', `${blNumber} — ${client} — ${fmt(total)} DH (${mode})`);
    saveState();
    queueSaleForCloudSync(sale, allowNeg);
    cart = []; document.getElementById('sale-client').value = ''; document.getElementById('sale-ref').value = '';
    document.getElementById('sale-discount').value = 0; document.getElementById('sale-tva').checked = false;
    document.getElementById('sale-allow-negative').checked = false;
    renderAll(); openBonModal(sale.id);
    showToast(`تم تسجيل ${blNumber} وتحديث المخزن`);
  } finally {
    setTimeout(() => { saleInFlight = false; if (btn) btn.disabled = false; }, 350);
  }
}

// --- DEVIS ---
function saveAsDevis() {
  if (cart.length === 0) { showToast('السلة فارغة!'); return; }
  const { discount, tvaRate, total } = calcCartTotals();
  const validityDays = Math.max(1, parseInt(document.getElementById('devis-validity').value, 10) || 15);
  const validDate = new Date(Date.now() + validityDays * 86400000).toISOString().slice(0, 10);
  const client = (document.getElementById('sale-client').value || 'CLIENT DIVERS').trim();
  const commercial = (document.getElementById('sale-commercial').value || state.settings.commercial).trim();
  const ref = document.getElementById('sale-ref').value.trim();
  let targetId = '';
  if (editingDevisId) {
    const dv = state.devis.find(x => x.id === editingDevisId);
    if (dv) { Object.assign(dv, { client, commercial, ref, discount, tvaRate, validityDays, echeance: validDate, total, items: cart.map(c => ({ ...c })) }); targetId = dv.id; }
  } else {
    const dv = { id: 'dv' + Date.now(), number: `DEV-${state.nextDevisNumber++}`, date: todayStr(), echeance: validDate, validityDays, client, commercial, ref, discount, tvaRate, total, status: 'pending', convertedBlNumber: '', items: cart.map(c => ({ ...c })) };
    state.devis.unshift(dv); targetId = dv.id;
  }
  saveState(); cart = []; editingDevisId = null; document.getElementById('sale-client').value = ''; document.getElementById('sale-ref').value = '';
  document.getElementById('sale-discount').value = 0; document.getElementById('sale-tva').checked = false;
  setBuilderMode('bon'); renderAll(); switchTab('devis');
  if (targetId) openDevisPrint(targetId);
  showToast('تم حفظ عرض الثمن (Devis)');
}
function editDevis(id) {
  const d = state.devis.find(x => x.id === id); if (!d) return;
  editingDevisId = d.id; cart = d.items.map(i => ({ ...i }));
  document.getElementById('sale-client').value = d.client || '';
  document.getElementById('sale-commercial').value = d.commercial || state.settings.commercial;
  document.getElementById('sale-ref').value = d.ref || '';
  document.getElementById('sale-discount').value = d.discount || 0;
  document.getElementById('sale-tva').checked = (d.tvaRate || 0) > 0;
  document.getElementById('devis-validity').value = d.validityDays || 15;
  setBuilderMode('devis'); switchTab('sales');
}
function renderDevis() {
  const tbody = document.getElementById('devis-tbody');
  if (state.devis.length === 0) { tbody.innerHTML = `<tr><td colspan="7" class="p-4 text-center text-[var(--muted-foreground)]">لا توجد عروض أثمنة بعد</td></tr>`; return; }
  tbody.innerHTML = state.devis.map(d => `<tr>
    <td class="p-2 font-bold">${escapeHtml(d.number)}</td><td class="p-2">${fmtDate(d.date)}</td><td class="p-2 font-medium">${escapeHtml(d.client)}</td>
    <td class="p-2 text-center">${d.items.length}</td><td class="p-2 text-end font-bold tabular-nums">${fmt(d.total)} DH</td>
    <td class="p-2 text-center">${d.status==='converted'?`<span class="px-2 py-0.5 rounded bg-emerald-500/15 text-[var(--success)] font-semibold">${escapeHtml(d.convertedBlNumber||'تحول لبون')}</span>`:'<span class="px-2 py-0.5 rounded bg-amber-500/15 text-[var(--warning)] font-semibold">في الانتظار</span>'}</td>
    <td class="p-2 text-end space-x-1 space-x-reverse whitespace-nowrap">
      <button type="button" onclick="openDevisPrint('${escapeHtml(d.id)}')" class="px-2 py-1 rounded border border-[var(--border)] cursor-pointer" title="طباعة">🖨</button>
      <button type="button" onclick="shareDevisWhatsApp('${escapeHtml(d.id)}')" class="px-2 py-1 rounded border border-emerald-500/40 text-emerald-700 font-semibold cursor-pointer" title="مشاركة Devis عبر WhatsApp">📲</button>
      ${d.status!=='converted'?`<button type="button" onclick="editDevis('${escapeHtml(d.id)}')" class="px-2 py-1 rounded border border-[var(--border)] cursor-pointer">تعديل</button><button type="button" onclick="convertDevisToSale('${escapeHtml(d.id)}')" class="px-2 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer">تحويل لبون</button>`:''}
      ${isAdmin()?`<button type="button" onclick="askDeleteDevis('${escapeHtml(d.id)}')" class="px-2 py-1 rounded text-[var(--error)] cursor-pointer">✕</button>`:''}
    </td></tr>`).join('');
}
function shareDevisWhatsApp(id) {
  const d = state.devis.find(x => x.id === id); if (!d) return;
  lastPrintedDoc = { doc: d, type: 'DEVIS' };
  shareCurrentDocWhatsApp();
}
function askDeleteDevis(id) {
  askConfirm('حذف Devis', 'واش متأكد بغيتي تمسح عرض الثمن؟', () => { state.devis = state.devis.filter(x => x.id !== id); saveState(); renderDevis(); });
}
function convertDevisToSale(id) {
  const d = state.devis.find(x => x.id === id); if (!d || d.status === 'converted') return;
  document.getElementById('conv-devis-id').value = d.id;
  document.getElementById('conv-devis-title').textContent = `تحويل ${d.number} إلى Bon de Sortie`;
  document.getElementById('conv-mode').value = 'Espèces'; document.getElementById('conv-status').value = 'paid';
  const warnings = [];
  d.items.forEach(c => { if (!c.isCustom) { const p = state.products.find(x => x.id === c.productId); const need = c.baseQty ?? c.qty; if (p && need > p.stock) warnings.push(`• ${escapeHtml(c.name)}: مطلوب ${fmtQty(need)} / متوفر ${fmtQty(p.stock)}`); } });
  const w = document.getElementById('conv-stock-warning');
  if (warnings.length) { w.innerHTML = `<div class="font-bold">⚠ تنبيه نقص في المخزن:</div>` + warnings.map(x => `<div>${x}</div>`).join(''); w.classList.remove('hidden'); }
  else w.classList.add('hidden');
  document.getElementById('convert-devis-modal').classList.remove('hidden');
}
let devisConvertInFlight = false;
function confirmConvertDevis() {
  if (devisConvertInFlight) return;
  const d = state.devis.find(x => x.id === document.getElementById('conv-devis-id').value);
  if (!d || d.status === 'converted') return;
  const saleItems = d.items.map(i => {
    let pa = Number(i.pa || 0);
    if (!i.isCustom) {
      const p = state.products.find(x => x.id === i.productId);
      if (p) {
        const mult = i.usePack && p.packSize > 1 ? Number(p.packSize) : 1;
        pa = Math.round(Number(p.pa || 0) * mult * 1000) / 1000;
      }
    }
    return { baseQty: i.baseQty ?? i.qty, unit: i.unit || 'pcs', ...i, pa };
  });
  const stockCheck = InventoryService.validateDevisConversionStock(saleItems, state.products, canAllowNegative());
  if (!stockCheck.ok) { showToast(stockCheck.error); return; }

  devisConvertInFlight = true;
  try {
    const mode = document.getElementById('conv-mode').value, isPaid = document.getElementById('conv-status').value === 'paid' && mode !== 'Crédit';
    const today = todayStr(), blNumber = `BL N°${state.nextBlNumber++}`;
    const sale = {
      id: 's' + Date.now(), clientOpId: genUuid(), blNumber, date: today, echeance: today, client: d.client, commercial: d.commercial,
      storeId: activeStoreId(), warehouseId: activeWhId(),
      mode, ref: d.number, discount: d.discount || 0, tvaRate: d.tvaRate || 0,
      status: isPaid ? 'paid' : 'unpaid', paidAmount: isPaid ? d.total : 0, total: d.total, user: currentUser.name,
      payments: isPaid ? [{ date: today, amount: d.total, mode, user: currentUser.name }] : [],
      items: saleItems
    };
    saleItems.forEach(c => {
      if (!c.isCustom) {
        const p = state.products.find(x => x.id === c.productId);
        if (p) {
          const requested = Number(c.baseQty ?? c.qty);
          const { oldQty: oldQ, newQty } = WarehouseService.adjustStockBy(state, p.id, -requested, sale.warehouseId);
          logMovement('OUT', p.name, -requested, blNumber, { productId: p.id, oldQty: oldQ, newQty, reason: `تحويل ${d.number}`, storeId: sale.storeId, warehouseId: sale.warehouseId });
        }
      }
    });
    d.status = 'converted'; d.convertedBlNumber = blNumber;
    state.sales.unshift(sale);
    logAudit('تحويل Devis إلى بيع', `${d.number} → ${blNumber} — ${d.client} — ${fmt(d.total)} DH`);
    saveState();
    queueSaleForCloudSync(sale, canAllowNegative());
    document.getElementById('convert-devis-modal').classList.add('hidden');
    renderAll(); openBonModal(sale.id); showToast(`تم تحويل ${d.number} إلى ${blNumber}`);
  } finally {
    setTimeout(() => { devisConvertInFlight = false; }, 350);
  }
}

// --- SALES HISTORY & IMMUTABLE AVOIRS ---
function renderSalesHistory() {
  const q = (document.getElementById('sales-search').value || '').toLowerCase(), st = document.getElementById('sales-status-filter').value;
  const storeScope = (document.getElementById('sales-store-filter')?.value || 'ALL');
  const maxRetDays = parseInt(state.settings.returnDays, 10) || 15;
  const list = state.sales.filter(s => {
    if (storeScope !== 'ALL' && s.storeId && s.storeId !== storeScope) return false;
    const net = getSaleNetTotal(s), rem = Math.max(0, net - (s.paidAmount || 0));
    const stCalc = rem <= 0.01 ? 'paid' : (s.paidAmount > 0 ? 'partial' : 'unpaid');
    return (!st || stCalc === st) && (s.blNumber.toLowerCase().includes(q) || (s.client||'').toLowerCase().includes(q));
  });
  document.getElementById('sales-history-tbody').innerHTML = list.map(s => {
    const ret = getSaleReturnedTotal(s.id), net = Math.max(0, s.total - ret), rem = Math.max(0, net - (s.paidAmount || 0));
    const age = daysSince(s.date);
    const badge = rem <= 0.01 ? '<span class="px-2 py-0.5 rounded bg-emerald-500/15 text-[var(--success)] font-semibold">Payé</span>' : `<span class="px-2 py-0.5 rounded bg-amber-500/15 text-[var(--warning)] font-semibold tabular-nums">${fmt(rem)} DH</span>`;
    return `<tr>
      <td class="p-2 font-bold">${escapeHtml(s.blNumber)}${ret>0?` <span class="text-[10px] px-1 rounded bg-amber-500/15 text-[var(--warning)]">Avoir</span>`:''}</td>
      <td class="p-2">${fmtDate(s.date)}</td><td class="p-2 font-medium">${escapeHtml(s.client)}</td><td class="p-2">${escapeHtml(s.mode)}</td>
      <td class="p-2 text-end font-bold tabular-nums">${fmt(net)} DH${ret>0?`<div class="text-[10px] line-through text-[var(--muted-foreground)]">${fmt(s.total)}</div>`:''}</td>
      <td class="p-2 text-center">${badge}</td>
      <td class="p-2 text-center tabular-nums ${age<=maxRetDays?'text-[var(--success)]':'text-[var(--muted-foreground)]'}">${age<=maxRetDays?`${maxRetDays-age}j`:`${age}j`}</td>
      <td class="p-2 text-end space-x-1 space-x-reverse whitespace-nowrap">
        <button type="button" onclick="openBonModal('${escapeHtml(s.id)}')" class="px-2 py-1 rounded border border-[var(--border)] cursor-pointer">🖨</button>
        ${rem>0.01?`<button type="button" onclick="openPaymentModal('sale','${escapeHtml(s.id)}')" class="px-2 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] cursor-pointer">دفعة</button>`:''}
        <button type="button" onclick="openReturnModal('${escapeHtml(s.id)}')" class="px-2 py-1 rounded border border-[var(--border)] text-[var(--warning)] cursor-pointer" title="Avoir">↩</button>
      </td></tr>`;
  }).join('');
}

function openReturnModal(saleId) {
  const s = state.sales.find(x => x.id === saleId); if (!s) return;
  document.getElementById('ret-sale-id').value = s.id;
  const refundSel = document.getElementById('ret-refund-mode');
  if (refundSel) refundSel.value = (s.paidAmount || 0) > 0 ? (s.mode === 'Chèque' || s.mode === 'Virement' ? s.mode : 'Espèces') : 'none';
  const age = daysSince(s.date), maxRetDays = parseInt(state.settings.returnDays, 10) || 15;
  const warn = document.getElementById('ret-sale-warning');
  warn.className = age > maxRetDays ? 'text-xs p-2 rounded-lg bg-red-500/15 text-[var(--error)] font-medium' : 'text-xs p-2 rounded-lg bg-emerald-500/15 text-[var(--success)] font-medium';
  warn.textContent = age > maxRetDays ? `⚠ فاتت ${age} يوم (الحد: ${maxRetDays} يوم). الأرشيف الأصلي يبقى محفوظاً.` : `✓ داخل مدة الإرجاع (${age}/${maxRetDays} يوم).`;
  document.getElementById('ret-items-tbody').innerHTML = s.items.map((item, idx) => {
    const already = getSaleReturnedQtyForProduct(s.id, idx, item.productId, item.name);
    const avail = Math.max(0, fmtQty((item.baseQty ?? item.qty) - already));
    return `<tr>
      <td class="p-2 font-medium">${escapeHtml(item.name)}</td>
      <td class="p-2 text-center tabular-nums">${avail}</td>
      <td class="p-1.5 text-center"><input type="number" min="0" max="${avail}" step="any" value="0" data-idx="${idx}" data-avail="${avail}" class="ret-qty-input w-20 px-1.5 py-1 rounded border border-[var(--border)] bg-[var(--background)] text-center tabular-nums" /></td>
    </tr>`;
  }).join('');
  document.getElementById('return-modal').classList.remove('hidden');
}
function closeReturnModal() { document.getElementById('return-modal').classList.add('hidden'); }
function confirmReturn() {
  const s = state.sales.find(x => x.id === document.getElementById('ret-sale-id').value); if (!s) return;
  const reason = (document.getElementById('ret-reason').value || 'إرجاع سلعة').trim();
  const refundModeEl = document.getElementById('ret-refund-mode');
  const refundMode = refundModeEl ? refundModeEl.value : 'none';
  const returnedItems = [];
  let totalRetHT = 0;
  document.querySelectorAll('.ret-qty-input').forEach(inp => {
    const idx = parseInt(inp.getAttribute('data-idx'), 10);
    const avail = parseFloat(inp.getAttribute('data-avail')) || 0;
    const rBaseQty = Math.min(avail, Math.max(0, parseFloat(inp.value) || 0));
    if (rBaseQty > 0) {
      const item = s.items[idx];
      const baseDiv = Number(item.baseQty || item.qty) || 1;
      const unitPu = Math.max(0, Number(item.qty) * Number(item.pu) - Number(item.discount || 0)) / baseDiv;
      const unitPa = (Number(item.qty) * Number(item.pa || 0)) / baseDiv;
      returnedItems.push({ lineIdx: idx, productId: item.productId, name: item.name, qty: rBaseQty, baseQty: rBaseQty, unit: item.unit || 'pcs', pu: unitPu, pa: unitPa });
      totalRetHT += rBaseQty * unitPu;
    }
  });
  if (returnedItems.length === 0) { closeReturnModal(); return; }
  const saleGrossHT = s.items.reduce((sum, i) => sum + Math.max(0, Number(i.qty) * Number(i.pu) - Number(i.discount || 0)), 0);
  const discountShare = saleGrossHT > 0 ? Math.min(totalRetHT, (totalRetHT / saleGrossHT) * Number(s.discount || 0)) : 0;
  const netRetHT = Math.max(0, totalRetHT - discountShare);
  const finalRet = s.tvaRate ? netRetHT * (1 + s.tvaRate / 100) : netRetHT;

  const doCreateAvoir = () => {
    const avNum = `AV-${state.nextAvoirNumber++}`;
    const prevNet = getSaleNetTotal(s);
    const newNet = Math.max(0, prevNet - finalRet);
    let refundAmt = 0;
    if (refundMode !== 'none') {
      const overpaid = Math.max(0, (s.paidAmount || 0) - newNet);
      refundAmt = Math.min(overpaid, s.paidAmount || 0);
      if (refundAmt > 0.005) {
        s.payments = s.payments || [];
        s.payments.push({ date: todayStr(), amount: -refundAmt, mode: refundMode, user: currentUser.name, note: `استرداد ${avNum}` });
        s.paidAmount = Math.max(0, (s.paidAmount || 0) - refundAmt);
      }
    }
    const remAfter = Math.max(0, newNet - (s.paidAmount || 0));
    s.status = remAfter <= 0.01 ? 'paid' : ((s.paidAmount || 0) > 0 ? 'partial' : 'unpaid');
    const retStoreId = s.storeId || activeStoreId();
    const retWhId = s.warehouseId || activeWhId();
    const avoir = {
      id: 'av' + Date.now(), number: avNum, saleId: s.id, blNumber: s.blNumber, date: todayStr(),
      storeId: retStoreId, warehouseId: retWhId,
      client: s.client, commercial: s.commercial, reason, user: currentUser.name,
      discountShare: Math.round(discountShare * 100) / 100,
      refundAmount: Math.round(refundAmt * 100) / 100,
      refundMode: refundAmt > 0 ? refundMode : 'none',
      total: Math.round(finalRet * 100) / 100,
      items: returnedItems
    };
    returnedItems.forEach(i => {
      const p = state.products.find(x => x.id === i.productId);
      if (p) {
        const { oldQty: oldQ, newQty } = WarehouseService.adjustStockBy(state, p.id, i.baseQty, retWhId);
        logMovement('RET', p.name, i.baseQty, `${avNum} (${s.blNumber}) - ${reason}`, { productId: p.id, oldQty: oldQ, newQty, reason, storeId: retStoreId, warehouseId: retWhId });
      }
    });
    state.avoirs.unshift(avoir); logAudit('سند إرجاع Avoir', `${avNum} على ${s.blNumber} — ${fmt(finalRet)} DH (${reason})`); saveState(); closeReturnModal(); renderAll(); openAvoirPrint(avoir.id);
    showToast(`تم إنشاء ${avNum} (${fmt(finalRet)} DH)${refundAmt>0?` ورد ${fmt(refundAmt)} DH من الصندوق`:''}`);
  };
  const refundNote = refundMode !== 'none' ? `\nسيتم خصم أي مبلغ فائض من الصندوق (${refundMode}).` : '';
  askConfirm('تأكيد إنشاء Avoir', `صافي الإرجاع (بعد احتساب التخفيض إن وجد): ${fmt(finalRet)} DH.${refundNote}\nالبون الأصلي ${s.blNumber} سيبقى محفوظاً.`, doCreateAvoir);
}
function openAvoirsModal() {
  document.getElementById('avoirs-tbody').innerHTML = state.avoirs.length === 0
    ? `<tr><td colspan="6" class="p-4 text-center text-[var(--muted-foreground)]">لا توجد سندات إرجاع (Avoirs) بعد</td></tr>`
    : state.avoirs.map(a => `<tr><td class="p-2 font-bold">${escapeHtml(a.number)}</td><td class="p-2">${escapeHtml(a.blNumber)}</td><td class="p-2">${fmtDate(a.date)}</td><td class="p-2">${escapeHtml(a.reason)} <span class="text-[var(--muted-foreground)]">(${escapeHtml(a.user)})</span></td><td class="p-2 text-end font-bold tabular-nums text-[var(--warning)]">${fmt(a.total)} DH</td><td class="p-2 text-end"><button type="button" onclick="openAvoirPrint('${escapeHtml(a.id)}')" class="px-2 py-1 rounded border border-[var(--border)] cursor-pointer">🖨</button></td></tr>`).join('');
  document.getElementById('avoirs-modal').classList.remove('hidden');
}

// --- PAYMENTS (Sales & Purchases) ---
function openPaymentModal(kind, id) {
  document.getElementById('pay-kind').value = kind;
  document.getElementById('pay-target-id').value = id;
  const rec = kind === 'purchase' ? state.purchases.find(x => x.id === id) : state.sales.find(x => x.id === id);
  if (!rec) return;
  const total = kind === 'purchase' ? rec.total : getSaleNetTotal(rec);
  const rem = Math.max(0, total - (rec.paidAmount || 0));
  document.getElementById('pay-modal-title').textContent = kind === 'purchase' ? `دفعة للمورد (${rec.ref})` : `دفعة على ${rec.blNumber}`;
  document.getElementById('pay-modal-info').innerHTML = `<div class="flex justify-between"><span>${kind==='purchase'?'المورد':'الزبون'}: <b>${escapeHtml(rec.supplier||rec.client)}</b></span><span>المجموع: <b>${fmt(total)} DH</b></span></div><div class="flex justify-between mt-1"><span>المدفوع: <b>${fmt(rec.paidAmount||0)} DH</b></span><span class="text-[var(--warning)]">الباقي: <b>${fmt(rem)} DH</b></span></div>`;
  document.getElementById('pay-amount').value = rem.toFixed(2);
  document.getElementById('pay-history-list').innerHTML = (rec.payments||[]).length === 0 ? '' : `<div class="font-semibold text-[var(--muted-foreground)] pt-1">الدفعات السابقة:</div>` + rec.payments.map((p, idx) => `<div class="flex items-center justify-between gap-2 p-1.5 rounded bg-[var(--background)] border border-[var(--border)]"><span>${fmtDate(p.date)} • ${escapeHtml(p.mode)} (${escapeHtml(p.user||'')})</span><div class="flex items-center gap-2"><span class="font-bold tabular-nums" dir="ltr">${fmt(p.amount)} DH</span>${p.amount>0?`<button type="button" onclick="openPaymentReceipt('${kind}','${escapeHtml(rec.id)}',${idx})" class="px-1.5 py-0.5 rounded border border-[var(--border)] text-[10px] cursor-pointer">🖨 وصل</button>`:''}</div></div>`).join('');
  document.getElementById('payment-modal').classList.remove('hidden');
}
function closePaymentModal() { document.getElementById('payment-modal').classList.add('hidden'); }
function submitVersement() {
  const kind = document.getElementById('pay-kind').value, id = document.getElementById('pay-target-id').value;
  const rec = kind === 'purchase' ? state.purchases.find(x => x.id === id) : state.sales.find(x => x.id === id);
  if (!rec) return;
  const amt = parseFloat(document.getElementById('pay-amount').value) || 0;
  if (amt <= 0) { showToast('أدخل مبلغاً صحيحاً'); return; }
  const total = kind === 'purchase' ? rec.total : getSaleNetTotal(rec);
  const rem = Math.max(0, total - (rec.paidAmount || 0));
  const doPay = () => {
    const mode = document.getElementById('pay-mode').value;
    rec.payments = rec.payments || [];
    rec.payments.push({ date: todayStr(), amount: amt, mode, user: currentUser.name });
    rec.paidAmount = (rec.paidAmount || 0) + amt;
    rec.status = rec.paidAmount >= total - 0.01 ? 'paid' : 'partial';
    const pIdx = rec.payments.length - 1;
    logAudit(kind==='purchase'?'دفعة مورد':'دفعة زبون', `${rec.blNumber||rec.ref} — ${fmt(amt)} DH (${mode})`);
    saveState(); closePaymentModal(); renderAll(); openPaymentReceipt(kind, rec.id, pIdx); showToast('تم تسجيل الدفعة بنجاح');
  };
  if (amt > rem + 0.01) { askConfirm('تنبيه مبلغ أكبر من الباقي', `المبلغ (${fmt(amt)} DH) أكبر من الباقي (${fmt(rem)} DH). واش متأكد؟`, doPay); return; }
  doPay();
}

// --- STOCK & INVENTAIRE ---
function renderStockTable() {
  const whCount = WarehouseService.listWarehouses(state).length;
  const viewWh = stockViewFilter === 'ALL' ? 'ALL' : activeWhId();
  const qtyFor = (p) => viewWh === 'ALL' ? WarehouseService.getTotalStock(state, p.id) : WarehouseService.getStock(state, p.id, viewWh);
  const q = (document.getElementById('stock-search').value || '').trim();
  const cat = document.getElementById('stock-cat-filter').value, al = document.getElementById('stock-alert-filter').value;
  const list = state.products.filter(p => {
    const pq = qtyFor(p);
    if (cat && p.category !== cat) return false;
    if (al === 'low' && (pq <= 0 || pq > p.min)) return false;
    if (al === 'out' && pq > 0) return false;
    if (al === 'expiry' && (!p.expiryDate || daysUntil(p.expiryDate) > 30)) return false;
    return productMatchesSmartQuery(p, q);
  });
  const rep = WarehouseService.computeInventoryReport(state, viewWh);
  const whLabel = viewWh === 'ALL' ? 'جميع المخازن' : ((WarehouseService.getActiveWarehouse(state) || {}).name || '');
  document.getElementById('stock-summary-line').textContent = isAdmin()
    ? `${whLabel}: ${rep.totalSkus} سلعة (${fmtQty(rep.totalUnits)} وحدة) • قيمة الشراء: ${fmt(rep.costValue)} DH • قيمة البيع: ${fmt(rep.retailValue)} DH`
    : `${whLabel}: ${rep.totalSkus} سلعة بالمخزن`;

  document.getElementById('stock-tbody').innerHTML = list.map(p => {
    const pq = qtyFor(p);
    const totalQ = whCount > 1 ? WarehouseService.getTotalStock(state, p.id) : pq;
    const totalTag = (whCount > 1 && viewWh !== 'ALL') ? `<div class="text-[9px] text-[var(--muted-foreground)] mt-0.5">المجموع: ${fmtQty(totalQ)}</div>` : '';
    const expDays = p.expiryDate ? daysUntil(p.expiryDate) : 999;
    const expHtml = !p.expiryDate ? '—' : `<span class="${expDays<0?'text-[var(--error)] font-bold':expDays<=30?'text-[var(--warning)] font-bold':''}">${fmtDate(p.expiryDate)}</span>`;
    const unitLabel = p.packUnit && p.packSize > 1 ? ` <span class="text-[10px] text-[var(--muted-foreground)]">(${escapeHtml(p.packUnit)}=${p.packSize}${escapeHtml(p.baseUnit||'pcs')})</span>` : ` <span class="text-[10px] text-[var(--muted-foreground)]">(${escapeHtml(p.baseUnit||'pcs')})</span>`;
    return `<tr>
      <td class="p-2 font-mono text-[11px] text-[var(--muted-foreground)]">${escapeHtml(p.ref)}${p.barcode?`<div class="text-[10px]">${escapeHtml(p.barcode)}</div>`:''}</td>
      <td class="p-2 font-semibold"><div class="flex items-center gap-2">${p.image
        ? `<button type="button" onclick="openImagePreviewModal('${escapeHtml(p.id)}')" title="تكبير الصورة" class="w-9 h-9 rounded-lg overflow-hidden border border-[var(--border)] bg-white shrink-0 cursor-pointer hover:opacity-90"><img src="${escapeHtml(p.image)}" alt="" class="w-full h-full object-cover" /></button>`
        : `<div class="w-9 h-9 rounded-lg border border-[var(--border)] bg-[var(--background)] flex items-center justify-center text-xs text-[var(--muted-foreground)] shrink-0">📦</div>`}<div class="min-w-0">${escapeHtml(p.name)}${unitLabel}</div></div></td>
      <td class="p-2">${escapeHtml(p.category)}${p.location?`<div class="text-[10px] text-[var(--muted-foreground)]">📍 ${escapeHtml(p.location)}</div>`:""}</td>
      <td class="p-2 text-end tabular-nums ${isAdmin()?'':'hidden'}">${fmt(p.pa)}</td>
      <td class="p-2 text-end tabular-nums font-semibold">${fmt(p.pu)}</td>
      <td class="p-2 text-center"><span class="px-2 py-0.5 rounded font-bold tabular-nums ${pq<=0?'bg-red-500/15 text-[var(--error)]':pq<=p.min?'bg-amber-500/15 text-[var(--warning)]':'bg-emerald-500/15 text-[var(--success)]'}">${fmtQty(pq)}</span>${totalTag}</td>
      <td class="p-2 text-center">${expHtml}</td>
      <td class="p-2 text-end space-x-1 space-x-reverse whitespace-nowrap">
        ${isAdmin()?`<button type="button" onclick="openDegroupModal('${escapeHtml(p.id)}')" class="px-1.5 py-1 rounded border border-blue-500/40 text-[var(--primary)] font-semibold cursor-pointer" title="تفكيك/تحويل من الجملة للتقسيط">⇆ تفكيك</button><button type="button" onclick="openLabelsModal('${escapeHtml(p.id)}')" class="px-1.5 py-1 rounded border border-[var(--border)] cursor-pointer" title="ملصق باركود">🏷</button><button type="button" onclick="openLossModal('${escapeHtml(p.id)}')" class="px-2 py-1 rounded border border-red-500/30 text-[var(--error)] cursor-pointer" title="تالف / استعمال داخلي">تالف</button><button type="button" onclick="openInventaireModal('${escapeHtml(p.id)}')" class="px-2 py-1 rounded border border-[var(--border)] text-[var(--link)] cursor-pointer">جرد</button><button type="button" onclick="openProductModal('${escapeHtml(p.id)}')" class="px-2 py-1 rounded border border-[var(--border)] cursor-pointer">تعديل</button><button type="button" onclick="askDeleteProduct('${escapeHtml(p.id)}')" class="px-2 py-1 rounded text-[var(--error)] cursor-pointer">حذف</button>`:'<span class="text-[var(--muted-foreground)]">عرض فقط</span>'}
      </td></tr>`;
  }).join('');
}
function openInventaireModal(id) {
  if (!isAdmin()) { showToast('الجرد خاص بالأدمين فقط'); return; }
  const p = state.products.find(x => x.id === id); if (!p) return;
  document.getElementById('inv-product-id').value = p.id;
  document.getElementById('inv-product-info').innerHTML = `<div><b>${escapeHtml(p.name)}</b></div><div class="text-[var(--muted-foreground)] mt-0.5">الستوك الحالي فالبرنامج: <b>${fmtQty(p.stock)} ${escapeHtml(p.baseUnit||'pcs')}</b></div>`;
  document.getElementById('inv-new-qty').value = p.stock;
  document.getElementById('inv-note').value = '';
  document.getElementById('inventaire-modal').classList.remove('hidden');
}
function confirmInventaire() {
  const p = state.products.find(x => x.id === document.getElementById('inv-product-id').value); if (!p) return;
  const newQty = Math.max(0, parseFloat(document.getElementById('inv-new-qty').value));
  if (isNaN(newQty)) { showToast('أدخل كمية صحيحة'); return; }
  const oldQ = fmtQty(p.stock);
  const diff = fmtQty(newQty - oldQ);
  const reason = String(document.getElementById('inv-reason').value || '').trim();
  const note = document.getElementById('inv-note').value.trim();
  if (!reason) { showToast('سبب الجرد إجباري'); return; }
  const whId = activeWhId();
  const savedQty = WarehouseService.setStock(state, p.id, newQty, whId);
  const fullReason = `${reason}${note ? ' — ' + note : ''}`;
  logMovement('INV', p.name, diff, `${fullReason} (${oldQ} → ${savedQty})`, { productId: p.id, oldQty: oldQ, newQty: savedQty, reason: fullReason, warehouseId: whId });
  logAudit('جرد مخزن', `${p.name}: ${oldQ} → ${savedQty} (${reason})`);
  saveState(); document.getElementById('inventaire-modal').classList.add('hidden'); renderAll();
  showToast('تم تحديث الجرد وحفظ العملية فالسجل');
}

// --- DEGROUPAGE (Wholesale -> Retail Stock Conversion) ---
function openDegroupModal(sourceId) {
  if (!isAdmin()) { showToast('التفكيك خاص بالأدمين فقط'); return; }
  const src = state.products.find(x => x.id === sourceId); if (!src) return;
  document.getElementById('deg-source-id').value = src.id;
  document.getElementById('deg-source-info').innerHTML = `
    <div class="font-bold">${escapeHtml(src.name)}</div>
    <div class="text-[var(--muted-foreground)] mt-0.5">الستوك الحالي: <b dir="ltr">${fmtQty(src.stock)} ${escapeHtml(src.baseUnit || 'pcs')}</b> • ثمن الشراء (P.A): <b dir="ltr">${fmt(src.pa)} DH</b></div>`;
  const targets = state.products.filter(p => p.id !== src.id);
  const sel = document.getElementById('deg-target-id');
  sel.innerHTML = `<option value="">-- اختر منتوج التقسيط --</option>` + targets.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${fmtQty(p.stock)} ${escapeHtml(p.baseUnit || 'pcs')})</option>`).join('');
  if (src.degroupTargetId && targets.some(p => p.id === src.degroupTargetId)) sel.value = src.degroupTargetId;
  document.getElementById('deg-factor').value = src.degroupFactor > 0 ? src.degroupFactor : (src.packSize > 1 ? src.packSize : 12);
  document.getElementById('deg-qty').value = 1;
  document.getElementById('deg-note').value = '';
  document.getElementById('deg-save-link').checked = true;
  renderDegroupPreview();
  document.getElementById('degroup-modal').classList.remove('hidden');
}
function renderDegroupPreview() {
  const box = document.getElementById('deg-preview'); if (!box) return;
  const src = state.products.find(x => x.id === document.getElementById('deg-source-id').value);
  const tgt = state.products.find(x => x.id === document.getElementById('deg-target-id').value);
  const factor = parseFloat(document.getElementById('deg-factor').value) || 0;
  const qty = parseFloat(document.getElementById('deg-qty').value) || 0;
  if (!src || !tgt || factor <= 0 || qty <= 0) {
    box.innerHTML = '<div class="text-[var(--muted-foreground)]">اختر المنتوج المستهدف والمعامل والكمية للمعاينة.</div>';
    return;
  }
  const addQty = fmtQty(qty * factor);
  const srcAfter = fmtQty(src.stock - qty);
  const tgtAfter = fmtQty(tgt.stock + addQty);
  const unitPaFromSrc = factor > 0 ? (Number(src.pa || 0) / factor) : 0;
  const oldTgtStock = Math.max(0, Number(tgt.stock || 0));
  const newCump = (oldTgtStock + addQty) > 0
    ? Math.round(((oldTgtStock * Number(tgt.pa || 0) + addQty * unitPaFromSrc) / (oldTgtStock + addQty)) * 1000) / 1000
    : Number(tgt.pa || 0);
  const errHtml = srcAfter < 0 ? `<div class="text-[var(--error)] font-bold">⛔ المخزن غير كافٍ! المتوفر فقط: ${fmtQty(src.stock)}</div>` : '';
  box.innerHTML = `${errHtml}
    <div class="flex justify-between"><span>${escapeHtml(src.name)}</span><b class="${srcAfter<0?'text-[var(--error)]':'text-[var(--warning)]'}" dir="ltr">${fmtQty(src.stock)} → ${srcAfter} ${escapeHtml(src.baseUnit||'pcs')}</b></div>
    <div class="flex justify-between"><span>${escapeHtml(tgt.name)}</span><b class="text-[var(--success)]" dir="ltr">${fmtQty(tgt.stock)} → ${tgtAfter} ${escapeHtml(tgt.baseUnit||'pcs')} (+${addQty})</b></div>
    <div class="text-[11px] text-[var(--muted-foreground)] pt-1 border-t border-[var(--border)]">تكلفة الشراء الجديدة (CUMP) لمنتوج التقسيط: <b dir="ltr">${fmt(newCump)} DH</b> (بدل ${fmt(tgt.pa)} DH)</div>`;
}
function confirmDegroup() {
  if (!isAdmin()) { showToast('التفكيك خاص بالأدمين فقط'); return; }
  const src = state.products.find(x => x.id === document.getElementById('deg-source-id').value);
  const tgt = state.products.find(x => x.id === document.getElementById('deg-target-id').value);
  const rawFactor = String(document.getElementById('deg-factor').value ?? '').trim();
  const rawQty = String(document.getElementById('deg-qty').value ?? '').trim();
  const factor = parseFloat(rawFactor);
  const qty = parseFloat(rawQty);
  if (!src) return;
  if (!tgt || tgt.id === src.id) { showToast('اختر منتوج تقسيط مختلف عن منتوج الجملة'); return; }
  if (!Number.isFinite(factor) || factor <= 0) { showToast('أدخل معامل تحويل صحيح أكبر من 0'); return; }
  if (!Number.isFinite(qty) || qty <= 0) { showToast('أدخل كمية صحيحة أكبر من 0'); return; }
  if (qty > Number(src.stock || 0) + 0.0001) {
    showToast(`⛔ ممنوع السالب! المتوفر من "${src.name}" فقط: ${fmtQty(src.stock)}`);
    return;
  }
  const addQty = fmtQty(qty * factor);
  const note = document.getElementById('deg-note').value.trim();
  const saveLink = document.getElementById('deg-save-link').checked;
  const reasonTxt = `تفكيك ${fmtQty(qty)} ${src.baseUnit||'pcs'} من "${src.name}" إلى ${addQty} ${tgt.baseUnit||'pcs'} من "${tgt.name}"${note ? ' — ' + note : ''}`;

  askConfirm('تأكيد تفكيك المخزون', `${reasonTxt}\nواش متأكد؟`, () => {
    const oldSrc = fmtQty(src.stock), oldTgt = Math.max(0, Number(tgt.stock || 0));
    const unitPaFromSrc = Number(src.pa || 0) / factor;
    const newTgtPa = FinanceService.calcCumpCost(oldTgt, tgt.pa, addQty, unitPaFromSrc);
    const whId = activeWhId();
    const srcNew = WarehouseService.setStock(state, src.id, Math.max(0, oldSrc - qty), whId);
    const tgtNew = WarehouseService.setStock(state, tgt.id, oldTgt + addQty, whId);
    tgt.pa = newTgtPa;
    if (saveLink) { src.degroupTargetId = tgt.id; src.degroupFactor = factor; }
    logMovement('CONV', src.name, -fmtQty(qty), `تفكيك → ${tgt.name} (${oldSrc} → ${srcNew})${note ? ' — ' + note : ''}`, { productId: src.id, oldQty: oldSrc, newQty: srcNew, reason: note || 'تفكيك', warehouseId: whId });
    logMovement('CONV', tgt.name, addQty, `تفكيك ← ${src.name} (${fmtQty(oldTgt)} → ${tgtNew}, CUMP: ${fmt(newTgtPa)})${note ? ' — ' + note : ''}`, { productId: tgt.id, oldQty: oldTgt, newQty: tgtNew, reason: note || 'تفكيك', warehouseId: whId });
    logAudit('تفكيك مخزون (Dégroupage)', reasonTxt);
    saveState();
    document.getElementById('degroup-modal').classList.add('hidden');
    renderAll();
    showToast(`تم تفكيك ${fmtQty(qty)} → +${addQty} ${tgt.baseUnit||'pcs'} بنجاح!`);
  });
}
function openMovementsModal(which = 'stock') {
  renderMovementsTab(which);
  document.getElementById('movements-modal').classList.remove('hidden');
}
function renderMovementsTab(which) {
  const isAudit = which === 'audit', isLoss = which === 'losses', isStock = !isAudit && !isLoss;
  const act = 'px-2 py-0.5 rounded text-xs font-bold bg-[var(--primary)] text-[var(--primary-foreground)] cursor-pointer';
  const inact = 'px-2 py-0.5 rounded text-xs font-bold border border-[var(--border)] cursor-pointer';
  document.getElementById('log-tab-stock').className = isStock ? act : inact;
  document.getElementById('log-tab-audit').className = isAudit ? act : inact;
  document.getElementById('log-tab-losses').className = isLoss ? act : inact;
  if (isLoss) {
    const losses = state.losses || [];
    document.getElementById('movements-tbody').innerHTML = losses.length === 0
      ? `<tr><td colspan="6" class="p-4 text-center text-[var(--muted-foreground)]">لا توجد خسائر أو استعمال داخلي مسجل</td></tr>`
      : losses.map(l => `<tr>
        <td class="p-2 whitespace-nowrap" dir="ltr">${fmtDate(l.date)}</td>
        <td class="p-2 font-semibold text-[var(--error)]">${escapeHtml(l.type)}</td>
        <td class="p-2">${escapeHtml(l.name)}</td>
        <td class="p-2 text-center font-bold tabular-nums" dir="ltr">-${fmtQty(l.qty)}</td>
        <td class="p-2 text-[var(--error)] font-bold tabular-nums" dir="ltr">${fmt(l.costTotal)} DH</td>
        <td class="p-2 text-[var(--muted-foreground)]">${escapeHtml(l.reason||'—')} (${escapeHtml(l.user||'')})</td></tr>`).join('');
    return;
  }
  if (isAudit) {
    const logs = state.auditLogs || [];
    document.getElementById('movements-tbody').innerHTML = logs.length === 0
      ? `<tr><td colspan="6" class="p-4 text-center text-[var(--muted-foreground)]">لا توجد عمليات مسجلة بعد</td></tr>`
      : logs.map(a => `<tr>
        <td class="p-2 whitespace-nowrap" dir="ltr">${escapeHtml(a.date)}</td>
        <td class="p-2 font-semibold text-[var(--primary)]" colspan="2">${escapeHtml(a.action)}</td>
        <td class="p-2 text-center">—</td>
        <td class="p-2 text-[var(--muted-foreground)]">${escapeHtml(a.user)}</td>
        <td class="p-2 text-[var(--muted-foreground)]">${escapeHtml(a.detail)}</td></tr>`).join('');
    return;
  }
  const map = { IN: 'شراء +', OUT: 'بيع -', RET: 'إرجاع +', INV: 'جرد', ADJ: 'تعديل', LOSS: 'تالف -', CONV: 'تفكيك ⇆' };
  document.getElementById('movements-tbody').innerHTML = state.movements.length === 0
    ? `<tr><td colspan="6" class="p-4 text-center text-[var(--muted-foreground)]">لا توجد حركات</td></tr>`
    : state.movements.map(m => `<tr>
      <td class="p-2 whitespace-nowrap" dir="ltr">${escapeHtml(m.date)}</td>
      <td class="p-2 font-semibold ${m.type==='OUT'||m.qty<0?'text-[var(--error)]':'text-[var(--success)]'}">${map[m.type]||m.type}</td>
      <td class="p-2">${escapeHtml(m.productName)}</td>
      <td class="p-2 text-center font-bold tabular-nums" dir="ltr">${m.qty>0?'+':''}${m.qty}${m.oldQty!==undefined&&m.newQty!==undefined?`<div class="text-[10px] font-normal text-[var(--muted-foreground)]">${fmtQty(m.oldQty)} → ${fmtQty(m.newQty)}</div>`:''}</td>
      <td class="p-2 text-[var(--muted-foreground)]">${escapeHtml(m.user||'—')}</td>
      <td class="p-2 text-[var(--muted-foreground)]">${escapeHtml(m.ref)}${m.reason&&!String(m.ref||'').includes(m.reason)?` • ${escapeHtml(m.reason)}`:''}</td></tr>`).join('');
}
function updateProductImagePreview(dataUrl) {
  const box = document.getElementById('pm-image-preview');
  const rmBtn = document.getElementById('pm-image-remove-btn');
  const hid = document.getElementById('pm-image-data');
  if (hid) hid.value = dataUrl || '';
  if (box) {
    if (dataUrl) box.innerHTML = `<img src="${escapeHtml(dataUrl)}" alt="" class="w-full h-full object-cover bg-white" />`;
    else box.innerHTML = '📦';
  }
  if (rmBtn) rmBtn.classList.toggle('hidden', !dataUrl);
}
let _pickerCheckTimer = null;
function watchPickerBlocked() {
  clearTimeout(_pickerCheckTimer);
  let leftPage = false;
  const onLeave = () => { leftPage = true; cleanup(); };
  const cleanup = () => {
    clearTimeout(_pickerCheckTimer);
    window.removeEventListener('blur', onLeave);
    document.removeEventListener('visibilitychange', onLeave);
  };
  window.addEventListener('blur', onLeave, { once: true });
  document.addEventListener('visibilitychange', onLeave, { once: true });
  _pickerCheckTimer = setTimeout(() => {
    cleanup();
    if (!leftPage && document.visibilityState === 'visible') {
      showToast('عارض المعاينة كيمنع فتح الكاميرا/المعرض — استعمل "🔗 رابط" أو افتح التطبيق فـ Chrome!');
    }
  }, 1500);
}
function triggerProductImagePicker(mode) {
  const input = document.getElementById(mode === 'camera' ? 'pm-image-camera' : 'pm-image-file');
  if (!input) { showToast('تعذر فتح محدد الصور'); return; }
  try {
    input.value = '';
    watchPickerBlocked();
    input.click();
  } catch (err) {
    Errors.capture(err, 'triggerProductImagePicker', 'المتصفح الداخلي كيمنع فتح معرض الصور — افتح البرنامج في Chrome أو استعمل زر "🔗 رابط".');
  }
}
function toggleProductImageUrlBox() {
  const wrap = document.getElementById('pm-image-url-wrap');
  if (!wrap) return;
  wrap.classList.toggle('hidden');
  if (!wrap.classList.contains('hidden')) {
    const inp = document.getElementById('pm-image-url-input');
    if (inp) inp.focus();
  }
}
function applyProductImageUrl() {
  const inp = document.getElementById('pm-image-url-input');
  const raw = String(inp ? inp.value : '').trim();
  if (!raw) { showToast('لصق رابط الصورة أولاً'); return; }
  if (!/^https?:\/\//i.test(raw) && !/^data:image\//i.test(raw)) {
    showToast('⛔ رابط غير صالح (خاصو يبدأ بـ https:// أو data:image/)');
    return;
  }
  updateProductImagePreview(raw);
  const wrap = document.getElementById('pm-image-url-wrap');
  if (wrap) wrap.classList.add('hidden');
  showToast('✓ تم إضافة رابط الصورة — اضغط حفظ');
}
function handleProductImageUpload(event) {
  clearTimeout(_pickerCheckTimer);
  const file = event && event.target && event.target.files ? event.target.files[0] : null;
  if (!file) return;
  const isImageMime = Boolean(file.type && file.type.startsWith('image/'));
  const isImageExt = /\.(jpe?g|png|webp|gif|bmp)$/i.test(String(file.name || ''));
  if (!isImageMime && !isImageExt) {
    showToast('يرجى اختيار ملف صورة صالح (JPG / PNG / WebP)');
    event.target.value = '';
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    showToast('حجم الصورة كبير بزاف (الحد الأقصى 5MB)');
    event.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxSide = 260;
        let w = img.width || 1, h = img.height || 1;
        if (w > maxSide || h > maxSide) {
          const ratio = Math.min(maxSide / w, maxSide / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL('image/jpeg', 0.78);
        updateProductImagePreview(compressed);
        const kb = Math.round((compressed.length * 0.75) / 1024);
        showToast(`تم تجهيز الصورة وضغطها (~${kb} KB)`);
      } catch (err) {
        Errors.capture(err, 'handleProductImageUpload', 'تعذرت معالجة الصورة');
      }
    };
    img.onerror = () => showToast('ملف الصورة غير صالح أو تالف');
    img.src = reader.result;
  };
  reader.onerror = () => showToast('تعذرت قراءة الصورة');
  reader.readAsDataURL(file);
  event.target.value = '';
}
function removeProductImage() {
  updateProductImagePreview('');
  const fi = document.getElementById('pm-image-file');
  const fc = document.getElementById('pm-image-camera');
  const ui = document.getElementById('pm-image-url-input');
  const uw = document.getElementById('pm-image-url-wrap');
  if (fi) fi.value = '';
  if (fc) fc.value = '';
  if (ui) ui.value = '';
  if (uw) uw.classList.add('hidden');
}
function openImagePreviewModal(productId) {
  const p = state.products.find(x => x.id === productId);
  if (!p || !p.image) return;
  document.getElementById('img-zoom-title').textContent = p.name;
  document.getElementById('img-zoom-el').src = p.image;
  document.getElementById('img-zoom-meta').textContent = `${p.ref || ''} • ثمن البيع: ${fmt(p.pu)} DH • المتوفر: ${fmtQty(p.stock)} ${p.baseUnit || 'pcs'}`;
  document.getElementById('image-preview-modal').classList.remove('hidden');
}
function openProductModal(id = '') {
  if (!isAdmin()) { showToast('خاص بالأدمين فقط'); return; }
  const p = id ? state.products.find(x => x.id === id) : null;
  document.getElementById('pm-id').value = p ? p.id : '';
  document.getElementById('pm-name').value = p ? p.name : '';
  document.getElementById('pm-ref').value = p ? p.ref : `SAN-${state.products.length + 1}`;
  document.getElementById('pm-barcode').value = p ? (p.barcode || '') : '';
  document.getElementById('pm-cat').value = p ? p.category : 'PVC';
  document.getElementById('pm-expiry').value = p ? (p.expiryDate || '') : '';
  document.getElementById('pm-location').value = p ? (p.location || '') : '';
  document.getElementById('pm-supplier').value = p ? (p.supplier || '') : '';
  document.getElementById('pm-wholesale').value = p ? (p.wholesalePrice || '') : '';
  document.getElementById('pm-base-unit').value = p ? (p.baseUnit || 'pcs') : 'pcs';
  document.getElementById('pm-pack-unit').value = p ? (p.packUnit || '') : '';
  document.getElementById('pm-pack-size').value = p ? (p.packSize || 1) : 1;
  document.getElementById('pm-pa').value = p ? p.pa : '';
  document.getElementById('pm-pu').value = p ? p.pu : '';
  document.getElementById('pm-stock').value = p ? p.stock : 0;
  document.getElementById('pm-min').value = p ? p.min : 10;
  updateProductImagePreview(p ? (p.image || '') : '');
  document.getElementById('pm-title').textContent = p ? 'تعديل السلعة' : 'إضافة سلعة جديدة';
  document.getElementById('product-modal').classList.remove('hidden');
}
function closeProductModal() { document.getElementById('product-modal').classList.add('hidden'); }
function saveProduct() {
  const id = document.getElementById('pm-id').value, name = document.getElementById('pm-name').value.trim();
  if (!id && SubscriptionService) {
    const lim = SubscriptionService.checkLimit(state, 'products');
    if (!lim.allowed) { showToast(lim.reason); return; }
  }
  if (!name) { showToast('اكتب اسم السلعة'); return; }
  const rawRef = document.getElementById('pm-ref').value.trim() || 'SAN';
  const rawBarcode = document.getElementById('pm-barcode').value.trim();
  if (rawBarcode && state.products.some(x => x.id !== id && (x.barcode || '').trim() === rawBarcode)) {
    showToast('⛔ هاد الكودبار مستعمل فعلاً لمنتوج آخر!'); return;
  }
  if (rawRef && state.products.some(x => x.id !== id && (x.ref || '').trim().toLowerCase() === rawRef.toLowerCase())) {
    showToast('⛔ هاد المرجع (SKU) مستعمل فعلاً لمنتوج آخر!'); return;
  }
  const data = {
    ref: document.getElementById('pm-ref').value.trim() || 'SAN',
    barcode: document.getElementById('pm-barcode').value.trim(),
    name, category: document.getElementById('pm-cat').value,
    expiryDate: document.getElementById('pm-expiry').value || '',
    location: document.getElementById('pm-location').value.trim(),
    supplier: document.getElementById('pm-supplier').value.trim(),
    wholesalePrice: Math.max(0, parseFloat(document.getElementById('pm-wholesale').value) || 0),
    baseUnit: document.getElementById('pm-base-unit').value.trim() || 'pcs',
    packUnit: document.getElementById('pm-pack-unit').value.trim(),
    packSize: Math.max(1, parseFloat(document.getElementById('pm-pack-size').value) || 1),
    pa: Math.max(0, parseFloat(document.getElementById('pm-pa').value) || 0),
    pu: Math.max(0, parseFloat(document.getElementById('pm-pu').value) || 0),
    stock: Math.max(0, parseFloat(document.getElementById('pm-stock').value) || 0),
    min: Math.max(0, parseFloat(document.getElementById('pm-min').value) || 0),
    image: (document.getElementById('pm-image-data')?.value || '')
  };
  const commit = () => {
    if (id) {
      const idx = state.products.findIndex(x => x.id === id);
      if (idx >= 0) {
        const whId = activeWhId();
        const old = WarehouseService.getStock(state, id, whId);
        state.products[idx] = { ...state.products[idx], ...data };
        WarehouseService.setStock(state, id, data.stock, whId);
        if (old !== data.stock) logMovement('ADJ', data.name, fmtQty(data.stock - old), 'تعديل من بطاقة السلعة', { productId: id, oldQty: old, newQty: data.stock, reason: 'تعديل من بطاقة السلعة', warehouseId: whId });
      }
    } else {
      const whId = activeWhId();
      const np = { id: 'p' + Date.now(), ...data };
      state.products.unshift(np);
      WarehouseService.setStock(state, np.id, data.stock, whId);
      if (data.stock > 0) logMovement('IN', data.name, data.stock, 'مخزن ابتدائي', { productId: np.id, oldQty: 0, newQty: data.stock, reason: 'مخزن ابتدائي', warehouseId: whId });
      if (activeTab === 'sales' && (data.stock > 0 || builderMode === 'devis')) cart.push({ productId: np.id, name: np.name, qty: 1, baseQty: 1, unit: np.baseUnit, usePack: false, pu: np.pu, pa: np.pa, normalPu: np.pu, isCustom: false });
      else if (activeTab === 'purchases') purchaseCart.push({ productId: np.id, name: np.name, qty: 1, baseQty: 1, unit: np.baseUnit, usePack: false, pa: np.pa });
    }
    logAudit(id ? 'تعديل منتوج' : 'إضافة منتوج', `${data.name} (${data.ref}) — Stock: ${data.stock}`); saveState(); closeProductModal(); renderAll(); showToast('تم حفظ السلعة بنجاح');
  };
  if (data.pa > 0 && data.pu < data.pa) {
    askConfirm('تنبيه ثمن البيع أقل من الشراء', `ثمن البيع (${fmt(data.pu)} DH) أقل من ثمن الشراء (${fmt(data.pa)} DH). واش متأكد؟`, commit);
    return;
  }
  commit();
}
function askDeleteProduct(id) {
  const p = state.products.find(x => x.id === id); if (!p) return;
  askConfirm('حذف سلعة', `واش متأكد بغيتي تحذف "${p.name}" من المخزن؟`, () => { logAudit('حذف منتوج', `${p.name} (${p.ref})`); state.products = state.products.filter(x => x.id !== id); saveState(); renderAll(); showToast('تم حذف السلعة'); });
}

// --- PURCHASES (with unit conversion & partial payments) ---
function renderPurchaseSelect() {
  const sel = document.getElementById('pur-product-select'), sEl = document.getElementById('pur-product-search');
  const q = sEl ? (sEl.value || '').trim() : '';
  const filtered = state.products.filter(p => productMatchesSmartQuery(p, q));
  sel.innerHTML = `<option value="">-- اختر سلعة (${filtered.length}) --</option>` + filtered.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${fmtQty(p.stock)} ${escapeHtml(p.baseUnit||'pcs')})</option>`).join('');
}
function handlePurSearchKey(e) {
  if (e.key !== 'Enter') return; e.preventDefault();
  const q = (e.target.value || '').trim();
  const qLow = q.toLowerCase();
  const hit = state.products.find(p => (p.barcode||'').trim().toLowerCase()===qLow && qLow) || state.products.find(p => productMatchesSmartQuery(p, q));
  if (hit) { addPurchaseItem(hit.id); e.target.value = ''; renderPurchaseSelect(); }
}
function addPurchaseItem(productId) {
  const p = state.products.find(x => x.id === productId); if (!p) return;
  const ex = purchaseCart.find(x => x.productId === productId);
  if (ex) { ex.qty = fmtQty(ex.qty + 1); ex.baseQty = fmtQty(ex.qty * (ex.usePack && p.packSize > 1 ? p.packSize : 1)); }
  else purchaseCart.push({ productId: p.id, name: p.name, qty: 1, baseQty: 1, unit: p.baseUnit || 'pcs', usePack: false, pa: p.pa });
  renderPurchaseCart();
}
function switchPurUnit(idx, val) {
  const c = purchaseCart[idx], p = state.products.find(x => x.id === c.productId);
  if (!p || !(p.packSize > 1)) return;
  c.usePack = val === 'pack'; c.unit = c.usePack ? p.packUnit : (p.baseUnit || 'pcs');
  c.pa = fmtQty(c.usePack ? p.pa * p.packSize : p.pa);
  c.baseQty = fmtQty(c.qty * (c.usePack ? p.packSize : 1));
  renderPurchaseCart();
}
function renderPurchaseCart() {
  const tbody = document.getElementById('pur-tbody');
  if (purchaseCart.length === 0) { tbody.innerHTML = `<tr><td colspan="6" class="p-3 text-center text-[var(--muted-foreground)]">اختر السلع المشتراة من القائمة أعلاه</td></tr>`; document.getElementById('pur-total').textContent = '0.00 DH'; return; }
  let total = 0;
  tbody.innerHTML = purchaseCart.map((c, idx) => {
    const p = state.products.find(x => x.id === c.productId), mult = c.usePack && p && p.packSize > 1 ? Number(p.packSize) : 1;
    c.baseQty = fmtQty(c.qty * mult);
    total += c.qty * c.pa;
    const unitCell = p && p.packUnit && p.packSize > 1
      ? `<select onchange="switchPurUnit(${idx}, this.value)" class="px-1 py-1 rounded border border-[var(--border)] bg-[var(--background)] text-[11px]"><option value="base" ${!c.usePack?'selected':''}>${escapeHtml(p.baseUnit||'pcs')}</option><option value="pack" ${c.usePack?'selected':''}>${escapeHtml(p.packUnit)} (×${p.packSize})</option></select>`
      : escapeHtml(c.unit || 'pcs');
    return `<tr>
      <td class="p-2 font-medium">${escapeHtml(c.name)}${c.usePack?` <span class="text-[10px] text-[var(--muted-foreground)]">(+${c.baseQty} ${escapeHtml(p.baseUnit||'pcs')})</span>`:''}</td>
      <td class="p-1.5 text-center">${unitCell}</td>
      <td class="p-1.5 text-center"><input type="number" min="0.01" step="any" value="${c.qty}" onchange="purchaseCart[${idx}].qty=Math.max(0.01,Number(this.value)||1); renderPurchaseCart()" class="w-16 px-1 py-1 rounded border border-[var(--border)] bg-[var(--background)] text-center tabular-nums" /></td>
      <td class="p-1.5 text-center"><input type="number" min="0" step="0.01" value="${c.pa}" onchange="purchaseCart[${idx}].pa=Math.max(0,Number(this.value)||0); renderPurchaseCart()" class="w-24 px-1 py-1 rounded border border-[var(--border)] bg-[var(--background)] text-center tabular-nums" /></td>
      <td class="p-2 text-end font-semibold tabular-nums">${fmt(c.qty * c.pa)}</td>
      <td class="p-2 text-center"><button type="button" onclick="purchaseCart.splice(${idx},1); renderPurchaseCart()" class="text-[var(--error)] cursor-pointer">✕</button></td></tr>`;
  }).join('');
  document.getElementById('pur-total').textContent = `${fmt(total)} DH`;
}
function finalizePurchase() {
  if (purchaseCart.length === 0) return;
  const total = purchaseCart.reduce((s, c) => s + c.qty * c.pa, 0);
  const st = document.getElementById('pur-status').value, mode = document.getElementById('pur-mode').value;
  let paid = st === 'paid' ? total : (st === 'partial' ? Math.min(total, Math.max(0, parseFloat(document.getElementById('pur-paid-wrap').value) || 0)) : 0);
  const ref = document.getElementById('pur-ref').value.trim() || `ENT-${state.purchases.length + 1}`;
  const purStoreId = activeStoreId();
  const purWhId = activeWhId();
  const pur = {
    id: 'pur' + Date.now(), date: todayStr(), ref, supplier: document.getElementById('pur-supplier').value.trim() || 'Fournisseur Divers',
    storeId: purStoreId, warehouseId: purWhId,
    mode, status: paid >= total - 0.01 ? 'paid' : (paid > 0 ? 'partial' : 'unpaid'), total, paidAmount: paid,
    payments: paid > 0 ? [{ date: todayStr(), amount: paid, mode, user: currentUser.name }] : [],
    items: purchaseCart.map(c => ({ ...c }))
  };
  purchaseCart.forEach(c => {
    const p = state.products.find(x => x.id === c.productId);
    if (p) {
      const mult = c.usePack && p.packSize > 1 ? Number(p.packSize) : 1;
      const addQty = fmtQty(c.qty * mult);
      const oldTotalStock = Math.max(0, WarehouseService.getTotalStock(state, p.id));
      const oldPa = Math.max(0, Number(p.pa) || 0);
      const unitNewPa = Number(c.pa) / mult;
      p.pa = FinanceService.calcCumpCost(oldTotalStock, oldPa, addQty, unitNewPa);
      const { oldQty: beforeQ, newQty } = WarehouseService.adjustStockBy(state, p.id, addQty, purWhId);
      logMovement('IN', p.name, addQty, `${ref} (CUMP: ${fmt(p.pa)})`, { productId: p.id, oldQty: beforeQ, newQty, reason: 'شراء', storeId: purStoreId, warehouseId: purWhId });
    }
  });
  state.purchases.unshift(pur);
  state.suppliers = Array.isArray(state.suppliers) ? state.suppliers : [];
  if (!state.suppliers.some(sup => sup.name.toLowerCase() === pur.supplier.toLowerCase())) {
    state.suppliers.push({ id: 'sup' + Date.now(), name: pur.supplier, phone: '', address: '', openingBalance: 0, notes: '' });
  }
  purchaseCart = []; document.getElementById('pur-ref').value = ''; document.getElementById('pur-supplier').value = '';
  saveState(); renderAll(); showToast('تمت إضافة السلعة للمخزن (أرباح المبيعات القديمة تبقى ثابتة)');
}
function renderPurchaseHistory() {
  const purScope = (document.getElementById('pur-store-filter')?.value || 'ALL');
  const purList = state.purchases.filter(p => purScope === 'ALL' || !p.storeId || p.storeId === purScope);
  document.getElementById('pur-history-tbody').innerHTML = purList.map(p => {
    const rem = Math.max(0, p.total - (p.paidAmount || 0));
    return `<tr>
      <td class="p-2">${fmtDate(p.date)}</td><td class="p-2 font-mono">${escapeHtml(p.ref)}</td><td class="p-2 font-semibold">${escapeHtml(p.supplier)}</td><td class="p-2">${escapeHtml(p.mode)}</td>
      <td class="p-2 text-end font-bold tabular-nums">${fmt(p.total)} DH</td>
      <td class="p-2 text-center">${rem<=0.01?'<span class="px-2 py-0.5 rounded bg-emerald-500/15 text-[var(--success)] font-semibold">Payé</span>':`<span class="px-2 py-0.5 rounded bg-amber-500/15 text-[var(--warning)] font-semibold tabular-nums">${fmt(rem)} DH</span>`}</td>
      <td class="p-2 text-end">${rem>0.01?`<button type="button" onclick="openPaymentModal('purchase','${escapeHtml(p.id)}')" class="px-2 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] cursor-pointer">دفعة</button>`:''}</td></tr>`;
  }).join('');
}

// --- EXPENSES ---
function openExpenseModal() { document.getElementById('exp-date').value = todayStr(); document.getElementById('exp-amount').value = ''; document.getElementById('exp-note').value = ''; document.getElementById('expense-modal').classList.remove('hidden'); }
function saveExpense() {
  const amount = parseFloat(document.getElementById('exp-amount').value) || 0; if (amount <= 0) { showToast('أدخل مبلغاً صحيحاً'); return; }
  const eMode = document.getElementById('exp-mode').value || 'Espèces';
  const eNote = document.getElementById('exp-note').value.trim();
  state.expenses.unshift({ id: 'exp' + Date.now(), date: document.getElementById('exp-date').value || todayStr(), category: document.getElementById('exp-cat').value, note: eNote, mode: eMode, amount });
  logAudit('تسجيل مصروف', `${document.getElementById('exp-cat').value}: ${fmt(amount)} DH (${eMode})`);
  saveState(); document.getElementById('expense-modal').classList.add('hidden'); renderAll(); showToast('تم تسجيل المصروف');
}
function askDeleteExpense(id) { askConfirm('حذف مصروف', 'واش متأكد بغيتي تحذف هاد المصروف؟', () => { state.expenses = state.expenses.filter(e => e.id !== id); saveState(); renderAll(); }); }
function renderExpenses() {
  const total = state.expenses.reduce((s, e) => s + e.amount, 0);
  document.getElementById('expenses-summary').textContent = `مجموع المصاريف: ${fmt(total)} DH`;
  document.getElementById('expenses-tbody').innerHTML = state.expenses.length === 0 ? `<tr><td colspan="5" class="p-4 text-center text-[var(--muted-foreground)]">لا توجد مصاريف</td></tr>` :
    state.expenses.map(e => `<tr><td class="p-2 whitespace-nowrap" dir="ltr">${fmtDate(e.date)}</td><td class="p-2 font-semibold whitespace-nowrap">${escapeHtml(e.category)}</td><td class="p-2">${escapeHtml(e.note||'—')}</td><td class="p-2 text-end font-bold tabular-nums text-[var(--error)] whitespace-nowrap"><span dir="ltr">${fmt(e.amount)} DH</span></td><td class="p-2 text-end whitespace-nowrap"><button type="button" onclick="askDeleteExpense('${escapeHtml(e.id)}')" class="text-[var(--error)] font-semibold cursor-pointer">حذف</button></td></tr>`).join('');
}

// --- CLIENTS & SUPPLIERS (with Partial Payments & Statement) ---
function renderPartners() {
  const cq = (document.getElementById('client-filter').value || '').toLowerCase(), sq = (document.getElementById('supplier-filter').value || '').toLowerCase();
  const cMap = {};
  state.sales.forEach(s => {
    const n = s.client || 'CLIENT DIVERS', net = getSaleNetTotal(s), paid = s.paidAmount || 0;
    if (!cMap[n]) cMap[n] = { total: 0, paid: 0, credit: 0, count: 0, unpaidId: '' };
    cMap[n].total += net; cMap[n].paid += paid; const rem = Math.max(0, net - paid); cMap[n].credit += rem; cMap[n].count++;
    if (rem > 0.01 && !cMap[n].unpaidId) cMap[n].unpaidId = s.id;
  });
  document.getElementById('clients-datalist').innerHTML = Object.keys(cMap).map(c => `<option value="${escapeHtml(c)}">`).join('');
  const totC = Object.values(cMap).reduce((s, x) => s + x.credit, 0);
  document.getElementById('clients-total-credit').textContent = `مجموع الكريدي: ${fmt(totC)} DH`;
  document.getElementById('clients-list').innerHTML = Object.entries(cMap).filter(([n]) => !cq || n.toLowerCase().includes(cq)).map(([n, info]) => `
    <div class="p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
      <div><div class="font-bold">${escapeHtml(n)}</div><div class="text-[var(--muted-foreground)]">${info.count} Bons • المجموع: ${fmt(info.total)} DH • المدفوع: ${fmt(info.paid)} DH</div></div>
      <div class="flex items-center gap-2">
        <span class="font-bold tabular-nums ${info.credit>0.01?'text-[var(--warning)]':'text-[var(--success)]'}">${info.credit>0.01?`باقي: ${fmt(info.credit)} DH`:'خالص'}</span>
        <button type="button" onclick="openLimitModal('${escapeHtml(n)}')" class="px-2 py-1 rounded border border-[var(--border)] cursor-pointer" title="سقف الكريدي">${(state.customerLimits||{})[n]>0?`سقف:${fmt(state.customerLimits[n])}`:'سقف'}</button>
        <button type="button" onclick="shareClientCreditWhatsApp('${escapeHtml(n)}')" class="px-2 py-1 rounded border border-emerald-500/40 text-emerald-700 font-semibold cursor-pointer" title="تذكير WhatsApp">📲</button>
        <button type="button" onclick="openStatement('client','${escapeHtml(n)}')" class="px-2 py-1 rounded border border-[var(--border)] cursor-pointer">كشف</button>
        ${info.unpaidId?`<button type="button" onclick="openPaymentModal('sale','${escapeHtml(info.unpaidId)}')" class="px-2 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer">دفعة</button>`:''}
      </div></div>`).join('');

  const sMap = {};
  (state.suppliers || []).forEach(sup => {
    const n = (sup.name || '').trim(); if (!n) return;
    sMap[n] = {
      id: sup.id, phone: sup.phone || '', address: sup.address || '', notes: sup.notes || '',
      openingBalance: Number(sup.openingBalance || 0) || 0,
      total: 0, paid: 0, credit: Number(sup.openingBalance || 0) || 0, count: 0, unpaidId: ''
    };
  });
  state.purchases.forEach(p => {
    const n = (p.supplier || 'Fournisseur').trim(), paid = Number(p.paidAmount || 0);
    if (!sMap[n]) sMap[n] = { id: '', phone: '', address: '', notes: '', openingBalance: 0, total: 0, paid: 0, credit: 0, count: 0, unpaidId: '' };
    sMap[n].total += Number(p.total || 0); sMap[n].paid += paid;
    const rem = Math.max(0, Number(p.total || 0) - paid);
    sMap[n].credit = Math.round((sMap[n].credit + rem) * 100) / 100;
    sMap[n].count++;
    if (rem > 0.01 && !sMap[n].unpaidId) sMap[n].unpaidId = p.id;
  });
  document.getElementById('suppliers-datalist').innerHTML = Object.keys(sMap).map(s => `<option value="${escapeHtml(s)}">`).join('');
  const totS = Object.values(sMap).reduce((s, x) => s + x.credit, 0);
  document.getElementById('suppliers-total-credit').textContent = `مجموع الديون: ${fmt(totS)} DH`;
  const sEntries = Object.entries(sMap).filter(([n, info]) => !sq || n.toLowerCase().includes(sq) || (info.phone || '').toLowerCase().includes(sq) || (info.address || '').toLowerCase().includes(sq));
  document.getElementById('suppliers-list').innerHTML = sEntries.length === 0
    ? `<div class="p-3 text-center text-[var(--muted-foreground)]">لا يوجد موردون مطابقون</div>`
    : sEntries.map(([n, info]) => {
      const metaParts = [];
      if (info.phone) metaParts.push(`<span dir="ltr">${escapeHtml(info.phone)}</span>`);
      if (info.address) metaParts.push(escapeHtml(info.address));
      if (info.openingBalance > 0) metaParts.push(`رصيد افتتاحي: <span dir="ltr">${fmt(info.openingBalance)} DH</span>`);
      return `
    <div class="p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="font-bold">${escapeHtml(n)}</div>
        <div class="text-[var(--muted-foreground)]">${info.count} Achats • المجموع: ${fmt(info.total)} DH • المدفوع: ${fmt(info.paid)} DH</div>
        ${metaParts.length ? `<div class="text-[11px] text-[var(--muted-foreground)]">${metaParts.join(' • ')}</div>` : ''}
        ${info.notes ? `<div class="text-[11px] text-[var(--muted-foreground)] italic">${escapeHtml(info.notes)}</div>` : ''}
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="font-bold tabular-nums ${info.credit>0.01?'text-[var(--warning)]':'text-[var(--success)]'}" dir="ltr">${info.credit>0.01?`دين: ${fmt(info.credit)} DH`:'خالص'}</span>
        ${isAdmin()?`<button type="button" onclick="openSupplierModal('${escapeHtml(info.id)}','${escapeHtml(n)}')" class="px-2 py-1 rounded border border-[var(--border)] cursor-pointer" title="تعديل المورد">تعديل</button>`:''}
        <button type="button" onclick="openStatement('supplier','${escapeHtml(n)}')" class="px-2 py-1 rounded border border-[var(--border)] cursor-pointer">كشف</button>
        ${info.unpaidId && isAdmin()?`<button type="button" onclick="openPaymentModal('purchase','${escapeHtml(info.unpaidId)}')" class="px-2 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer">دفعة</button>`:''}
      </div></div>`;
    }).join('');
}
function openSupplierModal(id = '', fallbackName = '') {
  if (!isAdmin()) { showToast('خاص بالأدمين فقط'); return; }
  const sup = id ? (state.suppliers || []).find(x => x.id === id) : (fallbackName ? (state.suppliers || []).find(x => x.name.toLowerCase() === fallbackName.toLowerCase()) : null);
  document.getElementById('sup-id').value = sup ? sup.id : '';
  document.getElementById('sup-name').value = sup ? sup.name : (fallbackName || '');
  document.getElementById('sup-phone').value = sup ? (sup.phone || '') : '';
  document.getElementById('sup-address').value = sup ? (sup.address || '') : '';
  document.getElementById('sup-opening').value = sup ? (sup.openingBalance || 0) : 0;
  document.getElementById('sup-notes').value = sup ? (sup.notes || '') : '';
  document.getElementById('sup-modal-title').textContent = sup ? 'تعديل بيانات المورد' : 'إضافة مورد جديد';
  document.getElementById('supplier-modal').classList.remove('hidden');
}
function saveSupplier() {
  const id = document.getElementById('sup-id').value;
  const name = document.getElementById('sup-name').value.trim();
  const phone = document.getElementById('sup-phone').value.trim();
  const address = document.getElementById('sup-address').value.trim();
  const rawOpen = document.getElementById('sup-opening').value.trim();
  if (!name) { showToast('اكتب اسم المورد'); return; }
  if (rawOpen !== '' && (!/^-?\d+(\.\d+)?$/.test(rawOpen) || parseFloat(rawOpen) < 0)) {
    showToast('الرصيد الافتتاحي خاصو يكون رقم موجب أو 0'); return;
  }
  const openingBalance = Math.round((parseFloat(rawOpen) || 0) * 100) / 100;
  const notes = document.getElementById('sup-notes').value.trim();
  state.suppliers = Array.isArray(state.suppliers) ? state.suppliers : [];
  const dup = state.suppliers.find(s => s.id !== id && s.name.toLowerCase() === name.toLowerCase());
  if (dup) { showToast('⛔ هاد المورد كاين ديجا بنفس الاسم!'); return; }
  if (id) {
    const idx = state.suppliers.findIndex(s => s.id === id);
    if (idx >= 0) {
      const oldName = state.suppliers[idx].name;
      state.suppliers[idx] = { ...state.suppliers[idx], name, phone, address, openingBalance, notes };
      if (oldName && oldName !== name) {
        state.purchases.forEach(p => { if ((p.supplier || '') === oldName) p.supplier = name; });
        state.products.forEach(p => { if ((p.supplier || '') === oldName) p.supplier = name; });
      }
      logAudit('تعديل مورد', `${name} (رصيد افتتاحي: ${fmt(openingBalance)} DH)`);
    }
  } else {
    state.suppliers.unshift({ id: 'sup' + Date.now(), name, phone, address, openingBalance, notes });
    logAudit('إضافة مورد', `${name} (رصيد افتتاحي: ${fmt(openingBalance)} DH)`);
  }
  saveState(); document.getElementById('supplier-modal').classList.add('hidden'); renderPartners();
  showToast('تم حفظ بيانات المورد بنجاح');
}
function openLimitModal(name) {
  document.getElementById('limit-client-name').value = name;
  document.getElementById('limit-client-label').textContent = `الزبون: ${name}`;
  document.getElementById('limit-amount').value = (state.customerLimits || {})[name] || 0;
  document.getElementById('limit-modal').classList.remove('hidden');
}
function saveCustomerLimit() {
  const name = document.getElementById('limit-client-name').value;
  const amt = Math.max(0, parseFloat(document.getElementById('limit-amount').value) || 0);
  state.customerLimits = state.customerLimits || {};
  state.customerLimits[name] = amt;
  logAudit('تعديل سقف الكريدي', `${name}: ${fmt(amt)} DH`);
  saveState(); document.getElementById('limit-modal').classList.add('hidden'); renderPartners();
  showToast('تم حفظ سقف الكريدي');
}
function openStatement(kind, name) {
  lastStatementCtx = { kind, name };
  document.getElementById('stmt-title').textContent = `كشف حساب (Relevé): ${name}`;
  const tx = [];
  if (kind === 'client') {
    state.sales.filter(s => (s.client || 'CLIENT DIVERS') === name).forEach(s => {
      tx.push({ date: s.date, ref: s.blNumber, label: 'فاتورة بيع', debit: Number(s.total || 0), credit: 0 });
      (s.payments || []).forEach(pm => {
        if (pm.amount > 0) tx.push({ date: pm.date, ref: s.blNumber, label: `دفعة (${pm.mode})`, debit: 0, credit: Number(pm.amount) });
        else if (pm.amount < 0) tx.push({ date: pm.date, ref: pm.note || s.blNumber, label: `استرداد (${pm.mode})`, debit: Math.abs(Number(pm.amount)), credit: 0 });
      });
    });
    state.avoirs.filter(a => (a.client || 'CLIENT DIVERS') === name).forEach(a => {
      tx.push({ date: a.date, ref: a.number, label: `إرجاع Avoir (${a.blNumber})`, debit: 0, credit: Number(a.total || 0) });
    });
  } else {
    const supRec = (state.suppliers || []).find(s => s.name.toLowerCase() === String(name || '').toLowerCase());
    if (supRec && Number(supRec.openingBalance || 0) > 0) {
      tx.push({ date: '0000-01-01', ref: 'INIT', label: 'الرصيد الافتتاحي للمورد', debit: Number(supRec.openingBalance), credit: 0 });
    }
    state.purchases.filter(p => (p.supplier || 'Fournisseur') === name).forEach(p => {
      tx.push({ date: p.date, ref: p.ref, label: 'فاتورة شراء', debit: Number(p.total || 0), credit: 0 });
      (p.payments || []).forEach(pm => {
        if (pm.amount > 0) tx.push({ date: pm.date, ref: p.ref, label: `دفعة للمورد (${pm.mode})`, debit: 0, credit: Number(pm.amount) });
      });
    });
  }
  tx.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  let bal = 0;
  const rowsHtml = tx.map(r => {
    bal = Math.round((bal + r.debit - r.credit) * 100) / 100;
    return `<tr class="border-b border-[var(--border)]">
      <td class="p-1.5" dir="ltr">${r.date === '0000-01-01' ? 'افتتاحي' : fmtDate(r.date)}</td>
      <td class="p-1.5 font-mono" dir="ltr">${escapeHtml(r.ref)}</td>
      <td class="p-1.5">${escapeHtml(r.label)}</td>
      <td class="p-1.5 text-end tabular-nums" dir="ltr">${r.debit ? fmt(r.debit) : '—'}</td>
      <td class="p-1.5 text-end tabular-nums text-[var(--success)]" dir="ltr">${r.credit ? fmt(r.credit) : '—'}</td>
      <td class="p-1.5 text-end font-bold tabular-nums ${bal > 0.01 ? 'text-[var(--warning)]' : 'text-[var(--success)]'}" dir="ltr">${fmt(bal)} DH</td>
    </tr>`;
  }).join('');
  const limit = kind === 'client' ? Number((state.customerLimits || {})[name] || 0) : 0;
  document.getElementById('stmt-body').innerHTML = `
    <div class="flex flex-wrap justify-between p-2 rounded bg-[var(--background)] border border-[var(--border)] mb-2">
      <span>عدد العمليات: <b>${tx.length}</b>${limit > 0 ? ` • سقف الكريدي: <b>${fmt(limit)} DH</b>` : ''}</span>
      <span>الرصيد النهائي: <b class="${bal > 0.01 ? 'text-[var(--warning)]' : 'text-[var(--success)]'}" dir="ltr">${fmt(bal)} DH</b></span>
    </div>
    <div class="overflow-x-auto"><table class="w-full text-xs">
      <thead class="bg-[var(--sidebar)] text-[var(--muted-foreground)]"><tr><th class="p-1.5 text-start">التاريخ</th><th class="p-1.5 text-start">المرجع</th><th class="p-1.5 text-start">البيان</th><th class="p-1.5 text-end">مدين</th><th class="p-1.5 text-end">دائن/دفعة</th><th class="p-1.5 text-end">الرصيد المتراكم</th></tr></thead>
      <tbody>${rowsHtml || '<tr><td colspan="6" class="p-3 text-center">لا توجد عمليات</td></tr>'}</tbody>
    </table></div>`;
  document.getElementById('statement-modal').classList.remove('hidden');
}
function printCurrentStatement() {
  if (!lastStatementCtx) return;
  const bodyHtml = document.getElementById('stmt-body').innerHTML;
  const el = document.getElementById('print-area');
  document.getElementById('bon-modal-heading').textContent = `كشف حساب: ${lastStatementCtx.name}`;
  document.getElementById('bon-doc-type').textContent = 'RELEVE DE COMPTE';
  document.getElementById('bon-client-label').textContent = lastStatementCtx.kind === 'client' ? 'CLIENT' : 'FOURNISSEUR';
  document.getElementById('bon-mode-label').textContent = 'PARTENAIRE';
  document.getElementById('bon-mode').textContent = lastStatementCtx.name;
  document.getElementById('bon-echeance-label').textContent = 'DATE';
  document.getElementById('bon-echeance').textContent = fmtDate(todayStr());
  document.getElementById('bon-ref').textContent = lastStatementCtx.kind === 'client' ? 'CLIENT' : 'FOURNISSEUR';
  document.getElementById('bon-number').textContent = fmtDate(todayStr());
  document.getElementById('bon-date').textContent = fmtDate(todayStr());
  applyPrintStoreHeader();
  document.getElementById('bon-client').textContent = lastStatementCtx.name;
  document.getElementById('bon-commercial').textContent = state.settings.commercial || '';
  document.getElementById('bon-items-tbody').innerHTML = `<tr><td colspan="5" class="p-2" dir="rtl">${bodyHtml}</td></tr>`;
  document.getElementById('bon-extras').innerHTML = '';
  document.getElementById('bon-net-label').textContent = 'SOLDE';
  document.getElementById('bon-net').textContent = '';
  document.getElementById('bon-footer-note').textContent = 'كشف حساب مفصل';
  document.getElementById('bon-words').textContent = '';
  document.getElementById('bon-paper-style').value = 'white';
  updatePrintStyle();
  document.getElementById('bon-modal').classList.remove('hidden');
}

// --- REPORTS ---
function setReportPreset(preset) {
  reportPreset = preset;
  const fromEl = document.getElementById('rep-date-from'), toEl = document.getElementById('rep-date-to');
  const today = todayStr();
  if (preset === 'all') { fromEl.value = ''; toEl.value = ''; }
  else if (preset === 'today') { fromEl.value = today; toEl.value = today; }
  else if (preset === 'week') { fromEl.value = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10); toEl.value = today; }
  else if (preset === 'month') { fromEl.value = today.slice(0, 7) + '-01'; toEl.value = today; }
  document.querySelectorAll('.rep-preset-btn').forEach(btn => {
    const active = btn.getAttribute('data-preset') === preset;
    btn.className = active ? 'rep-preset-btn px-2.5 py-1 rounded-lg border border-[var(--border)] font-semibold cursor-pointer bg-[var(--primary)] text-[var(--primary-foreground)]' : 'rep-preset-btn px-2.5 py-1 rounded-lg border border-[var(--border)] font-semibold cursor-pointer hover:bg-[var(--sidebar)]';
  });
  renderReports();
}
function renderReports() {
  const from = (document.getElementById('rep-date-from')?.value || '').trim();
  const to = (document.getElementById('rep-date-to')?.value || '').trim();
  const repStore = (document.getElementById('rep-store-filter')?.value || 'ALL');
  const { totalSales, totalPur, totalExp, totalLoss, netProfit, prodSales } = FinanceService.calcReportMetrics(state, from, to, repStore);
  // Dead / Slow stock: products with stock > 0 not sold in the last 30 days
  const lastSoldMap = {};
  state.sales.forEach(s => s.items.forEach(i => {
    if (!i.isCustom && i.productId && (!lastSoldMap[i.productId] || s.date > lastSoldMap[i.productId])) lastSoldMap[i.productId] = s.date;
  }));
  const deadList = state.products.filter(p => p.stock > 0 && (!lastSoldMap[p.id] || daysSince(lastSoldMap[p.id]) >= 30));
  const deadEl = document.getElementById('dead-stock-list');
  if (deadEl) {
    deadEl.innerHTML = deadList.length === 0
      ? '<div class="col-span-full text-center text-[var(--muted-foreground)] py-2">ممتاز! جميع السلع كتتحرك مزيان.</div>'
      : deadList.map(p => `<div class="p-2 rounded-lg bg-[var(--background)] border border-[var(--border)] flex justify-between items-center gap-2"><div class="min-w-0"><div class="font-semibold truncate">${escapeHtml(p.name)}</div><div class="text-[11px] text-[var(--muted-foreground)]">${lastSoldMap[p.id] ? `آخر بيع: ${fmtDate(lastSoldMap[p.id])}` : 'ما تباعتش بعد'}</div></div><span class="font-bold tabular-nums shrink-0 text-[var(--warning)]" dir="ltr">${fmtQty(p.stock)} ${escapeHtml(p.baseUnit||'pcs')}</span></div>`).join('');
  }
  document.getElementById('reports-kpi-grid').innerHTML = [
    { l: 'صافي المبيعات (TTC)', v: `${fmt(totalSales)} DH` },
    { l: 'المشتريات + المصاريف + التالف', v: `${fmt(totalPur + totalExp + totalLoss)} DH` },
    { l: 'الربح الصافي الحقيقي (HT)', v: `${fmt(netProfit)} DH` }
  ].map(x => `<div class="bg-[var(--card)] border border-[var(--border)] rounded-xl p-3.5"><div class="text-xs text-[var(--muted-foreground)]">${x.l}</div><div class="text-xl font-bold tabular-nums mt-1"><span dir="ltr" class="inline-block">${x.v}</span></div></div>`).join('');
  const top = Object.entries(prodSales).sort((a, b) => b[1].rev - a[1].rev).slice(0, 6), maxR = Math.max(1, ...top.map(t => t[1].rev));
  document.getElementById('top-products-list').innerHTML = top.map(([n, inf]) => `<div class="space-y-1"><div class="flex justify-between"><span class="truncate">${escapeHtml(n)} (${fmtQty(inf.qty)})</span><span class="font-bold tabular-nums">${fmt(inf.rev)} DH</span></div><div class="h-1.5 bg-[var(--background)] rounded overflow-hidden"><div class="h-full bg-[var(--primary)]" style="width:${(inf.rev/maxR*100).toFixed(1)}%"></div></div></div>`).join('');
  const catMap = {}; state.products.forEach(p => { catMap[p.category] = (catMap[p.category]||0) + Math.max(0,p.stock)*p.pa; });
  const totCV = Math.max(1, Object.values(catMap).reduce((s,v)=>s+v,0));
  document.getElementById('cat-breakdown-list').innerHTML = Object.entries(catMap).sort((a,b)=>b[1]-a[1]).map(([c,v]) => `<div class="space-y-1"><div class="flex justify-between"><span>${escapeHtml(c)}</span><span class="font-bold tabular-nums">${fmt(v)} DH (${(v/totCV*100).toFixed(0)}%)</span></div><div class="h-1.5 bg-[var(--background)] rounded overflow-hidden"><div class="h-full bg-[var(--chart-2)]" style="width:${(v/totCV*100).toFixed(1)}%"></div></div></div>`).join('');
  drawReportsChart(totalSales, totalPur, totalExp, Math.max(0, netProfit));
}
function drawReportsChart(sv, pv, ev, pr) {
  const canvas = document.getElementById('reports-chart'); if (!canvas) return;
  const dpr = window.devicePixelRatio || 1, w = canvas.parentElement.clientWidth || 600, h = 210;
  canvas.width = w * dpr; canvas.height = h * dpr; canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
  const cs = getComputedStyle(document.documentElement), fg = cs.getPropertyValue('--foreground').trim()||'#111', muted = cs.getPropertyValue('--muted-foreground').trim()||'#666', border = cs.getPropertyValue('--border').trim()||'#ddd';
  const data = [
    { l: 'المبيعات TTC', v: sv, c: cs.getPropertyValue('--chart-1').trim()||'#2563eb' },
    { l: 'المشتريات', v: pv, c: cs.getPropertyValue('--chart-2').trim()||'#f59e0b' },
    { l: 'المصاريف', v: ev, c: cs.getPropertyValue('--chart-4').trim()||'#ef4444' },
    { l: 'الربح الصافي HT', v: pr, c: cs.getPropertyValue('--chart-3').trim()||'#10b981' }
  ];
  const maxV = Math.max(100, ...data.map(d => d.v)) * 1.2, px = 36, pt = 28, pb = 36, cw = w - px * 2, ch = h - pt - pb;
  ctx.clearRect(0, 0, w, h); ctx.strokeStyle = border;
  for (let i = 0; i <= 3; i++) { const y = pt + (ch / 3) * i; ctx.beginPath(); ctx.moveTo(px, y); ctx.lineTo(w - px, y); ctx.stroke(); }
  const bw = Math.min(82, cw / (data.length * 1.8)), gap = (cw - bw * data.length) / (data.length + 1);
  data.forEach((d, i) => {
    const x = px + gap + i * (bw + gap), bh = Math.max(4, (d.v / maxV) * ch), y = pt + ch - bh;
    ctx.fillStyle = d.c; ctx.beginPath(); if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, bw, bh, [6,6,0,0]); else ctx.rect(x, y, bw, bh); ctx.fill();
    ctx.fillStyle = fg; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(`${fmt(d.v)} DH`, x + bw / 2, y - 8);
    ctx.fillStyle = muted; ctx.font = '12px sans-serif'; ctx.fillText(d.l, x + bw / 2, h - 12);
  });
}

// --- PRINT (Executive Moroccan A4 Facture / Devis / Bon / Avoir + Thermal 80mm/58mm) ---
function updatePrintStyle() {
  const st = document.getElementById('bon-paper-style').value, el = document.getElementById('print-area');
  const inner = document.getElementById('bon-inner');
  const hdr = document.getElementById('bon-header-grid');
  const info = document.getElementById('bon-info-card');
  const sum = document.getElementById('bon-summary-wrap');
  const sigs = document.getElementById('bon-signatures');
  const wordsBox = document.getElementById('bon-words-box');
  const docTypeTxt = (document.getElementById('bon-doc-type')?.textContent || '').toUpperCase();

  el.classList.remove('bg-[#fef9c3]','border-amber-300','bg-white','border-slate-300','print-white','print-ticket','print-ticket-58','max-w-[300px]','max-w-[230px]','mx-auto','doc-facture','doc-devis','doc-avoir','doc-bon','doc-yellow');
  const docCls = docTypeTxt.includes('DEVIS') ? 'doc-devis' : (docTypeTxt.includes('AVOIR') ? 'doc-avoir' : (docTypeTxt.includes('FACTURE') ? 'doc-facture' : 'doc-bon'));

  const isThermal = st === 'ticket' || st === 'ticket58';
  if (st === 'yellow') {
    el.classList.add('bg-[#fef9c3]','border-amber-400','doc-yellow');
  } else if (st === 'ticket') {
    el.classList.add('bg-white','border-slate-300','print-white','print-ticket','max-w-[300px]','mx-auto', docCls);
  } else if (st === 'ticket58') {
    el.classList.add('bg-white','border-slate-300','print-white','print-ticket-58','max-w-[230px]','mx-auto', docCls);
  } else {
    el.classList.add('bg-white','border-slate-300','print-white', docCls);
  }

  if (inner) inner.className = isThermal ? 'p-2.5 space-y-2.5' : 'p-5 sm:p-7 space-y-4';
  if (hdr) hdr.className = isThermal ? 'flex flex-col gap-2 pb-2 border-b-2 text-center items-center' : 'flex flex-wrap justify-between items-start gap-4 pb-4 border-b-2';
  if (info) info.className = isThermal ? 'grid grid-cols-1 gap-1 rounded p-2 border text-[10px]' : 'grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg p-3 border text-[11px]';
  if (sum) sum.className = isThermal ? 'flex flex-col gap-2 pt-1' : 'flex flex-wrap justify-between items-start gap-4 pt-1';
  if (sigs) sigs.classList.toggle('hidden', isThermal || docTypeTxt.includes('RELEVE') || docTypeTxt.includes('RAPPORT') || docTypeTxt.includes('LABELS') || docTypeTxt.includes('ETIQUETTES') || docTypeTxt.includes('REAPPRO'));
  if (wordsBox) {
    const hasWords = Boolean((document.getElementById('bon-words')?.textContent || '').trim());
    wordsBox.classList.toggle('hidden', isThermal || !hasWords);
  }
}

function renderDocToPrint(doc, type) {
  lastPrintedDoc = { doc, type };
  const isDevis = type === 'DEVIS', isAvoir = type === 'AVOIR', isFacture = type.includes('FACTURE');
  const valDays = doc.validityDays || 15;
  document.getElementById('bon-doc-type').textContent = type;
  document.getElementById('bon-client-label').textContent = isDevis ? 'Devis établi pour' : (isAvoir ? 'Client concerné' : 'Facturé à / Client');
  document.getElementById('bon-mode-label').textContent = isDevis ? 'VALIDITE' : (isAvoir ? 'REF. BON' : 'MODE DE REGLEMENT');
  document.getElementById('bon-mode').textContent = isDevis ? `${valDays} jours` : (isAvoir ? doc.blNumber : (doc.mode || ''));
  document.getElementById('bon-echeance-label').textContent = isDevis ? "VALABLE JUSQU'AU" : (isAvoir ? 'MOTIF' : 'DATE ECHEANCE');
  document.getElementById('bon-echeance').textContent = isAvoir ? (doc.reason || '') : fmtDate(doc.echeance || doc.date);
  document.getElementById('bon-ref').textContent = doc.ref || '—';
  document.getElementById('bon-number').textContent = isAvoir ? doc.number : (doc.blNumber || doc.number);
  document.getElementById('bon-date').textContent = fmtDate(doc.date);
  applyPrintStoreHeader();
  document.getElementById('bon-client').textContent = doc.client || '';
  document.getElementById('bon-commercial').textContent = doc.commercial || '';
  document.getElementById('bon-net-label').textContent = isAvoir ? 'TOTAL AVOIR' : (doc.tvaRate > 0 ? 'NET A PAYER TTC' : 'NET A PAYER');
  document.getElementById('bon-net').textContent = `${fmt(doc.total)} DH`;
  document.getElementById('bon-footer-note').textContent = isDevis ? `عرض الثمن صالح لمدة ${valDays} يوماً من تاريخ إصداره — الأسعار قد تتغير بعد انتهاء المدة` : (isAvoir ? 'سند إرجاع (Avoir) — الفاتورة الأصلية محفوظة بالأرشيف' : state.settings.footerNote);

  const wordsLabel = isDevis ? 'Arrêté le présent devis à la somme de :' : (isAvoir ? 'Arrêté le présent avoir à la somme de :' : (isFacture ? 'Arrêtée la présente facture à la somme de :' : 'Arrêté le présent bon à la somme de :'));
  document.getElementById('bon-words-label').textContent = wordsLabel;
  document.getElementById('bon-words').textContent = numberToFrenchWords(doc.total);

  const sub = doc.items.reduce((s, i) => s + Math.max(0, i.qty * i.pu - Number(i.discount || 0)), 0), ex = [];
  ex.push(`<div class="flex justify-between text-slate-600"><span>Sous-total HT :</span><b class="tabular-nums text-slate-900">${fmt(sub)} DH</b></div>`);
  if (doc.discount > 0) ex.push(`<div class="flex justify-between text-amber-700"><span>Remise :</span><b class="tabular-nums">-${fmt(doc.discount)} DH</b></div>`);
  if (doc.tvaRate > 0) ex.push(`<div class="flex justify-between text-slate-600"><span>TVA (${doc.tvaRate}%) :</span><b class="tabular-nums text-slate-900">+${fmt((sub - (doc.discount||0))*(doc.tvaRate/100))} DH</b></div>`);
  if (!isDevis && !isAvoir && doc.id && state.sales.some(x => x.id === doc.id)) {
    const netDoc = getSaleNetTotal(doc);
    const paidDoc = Number(doc.paidAmount || 0);
    const remDoc = Math.max(0, netDoc - paidDoc);
    ex.push(`<div class="flex justify-between pt-1 mt-1 border-t border-slate-300 text-emerald-700"><span>Payé :</span><b class="tabular-nums">${fmt(paidDoc)} DH</b></div>`);
    ex.push(`<div class="flex justify-between ${remDoc > 0.01 ? 'text-rose-700' : 'text-slate-600'}"><span>Reste à payer :</span><b class="tabular-nums">${fmt(remDoc)} DH</b></div>`);
  }
  document.getElementById('bon-extras').innerHTML = ex.join('');
  document.getElementById('bon-items-tbody').innerHTML = doc.items.map((it, idx) => {
    const iDisc = Number(it.discount || 0);
    const lineNet = Math.max(0, it.qty * it.pu - iDisc);
    const zebra = idx % 2 === 1 ? 'bg-slate-50/70' : '';
    return `<tr class="${zebra}">
      <td class="px-2 py-2 text-center text-slate-500 font-mono">${idx + 1}</td>
      <td class="px-2 py-2 font-semibold text-slate-900">${escapeHtml(it.name)}${iDisc > 0 ? `<div class="text-[9px] text-amber-700 font-normal">Remise: -${fmt(iDisc)} DH</div>` : ''}</td>
      <td class="px-2 py-2 text-center tabular-nums whitespace-nowrap">${fmtQty(it.qty)} <span class="text-[10px] text-slate-500">${escapeHtml(it.unit || '')}</span></td>
      <td class="px-2 py-2 text-right tabular-nums">${Number(it.pu).toFixed(2)}</td>
      <td class="px-2 py-2 text-right font-bold tabular-nums text-slate-900">${fmt(lineNet)}</td>
    </tr>`;
  }).join('');

  document.getElementById('bon-paper-style').value = (isDevis || isFacture || isAvoir) ? 'white' : 'yellow';
  updatePrintStyle();
  document.getElementById('bon-modal').classList.remove('hidden');
}
function openBonModal(id) { const s = state.sales.find(x => x.id === id); if (s) { document.getElementById('bon-modal-heading').textContent = `طباعة ${s.blNumber}`; renderDocToPrint(s, s.tvaRate>0?'FACTURE':'BON DE SORTIE'); } }
function openDevisPrint(id) { const d = state.devis.find(x => x.id === id); if (d) { document.getElementById('bon-modal-heading').textContent = `طباعة ${d.number}`; renderDocToPrint(d, 'DEVIS'); } }
function openAvoirPrint(id) { const a = state.avoirs.find(x => x.id === id); if (a) { document.getElementById('bon-modal-heading').textContent = `طباعة ${a.number}`; renderDocToPrint(a, 'AVOIR'); } }
function openPaymentReceipt(kind, docId, paymentIdx) {
  const rec = kind === 'purchase' ? state.purchases.find(x => x.id === docId) : state.sales.find(x => x.id === docId);
  if (!rec || !rec.payments || !rec.payments[paymentIdx]) return;
  const pm = rec.payments[paymentIdx];
  const total = kind === 'purchase' ? rec.total : getSaleNetTotal(rec);
  const rem = Math.max(0, total - (rec.paidAmount || 0));
  document.getElementById('bon-modal-heading').textContent = `وصل دفعة — ${rec.blNumber || rec.ref}`;
  document.getElementById('bon-doc-type').textContent = 'BON DE VERSEMENT';
  document.getElementById('bon-client-label').textContent = kind === 'purchase' ? 'FOURNISSEUR' : 'CLIENT';
  document.getElementById('bon-mode-label').textContent = 'MODE';
  document.getElementById('bon-mode').textContent = pm.mode || '';
  document.getElementById('bon-echeance-label').textContent = 'FACTURE';
  document.getElementById('bon-echeance').textContent = rec.blNumber || rec.ref;
  document.getElementById('bon-ref').textContent = kind === 'purchase' ? 'FOURNISSEUR' : 'CLIENT';
  document.getElementById('bon-number').textContent = `VS-${paymentIdx + 1}`;
  document.getElementById('bon-date').textContent = fmtDate(pm.date);
  applyPrintStoreHeader();
  document.getElementById('bon-client').textContent = rec.client || rec.supplier || '';
  document.getElementById('bon-commercial').textContent = pm.user || currentUser.name;
  document.getElementById('bon-words').textContent = numberToFrenchWords(pm.amount);
  document.getElementById('bon-words-label').textContent = 'Somme reçue :';
  document.getElementById('bon-items-tbody').innerHTML = `<tr><td class="px-2 py-2 text-center">1</td><td class="px-2 py-2 font-medium">Versement sur ${escapeHtml(rec.blNumber || rec.ref)} (${escapeHtml(pm.mode)})</td><td class="px-2 py-2 text-center">1</td><td class="px-2 py-2 text-right tabular-nums">${fmt(pm.amount)}</td><td class="px-2 py-2 text-right font-bold tabular-nums">${fmt(pm.amount)}</td></tr>`;
  document.getElementById('bon-extras').innerHTML = `<div class="flex justify-between"><span>Total :</span><b class="tabular-nums">${fmt(total)} DH</b></div><div class="flex justify-between"><span>Payé :</span><b class="tabular-nums">${fmt(rec.paidAmount || 0)} DH</b></div><div class="flex justify-between font-bold"><span>Reste :</span><b class="tabular-nums">${fmt(rem)} DH</b></div>`;
  document.getElementById('bon-net-label').textContent = 'MONTANT VERSE';
  document.getElementById('bon-net').textContent = `${fmt(pm.amount)} DH`;
  document.getElementById('bon-footer-note').textContent = 'وصل استلام دفعة (Bon de versement)';
  document.getElementById('bon-paper-style').value = 'ticket';
  updatePrintStyle();
  document.getElementById('bon-modal').classList.remove('hidden');
}

// --- SETTINGS, AUTO-BACKUPS & EXPORTS ---
function applyPrintStoreHeader() {
  const s = state.settings || {};
  const logoEl = document.getElementById('bon-store-logo');
  if (logoEl) {
    if (s.logo) { logoEl.src = s.logo; logoEl.classList.remove('hidden'); }
    else { logoEl.removeAttribute('src'); logoEl.classList.add('hidden'); }
  }
  document.getElementById('bon-store-name').textContent = s.name || '';
  document.getElementById('bon-store-city').textContent = s.city || '';
  const addrEl = document.getElementById('bon-store-address');
  if (addrEl) { addrEl.textContent = s.address || ''; addrEl.classList.toggle('hidden', !s.address); }
  document.getElementById('bon-store-meta').textContent = [s.phone ? `Tél: ${s.phone}` : '', s.ice ? `ICE: ${s.ice}` : ''].filter(Boolean).join(' • ');
}
function applyStoreLogoUI() {
  const logo = (state.settings && state.settings.logo) || '';
  const hImg = document.getElementById('header-logo-img');
  const hFallback = document.getElementById('header-logo-fallback');
  if (hImg && hFallback) {
    if (logo) { hImg.src = logo; hImg.classList.remove('hidden'); hFallback.classList.add('hidden'); }
    else { hImg.removeAttribute('src'); hImg.classList.add('hidden'); hFallback.classList.remove('hidden'); }
  }
  const pImg = document.getElementById('set-logo-preview');
  const pEmpty = document.getElementById('set-logo-empty');
  const rmBtn = document.getElementById('set-logo-remove-btn');
  if (pImg && pEmpty && rmBtn) {
    if (logo) { pImg.src = logo; pImg.classList.remove('hidden'); pEmpty.classList.add('hidden'); rmBtn.classList.remove('hidden'); }
    else { pImg.removeAttribute('src'); pImg.classList.add('hidden'); pEmpty.classList.remove('hidden'); rmBtn.classList.add('hidden'); }
  }
}
function handleLogoUpload(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
    showToast('يرجى اختيار صورة بصيغة PNG أو JPG أو WebP'); return;
  }
  if (file.size > 5 * 1024 * 1024) {
    showToast('حجم الصورة كبير بزاف (الحد الأقصى 5MB)'); return;
  }
  const reader = new FileReader();
  reader.onload = ev => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 220;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      let dataUrl = canvas.toDataURL('image/png');
      if (dataUrl.length > 180000) dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      state.settings.logo = dataUrl;
      logAudit('تحديث شعار المحل', `${file.name} (${Math.round(dataUrl.length / 1024)} KB)`);
      saveState(); applyStoreLogoUI(); showToast('تم حفظ شعار المحل بنجاح');
    };
    img.onerror = () => showToast('تعذرت قراءة الصورة');
    img.src = String(ev.target.result || '');
  };
  reader.onerror = () => showToast('تعذرت قراءة ملف الصورة');
  reader.readAsDataURL(file);
}
function removeStoreLogo() {
  if (!state.settings.logo) return;
  askConfirm('حذف الشعار', 'واش متأكد بغيتي تحذف شعار المحل؟', () => {
    state.settings.logo = '';
    logAudit('حذف شعار المحل', '');
    saveState(); applyStoreLogoUI(); showToast('تم حذف الشعار');
  });
}
function loadSettingsForm() {
  const s = state.settings;
  document.getElementById('set-name').value = s.name; document.getElementById('set-city').value = s.city;
  document.getElementById('set-address').value = s.address || '';
  document.getElementById('set-phone').value = s.phone; document.getElementById('set-commercial').value = s.commercial;
  document.getElementById('set-ice').value = s.ice || ''; document.getElementById('set-return-days').value = s.returnDays || 15;
  document.getElementById('set-footer').value = s.footerNote; document.getElementById('set-allow-negative').checked = Boolean(s.allowNegativeStock);
  document.getElementById('set-admin-pin').value = s.adminPin || '1234'; document.getElementById('set-vendeur-pin').value = s.vendeurPin || '0000';
  document.getElementById('header-store-name').textContent = s.name;
  document.getElementById('header-subtitle').textContent = `تسيير المخزن، البيع والشراء — ${s.address ? s.address + ' • ' : ''}${s.city}`;
  document.getElementById('last-backup-info').textContent = s.lastBackupDate ? `آخر نسخة خارجية محملة: ${fmtDate(s.lastBackupDate)}` : 'لم يتم تحميل أي نسخة خارجية بعد.';
  applyStoreLogoUI();
  renderAutoBackups();
}
function renderAutoBackups() {
  const el = document.getElementById('auto-backups-list');
  if (!el) return;
  if (diskDbOnline) {
    if (diskBackupsCache.length === 0) {
      el.innerHTML = '<div class="text-[var(--muted-foreground)]">لا توجد نسخ محفوظة في مجلد backups\\ بعد.</div>';
      return;
    }
    el.innerHTML = diskBackupsCache.map(b => {
      const kb = (Number(b.size || 0) / 1024).toFixed(1);
      return `<div class="flex flex-wrap items-center justify-between gap-2 p-2 rounded bg-[var(--background)] border border-[var(--border)]">
        <div class="min-w-0"><span class="font-mono text-[11px] font-bold" dir="ltr">${escapeHtml(b.name)}</span> <span class="text-[var(--muted-foreground)]">• ${escapeHtml(b.modified)} • ${kb} KB</span></div>
        <button type="button" onclick="restoreDiskBackup('${escapeHtml(b.name)}')" class="px-2 py-1 rounded border border-[var(--border)] font-semibold hover:bg-[var(--sidebar)] cursor-pointer">استرجاع</button>
      </div>`;
    }).join('');
    return;
  }
  const keys = StorageService.listLocalSnapshots();
  el.innerHTML = keys.length === 0 ? '<div class="text-[var(--muted-foreground)]">لا توجد لقطات داخلية بعد.</div>' : keys.map(k => {
    const dt = k.replace(AUTOBACKUP_PREFIX, '');
    return `<div class="flex items-center justify-between p-2 rounded bg-[var(--background)] border border-[var(--border)]"><span>📅 نسخة تلقائية: <b>${fmtDate(dt)}</b></span><button type="button" onclick="restoreAutoBackup('${escapeHtml(k)}')" class="px-2 py-1 rounded border border-[var(--border)] font-semibold cursor-pointer">استرجاع</button></div>`;
  }).join('');
}
function restoreAutoBackup(key) {
  askConfirm('استرجاع نسخة تلقائية', 'سيتم تعويض البيانات الحالية بهاد النسخة. واش متأكد؟', () => {
    const res = StorageService.readLocalSnapshot(key);
    if (res.ok && res.value) {
      state = migrateState(res.value);
      saveState(); renderAll();
      showToast('تم استرجاع النسخة التلقائية بنجاح');
    } else {
      Errors.capture(res.error || new Error('Empty snapshot'), 'restoreAutoBackup', 'تعذر الاسترجاع');
    }
  });
}
function saveSettings() {
  state.settings.name = document.getElementById('set-name').value.trim() || 'SANI MEHDI CHIGUER';
  state.settings.city = document.getElementById('set-city').value.trim() || 'CASABLANCA';
  state.settings.address = document.getElementById('set-address').value.trim();
  state.settings.phone = document.getElementById('set-phone').value.trim();
  state.settings.commercial = document.getElementById('set-commercial').value.trim() || 'SAID';
  state.settings.ice = document.getElementById('set-ice').value.trim();
  state.settings.returnDays = parseInt(document.getElementById('set-return-days').value, 10) || 15;
  state.settings.footerNote = document.getElementById('set-footer').value.trim();
  state.settings.allowNegativeStock = document.getElementById('set-allow-negative').checked;
  state.settings.adminPin = document.getElementById('set-admin-pin').value.trim() || '1234';
  state.settings.vendeurPin = document.getElementById('set-vendeur-pin').value.trim() || '0000';
  TenantService.syncActiveBusinessFromSettings(state);
  logAudit('تحديث الإعدادات', `المحل: ${state.settings.name}`); saveState(); loadSettingsForm(); applyRoleUI(); renderTenantUI(); showToast('تم حفظ الإعدادات والأمان');
}
function downloadCSV(fn, h, rows) {
  const blob = new Blob([CsvService.buildCsvString(h, rows)], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fn; a.click();
}
function exportStockCSV() { downloadCSV('stock.csv', ['Ref','Barcode','Name','Location','Unit','PA','PU','Stock','Min','Expiry'], state.products.map(p => [p.ref,p.barcode,p.name,p.location||'',p.baseUnit,isAdmin()?p.pa:'',p.pu,p.stock,p.min,p.expiryDate])); }
function exportSalesCSV() { downloadCSV('ventes.csv', ['BL','Date','Client','Mode','Original','Avoir','Net','Paid'], state.sales.map(s => [s.blNumber,s.date,s.client,s.mode,s.total,getSaleReturnedTotal(s.id),getSaleNetTotal(s),s.paidAmount||0])); }
function exportPurchasesCSV() { downloadCSV('achats.csv', ['Date','Ref','Supplier','Mode','Total','Paid'], state.purchases.map(p => [p.date,p.ref,p.supplier,p.mode,p.total,p.paidAmount||0])); }
function exportCustomerDebtsCSV() {
  const cMap = {};
  state.sales.forEach(s => {
    const n = s.client || 'CLIENT DIVERS';
    const net = getSaleNetTotal(s), paid = Number(s.paidAmount || 0);
    cMap[n] = cMap[n] || { orig: 0, avoir: 0, net: 0, paid: 0 };
    cMap[n].orig += Number(s.total || 0);
    cMap[n].avoir += getSaleReturnedTotal(s.id);
    cMap[n].net += net;
    cMap[n].paid += paid;
  });
  const rows = Object.entries(cMap).map(([n, v]) => {
    const rem = Math.max(0, v.net - v.paid);
    const lim = Number((state.customerLimits || {})[n] || 0);
    return [n, fmt(v.orig), fmt(v.avoir), fmt(v.net), fmt(v.paid), fmt(rem), lim > 0 ? fmt(lim) : '', rem > 0.01 ? 'كريدي' : 'خالص'];
  });
  downloadCSV('debts_clients.csv', ['Client','Total_Sales','Avoirs','Net','Paid','Remaining','CreditLimit','Status'], rows);
}
function exportBackup() {
  state.settings.lastBackupDate = todayStr(); dirtySinceExport = false; saveState();
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `sanistock-backup-${todayStr()}.json`; a.click();
  applyRoleUI(); loadSettingsForm(); showToast('تم تحميل النسخة الاحتياطية بنجاح');
}
function importBackup(e) {
  const file = e.target.files[0]; if (!file) return;
  const r = new FileReader();
  r.onload = ev => {
    try {
      const parsed = JSON.parse(ev.target.result);
      if (!parsed || !Array.isArray(parsed.products)) { showToast('ملف النسخة الاحتياطية غير صالح!'); return; }
      pendingImportData = migrateState(parsed);
      document.getElementById('import-summary').textContent = `الملف يحتوي على: ${pendingImportData.products.length} سلعة • ${(pendingImportData.sales||[]).length} فاتورة بيع • ${(pendingImportData.purchases||[]).length} فاتورة شراء.
البيانات الحالية: ${state.products.length} سلعة • ${state.sales.length} فاتورة بيع.`;
      document.getElementById('import-modal').classList.remove('hidden');
    } catch (err) { showToast('تعذرت قراءة الملف JSON'); }
  };
  r.readAsText(file);
  e.target.value = '';
}
function cancelImportBackup() {
  pendingImportData = null;
  document.getElementById('import-modal').classList.add('hidden');
}
function executeImportBackup(mode) {
  if (!pendingImportData) return;
  // Save safety snapshot first
  createDailySnapshot(false);
  if (diskDbOnline) {
    StorageService.LocalApi.createBackup().catch(err => Errors.record(err, 'preImportDiskBackup'));
  }
  if (mode === 'replace') {
    state = pendingImportData;
    logAudit('استيراد نسخة (استبدال)', `${state.products.length} منتوج / ${state.sales.length} فاتورة`);
  } else {
    // Safe merge by unique IDs (delegated to StateService — never wipes existing data!)
    StateService.mergeBackupStates(state, pendingImportData);
    logAudit('استيراد نسخة (دمج)', `إجمالي بعد الدمج: ${state.products.length} منتوج / ${state.sales.length} فاتورة`);
  }
  pendingImportData = null;
  document.getElementById('import-modal').classList.add('hidden');
  saveState(); renderAll();
  showToast(mode === 'merge' ? 'تم دمج النسخة الاحتياطية بأمان!' : 'تم استبدال البيانات بنجاح');
}
function askResetDemo() {
  askConfirm('إعادة البيانات التجريبية', 'تحذير: غادي يتمسحو جميع البيانات الحالية! واش متأكد؟', () => { state = getDefaultData(); saveState(); renderAll(); showToast('تمت إعادة البيانات التجريبية'); });
}

function renderAll() {
  loadSettingsForm(); populateCategoryFilters(); renderDashboard(); renderPosProducts(); renderCart();
  renderDevis(); renderSalesHistory(); renderStockTable(); renderPurchaseSelect(); renderPurchaseCart();
  renderPurchaseHistory(); renderExpenses(); renderPartners(); updateHeldBadge(); renderTenantUI(); renderWarehouseControls(); renderSubscriptionUI();
  if (activeTab === 'reports' && isAdmin()) renderReports();
}

// --- PHASE 2: MULTI-TENANT (BUSINESS / STORES / MEMBERSHIPS) & SUPABASE UI ---
function renderTenantUI() {
  const biz = TenantService.getActiveBusiness(state);
  const activeStore = TenantService.getActiveStore(state);
  const stores = TenantService.listStores(state, biz.id);
  const members = TenantService.listMembers(state, biz.id);

  const sel = document.getElementById('active-store-select');
  if (sel) {
    sel.innerHTML = stores.map(st =>
      `<option value="${escapeHtml(st.id)}" ${st.id === activeStore.id ? 'selected' : ''}>🏪 ${escapeHtml(st.name)} (${escapeHtml(st.code)})</option>`
    ).join('');
  }
  const bizEl = document.getElementById('tenant-biz-name');
  if (bizEl) bizEl.textContent = biz.name || '—';

  const storesEl = document.getElementById('tenant-stores-list');
  if (storesEl) {
    storesEl.innerHTML = stores.map(st => {
      const isCur = st.id === activeStore.id;
      return `<div class="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-[var(--background)] border ${isCur ? 'border-[var(--primary)]' : 'border-[var(--border)]'}">
        <div><b>${escapeHtml(st.name)}</b> <span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--sidebar)]" dir="ltr">${escapeHtml(st.code)}</span>${st.isDefault ? ' <span class="text-[10px] text-[var(--success)] font-bold">رئيسي</span>' : ''}</div>
        ${isCur
          ? '<span class="px-2 py-0.5 rounded-full bg-emerald-500/15 text-[var(--success)] text-[10px] font-bold">نشط</span>'
          : `<button type="button" onclick="switchActiveStore('${escapeHtml(st.id)}')" class="px-2 py-0.5 rounded border border-[var(--border)] font-semibold cursor-pointer">تفعيل</button>`}
      </div>`;
    }).join('');
  }

  const memEl = document.getElementById('tenant-members-list');
  if (memEl) {
    memEl.innerHTML = members.map(m => {
      const roleLabel = TenantService.ROLE_LABELS[m.role] || m.role;
      return `<div class="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-[var(--background)] border border-[var(--border)]">
        <div><b>${escapeHtml(m.displayName)}</b> <span class="text-[11px] text-[var(--muted-foreground)]">• ${escapeHtml(roleLabel)}</span></div>
        <button type="button" onclick="removeTenantMember('${escapeHtml(m.id)}')" class="px-2 py-0.5 rounded text-[var(--error)] border border-[var(--border)] text-[11px] cursor-pointer">إزالة</button>
      </div>`;
    }).join('');
  }

  const sbBadge = document.getElementById('supabase-status-badge');
  const sbUrlEl = document.getElementById('sb-url');
  const sbKeyEl = document.getElementById('sb-anon-key');
  const sbAuthEl = document.getElementById('sb-auth-status');
  const cfg = SupabaseService.getConfig();
  if (sbUrlEl && document.activeElement !== sbUrlEl) sbUrlEl.value = cfg.url || '';
  if (sbKeyEl && document.activeElement !== sbKeyEl) sbKeyEl.value = cfg.anonKey || '';
  if (sbBadge) {
    if (cfg.url && cfg.anonKey) {
      sbBadge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/15 text-[var(--success)] text-[10px] font-bold';
      sbBadge.textContent = 'مربوط (anon)';
    } else {
      sbBadge.className = 'px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold';
      sbBadge.textContent = 'الوضع المحلي';
    }
  }
  if (sbAuthEl) {
    const sess = SupabaseService.getSession();
    sbAuthEl.textContent = sess && sess.user && sess.user.email
      ? `متصل بالحساب: ${sess.user.email}`
      : 'غير مسجل الدخول.';
  }
}

function switchActiveStore(storeId) {
  const res = TenantService.setActiveStore(state, storeId);
  if (!res.ok) { showToast(res.error); return; }
  const pwh = WarehouseService.getPrimaryWarehouseForStore(state, res.store.id);
  if (pwh) {
    WarehouseService.setActiveWarehouse(state, pwh.id);
    stockViewFilter = '';
  }
  logAudit('تغيير الفرع النشط', `${res.store.name} (${res.store.code})${pwh ? ' — ' + pwh.name : ''}`);
  saveState(); renderAll();
  showToast(`المحل النشط: ${res.store.name}${pwh ? ' (' + pwh.name + ')' : ''}`);
}

function addTenantStore() {
  if (!isAdmin()) { showToast('هاد العملية خاصة بالأدمين فقط'); return; }
  const lim = SubscriptionService.checkLimit(state, 'stores');
  if (!lim.allowed) { showToast(lim.reason); return; }
  const name = document.getElementById('new-store-name').value;
  const code = document.getElementById('new-store-code').value;
  const res = TenantService.addStore(state, { name, code });
  if (!res.ok) { showToast(res.error); return; }
  document.getElementById('new-store-name').value = '';
  document.getElementById('new-store-code').value = '';
  WarehouseService.ensureWarehouseState(state);
  logAudit('إضافة محل/فرع', `${res.store.name} (${res.store.code})`);
  saveState(); renderAll();
  showToast(`تمت إضافة الفرع ومخزنه الافتراضي: ${res.store.name}`);
}

function addTenantMember() {
  if (!isAdmin()) { showToast('هاد العملية خاصة بالأدمين فقط'); return; }
  const lim = SubscriptionService.checkLimit(state, 'users');
  if (!lim.allowed) { showToast(lim.reason); return; }
  const displayName = document.getElementById('new-member-name').value;
  const role = document.getElementById('new-member-role').value;
  const res = TenantService.addMember(state, { displayName, role });
  if (!res.ok) { showToast(res.error); return; }
  document.getElementById('new-member-name').value = '';
  logAudit('إضافة عضو للفريق', `${res.member.displayName} (${res.member.role})`);
  saveState(); renderTenantUI();
  showToast(`تمت إضافة العضو: ${res.member.displayName}`);
}

function removeTenantMember(memberId) {
  if (!isAdmin()) { showToast('هاد العملية خاصة بالأدمين فقط'); return; }
  askConfirm('إزالة عضو', 'واش متأكد بغيتي تحيّد هاد العضو من المقاولة؟', () => {
    const res = TenantService.removeMember(state, memberId);
    if (!res.ok) { showToast(res.error); return; }
    logAudit('إزالة عضو', memberId);
    saveState(); renderTenantUI();
    showToast('تمت إزالة العضو');
  });
}

function saveSupabaseSettings() {
  if (!isAdmin()) { showToast('هاد الإعداد خاص بالأدمين فقط'); return; }
  const url = document.getElementById('sb-url').value;
  const key = document.getElementById('sb-anon-key').value;
  const res = SupabaseService.saveConfig(url, key);
  if (!res.ok) { showToast(res.error); return; }
  renderTenantUI();
  showToast(res.cleared ? 'تم الرجوع للوضع المحلي فقط' : 'تم حفظ رابط ومفتاح anon لـ Supabase بأمان');
}

function clearSupabaseSettings() {
  if (!isAdmin()) return;
  askConfirm('مسح ربط Supabase', 'غادي يتحيد رابط Supabase من المتصفح (البيانات المحلية غتبقى محفوظة). واش متأكد؟', () => {
    SupabaseService.saveConfig('', '');
    document.getElementById('sb-url').value = '';
    document.getElementById('sb-anon-key').value = '';
    renderTenantUI();
    showToast('تم مسح إعدادات Supabase');
  });
}

async function supabaseSignInUI() {
  const email = document.getElementById('sb-email').value.trim();
  const password = document.getElementById('sb-password').value;
  if (!email || !password) { showToast('دخل البريد الإلكتروني وكلمة المرور'); return; }
  const res = await SupabaseService.signIn(email, password);
  if (!res.ok) { showToast(`خطأ فالدخول: ${res.error}`); return; }
  document.getElementById('sb-password').value = '';
  renderTenantUI();
  showToast('تم تسجيل الدخول فـ Supabase بنجاح!');
}

async function supabaseSignUpUI() {
  const email = document.getElementById('sb-email').value.trim();
  const password = document.getElementById('sb-password').value;
  if (!email || password.length < 6) { showToast('دخل البريد وكلمة مرور من 6 أحرف على الأقل'); return; }
  const res = await SupabaseService.signUp(email, password);
  if (!res.ok) { showToast(`خطأ فالتسجيل: ${res.error}`); return; }
  document.getElementById('sb-password').value = '';
  renderTenantUI();
  showToast('تم إنشاء الحساب! تحقق من بريدك الإلكتروني إلا كان التأكيد مفعّل.');
}

async function supabaseSignOutUI() {
  await SupabaseService.signOut();
  renderTenantUI();
  showToast('تم تسجيل الخروج من Supabase');
}

// --- DAILY CASH DRAWER & END-OF-DAY SUMMARY (La Caisse) ---
function openEodModal() {
  if (!isAdmin()) { showToast('هاد التقرير خاص بالأدمين فقط'); return; }
  const d = todayStr();
  document.getElementById('eod-date').value = d;
  renderEodSummary();
  document.getElementById('eod-modal').classList.remove('hidden');
}
function saveOpeningBalance() {
  const dt = document.getElementById('eod-date').value || todayStr();
  const val = Math.max(0, parseFloat(document.getElementById('eod-opening').value) || 0);
  state.cashOpenings = state.cashOpenings || {};
  state.cashOpenings[dt] = val;
  logAudit('رصيد افتتاح الصندوق', `${fmtDate(dt)}: ${fmt(val)} DH`);
  saveState(); renderEodSummary();
  showToast('تم حفظ رصيد الافتتاح');
}
function computeEod(dt) { return FinanceService.calcDailyCashDrawer(state, dt); }
function getClosingForDate(dt) {
  return (state.cashClosings || []).find(c => c.date === dt) || null;
}
function updateClosingDiffPreview() {
  const dt = document.getElementById('eod-date').value || todayStr();
  const e = computeEod(dt);
  const raw = String(document.getElementById('eod-actual-cash').value ?? '').trim();
  const badge = document.getElementById('eod-diff-badge');
  if (!badge) return;
  if (raw === '' || isNaN(parseFloat(raw))) {
    badge.className = 'px-2 py-0.5 rounded font-bold tabular-nums text-[11px] bg-[var(--sidebar)] text-[var(--muted-foreground)]';
    badge.textContent = 'أدخل المبلغ الفعلي';
    return;
  }
  const actual = parseFloat(raw);
  const diff = Math.round((actual - e.expectedCash) * 100) / 100;
  if (Math.abs(diff) <= 0.01) {
    badge.className = 'px-2 py-0.5 rounded font-bold tabular-nums text-[11px] bg-emerald-500/15 text-[var(--success)]';
    badge.innerHTML = 'متطابق: <span dir="ltr">0.00 DH</span>';
  } else if (diff > 0) {
    badge.className = 'px-2 py-0.5 rounded font-bold tabular-nums text-[11px] bg-emerald-500/15 text-[var(--success)]';
    badge.innerHTML = `زيادة: <span dir="ltr">+${fmt(diff)} DH</span>`;
  } else {
    badge.className = 'px-2 py-0.5 rounded font-bold tabular-nums text-[11px] bg-red-500/15 text-[var(--error)]';
    badge.innerHTML = `نقصان: <span dir="ltr">${fmt(diff)} DH</span>`;
  }
}
function saveCashClosing() {
  if (!isAdmin()) { showToast('إغلاق الصندوق خاص بالأدمين فقط'); return; }
  const dt = document.getElementById('eod-date').value || todayStr();
  const raw = String(document.getElementById('eod-actual-cash').value ?? '').trim();
  if (raw === '' || !/^-?\d+(\.\d+)?$/.test(raw)) {
    showToast('⛔ أدخل المبلغ الفعلي في الدرج (أرقام فقط)'); return;
  }
  const actualCash = Math.round(parseFloat(raw) * 100) / 100;
  if (actualCash < 0) { showToast('⛔ المبلغ الفعلي ما يقدرش يكون سالب'); return; }
  const e = computeEod(dt);
  const diff = Math.round((actualCash - e.expectedCash) * 100) / 100;
  const reason = (document.getElementById('eod-closing-note').value || '').trim();
  if (Math.abs(diff) > 0.01 && !reason) {
    showToast('⛔ كاين فرق في الصندوق — كتب السبب أولاً قبل الإغلاق!'); return;
  }
  const msg = `تاريخ الإغلاق: ${fmtDate(dt)}\nالمتوقع: ${fmt(e.expectedCash)} DH\nالفعلي: ${fmt(actualCash)} DH\nالفرق: ${diff > 0 ? '+' : ''}${fmt(diff)} DH${reason ? '\nالسبب: ' + reason : ''}\nواش متأكد بغيتي تسد الصندوق وتسجل هاد الإغلاق؟`;
  askConfirm('تأكيد إغلاق الصندوق', msg, () => {
    state.cashClosings = Array.isArray(state.cashClosings) ? state.cashClosings : [];
    const rec = {
      id: 'cl' + Date.now(), date: dt, closedAt: nowStamp(), user: currentUser.name,
      opening: e.opening, expectedCash: e.expectedCash, actualCash, diff, reason,
      totalSalesDay: e.totalSalesDay, cashSales: e.cashSales, creditSales: e.creditSales,
      cashExpenses: e.cashExpenses, refundsCash: e.refundsCash, netProfitDay: e.netProfitDay
    };
    state.cashClosings.unshift(rec);
    logAudit('إغلاق الصندوق (Clôture)', `${fmtDate(dt)} — متوقع: ${fmt(e.expectedCash)} | فعلي: ${fmt(actualCash)} | فرق: ${diff > 0 ? '+' : ''}${fmt(diff)} DH${reason ? ' (' + reason + ')' : ''}`);
    saveState();
    renderEodSummary();
    showToast('تم إغلاق وحفظ الصندوق بنجاح');
  });
}
function renderCashClosingsHistory() {
  const el = document.getElementById('eod-closings-list'); if (!el) return;
  const list = state.cashClosings || [];
  if (list.length === 0) {
    el.innerHTML = '<div class="p-2.5 text-center text-[var(--muted-foreground)]">لا توجد إغلاقات صندوق مسجلة بعد.</div>';
    return;
  }
  el.innerHTML = list.slice(0, 15).map(c => {
    const diffCls = Math.abs(c.diff) <= 0.01 ? 'text-[var(--success)]' : (c.diff > 0 ? 'text-[var(--success)]' : 'text-[var(--error)]');
    const diffTxt = Math.abs(c.diff) <= 0.01 ? '0.00' : `${c.diff > 0 ? '+' : ''}${fmt(c.diff)}`;
    return `<div class="p-2 flex flex-wrap items-center justify-between gap-2">
      <div>
        <b dir="ltr">${fmtDate(c.date)}</b> <span class="text-[var(--muted-foreground)]">(${escapeHtml(c.user || '')} • <span dir="ltr">${escapeHtml((c.closedAt||'').slice(11,16))}</span>)</span>
        ${c.reason ? `<div class="text-[var(--muted-foreground)]">${escapeHtml(c.reason)}</div>` : ''}
      </div>
      <div class="text-end tabular-nums" dir="ltr">
        <span class="text-[var(--muted-foreground)]">متوقع ${fmt(c.expectedCash)} | فعلي <b>${fmt(c.actualCash)}</b></span>
        <span class="ms-2 font-bold ${diffCls}">(${diffTxt})</span>
      </div>
    </div>`;
  }).join('');
}
function renderEodSummary() {
  const dt = document.getElementById('eod-date').value || todayStr();
  const e = computeEod(dt);
  document.getElementById('eod-opening').value = e.opening;
  document.getElementById('eod-body').innerHTML = `
    <div class="grid grid-cols-2 gap-2">
      <div class="p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)]"><div class="text-[var(--muted-foreground)]">مجموع مبيعات اليوم</div><div class="font-bold text-sm tabular-nums" dir="ltr">${fmt(e.totalSalesDay)} DH</div></div>
      <div class="p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)]"><div class="text-[var(--muted-foreground)]">الربح الصافي اليومي (HT)</div><div class="font-bold text-sm tabular-nums ${e.netProfitDay>=0?'text-[var(--success)]':'text-[var(--error)]'}" dir="ltr">${fmt(e.netProfitDay)} DH</div></div>
    </div>
    <div class="border border-[var(--border)] rounded-lg divide-y divide-[var(--border)]">
      <div class="flex justify-between px-3 py-1.5"><span>رصيد الافتتاح (Opening)</span><b class="tabular-nums" dir="ltr">+${fmt(e.opening)} DH</b></div>
      <div class="flex justify-between px-3 py-1.5"><span>مبيعات نقداً (Cash Sales)</span><b class="tabular-nums text-[var(--success)]" dir="ltr">+${fmt(e.cashSales)} DH</b></div>
      <div class="flex justify-between px-3 py-1.5"><span>دفعات كريدي مستلمة نقداً</span><b class="tabular-nums text-[var(--success)]" dir="ltr">+${fmt(e.creditPaymentsCash)} DH</b></div>
      <div class="flex justify-between px-3 py-1.5"><span>مبيعات بالكريدي (غير نقدية)</span><span class="tabular-nums text-[var(--muted-foreground)]" dir="ltr">${fmt(e.creditSales)} DH</span></div>
      <div class="flex justify-between px-3 py-1.5"><span>مصاريف نقدية (Cash Expenses)</span><b class="tabular-nums text-[var(--error)]" dir="ltr">-${fmt(e.cashExpenses)} DH</b></div>
      <div class="flex justify-between px-3 py-1.5"><span>استردادات نقدية (Refunds)</span><b class="tabular-nums text-[var(--error)]" dir="ltr">-${fmt(e.refundsCash)} DH</b></div>
      ${e.lossesDay > 0 ? `<div class="flex justify-between px-3 py-1.5"><span>تالف / استعمال داخلي (تُخصم من الربح)</span><b class="tabular-nums text-[var(--error)]" dir="ltr">-${fmt(e.lossesDay)} DH</b></div>` : ''}
      <div class="flex justify-between px-3 py-2 bg-[var(--sidebar)] font-bold text-sm"><span>المتوقع في الصندوق (Expected Cash)</span><span class="tabular-nums text-[var(--primary)]" dir="ltr">${fmt(e.expectedCash)} DH</span></div>
    </div>`;
  const existingClosing = getClosingForDate(dt);
  const actEl = document.getElementById('eod-actual-cash');
  const noteEl = document.getElementById('eod-closing-note');
  if (actEl && noteEl) {
    actEl.value = existingClosing ? existingClosing.actualCash : '';
    noteEl.value = existingClosing ? (existingClosing.reason || '') : '';
  }
  updateClosingDiffPreview();
  renderCashClosingsHistory();
}
function printEodSummary() {
  const dt = document.getElementById('eod-date').value || todayStr();
  const e = computeEod(dt);
  const cl = getClosingForDate(dt);
  document.getElementById('bon-modal-heading').textContent = `تقرير آخر اليوم — ${fmtDate(dt)}`;
  document.getElementById('bon-doc-type').textContent = 'RAPPORT FIN DE JOURNEE';
  document.getElementById('bon-mode-label').textContent = 'CAISSE';
  document.getElementById('bon-mode').textContent = 'Espèces';
  document.getElementById('bon-echeance-label').textContent = 'DATE';
  document.getElementById('bon-echeance').textContent = fmtDate(dt);
  document.getElementById('bon-ref').textContent = currentUser.name;
  document.getElementById('bon-number').textContent = fmtDate(dt);
  document.getElementById('bon-date').textContent = fmtDate(dt);
  applyPrintStoreHeader();
  document.getElementById('bon-client').textContent = 'CAISSE MAGASIN';
  document.getElementById('bon-commercial').textContent = currentUser.name;
  const lines = [
    ['Ouverture Caisse', `+${fmt(e.opening)}`],
    ['Ventes Espèces', `+${fmt(e.cashSales)}`],
    ['Versements Crédit (Espèces)', `+${fmt(e.creditPaymentsCash)}`],
    ['Ventes à Crédit (hors caisse)', `${fmt(e.creditSales)}`],
    ['Dépenses Espèces', `-${fmt(e.cashExpenses)}`],
    ['Remboursements (Avoirs)', `-${fmt(e.refundsCash)}`],
    ['Bénéfice Net du Jour (HT)', `${fmt(e.netProfitDay)}`]
  ];
  if (cl) {
    lines.push(['Caisse Réelle (Comptée)', `${fmt(cl.actualCash)}`]);
    lines.push(['Écart de Caisse', `${cl.diff > 0 ? '+' : ''}${fmt(cl.diff)}`]);
  }
  document.getElementById('bon-words').textContent = '';
  document.getElementById('bon-items-tbody').innerHTML = lines.map(([l, v], idx) => `<tr class="border-b border-slate-200"><td class="px-1.5 py-1 text-center">${idx+1}</td><td class="px-1.5 py-1 font-medium">${l}</td><td class="px-1.5 py-1 text-center">—</td><td class="px-1.5 py-1 text-right">—</td><td class="px-1.5 py-1 text-right font-bold tabular-nums">${v}</td></tr>`).join('');
  document.getElementById('bon-extras').innerHTML = `<div>Total Ventes du jour (TTC): ${fmt(e.totalSalesDay)} DH${cl && cl.reason ? ` • Motif: ${escapeHtml(cl.reason)}` : ''}</div>`;
  document.getElementById('bon-net-label').textContent = cl ? 'CAISSE REELLE' : 'CAISSE ATTENDUE';
  document.getElementById('bon-net').textContent = `${fmt(cl ? cl.actualCash : e.expectedCash)} DH`;
  document.getElementById('bon-footer-note').textContent = 'تقرير إغلاق الصندوق اليومي';
  document.getElementById('bon-paper-style').value = 'ticket';
  updatePrintStyle();
  document.getElementById('bon-modal').classList.remove('hidden');
}

// --- DAMAGED GOODS & INTERNAL USE (Losses) ---
function openLossModal(productId) {
  if (!isAdmin()) { showToast('خاص بالأدمين فقط'); return; }
  const p = state.products.find(x => x.id === productId); if (!p) return;
  document.getElementById('loss-product-id').value = p.id;
  document.getElementById('loss-product-info').innerHTML = `<div><b>${escapeHtml(p.name)}</b></div><div class="text-[var(--muted-foreground)]">الستوك الحالي: <b>${fmtQty(p.stock)} ${escapeHtml(p.baseUnit||'pcs')}</b> • تكلفة الوحدة: <b>${fmt(p.pa)} DH</b></div>`;
  document.getElementById('loss-qty').value = 1;
  document.getElementById('loss-reason').value = '';
  document.getElementById('loss-modal').classList.remove('hidden');
}
function confirmLoss() {
  const p = state.products.find(x => x.id === document.getElementById('loss-product-id').value); if (!p) return;
  const qty = parseFloat(document.getElementById('loss-qty').value) || 0;
  if (qty <= 0) { showToast('أدخل كمية صحيحة أكبر من 0'); return; }
  if (qty > p.stock + 0.0001) { showToast(`⛔ الكمية أكبر من الستوك المتوفر (${fmtQty(p.stock)})`); return; }
  const type = document.getElementById('loss-type').value;
  const reason = (document.getElementById('loss-reason').value || type).trim();
  const costTotal = Math.round(qty * Number(p.pa || 0) * 100) / 100;
  askConfirm('تأكيد خصم تالف / استعمال داخلي', `سيتم خصم ${fmtQty(qty)} ${p.baseUnit||'pcs'} من "${p.name}".
تكلفة الخسارة المسجلة: ${fmt(costTotal)} DH (لا تحسب كمبيعات).`, () => {
    const lStoreId = activeStoreId(), lWhId = activeWhId();
    const beforeQ = WarehouseService.getStock(state, p.id, lWhId);
    const newQ = WarehouseService.setStock(state, p.id, Math.max(0, beforeQ - qty), lWhId);
    state.losses = Array.isArray(state.losses) ? state.losses : [];
    state.losses.unshift({ id: 'ls' + Date.now(), date: todayStr(), storeId: lStoreId, warehouseId: lWhId, type, productId: p.id, name: p.name, qty, unitCost: Number(p.pa || 0), costTotal, reason, user: currentUser.name });
    logMovement('LOSS', p.name, -qty, `${type} — ${reason}`, { productId: p.id, oldQty: beforeQ, newQty: newQ, reason: `${type} — ${reason}`, storeId: lStoreId, warehouseId: lWhId });
    logAudit('تسجيل تالف/خسارة', `${p.name}: -${fmtQty(qty)} (${fmt(costTotal)} DH) — ${type}`);
    saveState(); document.getElementById('loss-modal').classList.add('hidden'); renderAll();
    showToast(`تم خصم ${fmtQty(qty)} وتسجيل خسارة ${fmt(costTotal)} DH`);
  });
}

// --- OFFLINE CODE-39 SVG BARCODE GENERATOR & PRICE LABELS ---
const C39 = {
  '0':'nnnwwnwnn','1':'wnnwnnnnw','2':'nnwwnnnnw','3':'wnwwnnnnn','4':'nnnwwnnnw','5':'wnnwwnnnn','6':'nnwwwnnnn','7':'nnnwnnwnw','8':'wnnwnnwnn','9':'nnwwnnwnn',
  'A':'wnnnnwnnw','B':'nnwnnwnnw','C':'wnwnnwnnn','D':'nnnnwwnnw','E':'wnnnwwnnn','F':'nnwnwwnnn','G':'nnnnnwwnw','H':'wnnnnwwnn','I':'nnwnnwwnn','J':'nnnnwwwnn',
  'K':'wnnnnnnww','L':'nnwnnnnww','M':'wnwnnnnwn','N':'nnnnwnnww','O':'wnnnwnnwn','P':'nnwnwnnwn','Q':'nnnnnnwww','R':'wnnnnnwwn','S':'nnwnnnwwn','T':'nnnnwnwwn',
  'U':'wwnnnnnnw','V':'nwwnnnnnw','W':'wwwnnnnnn','X':'nwnnwnnnw','Y':'wwnnwnnnn','Z':'nwwnwnnnn','-':'nwnnnnwnw','.':'wwnnnnwnn',' ':'nwwnnnwnn','*':'nwnnwnwnn'
};
function renderBarcodeSVG(raw) {
  const code = String(raw || '').toUpperCase().replace(/[^0-9A-Z\-. ]/g, '').trim() || '000000';
  const full = `*${code}*`;
  let x = 4, rects = '';
  for (let i = 0; i < full.length; i++) {
    const pat = C39[full[i]] || C39['0'];
    for (let j = 0; j < 9; j++) {
      const w = pat[j] === 'w' ? 3 : 1;
      if (j % 2 === 0) rects += `<rect x="${x}" y="2" width="${w}" height="32" fill="#111827"/>`;
      x += w;
    }
    x += 1;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + 4} 36" class="w-full max-w-[180px] h-9 mx-auto">${rects}</svg>`;
}
function openLabelsModal(productId = '') {
  const sel = document.getElementById('lbl-product');
  sel.innerHTML = `<option value="__ALL__">كل المنتوجات (ملصق لكل سلعة)</option>` +
    state.products.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${escapeHtml(p.ref||'')})</option>`).join('');
  sel.value = productId || '__ALL__';
  document.getElementById('lbl-count').value = 1;
  renderLabelsPreview();
  document.getElementById('labels-modal').classList.remove('hidden');
}
function autoGenerateMissingBarcodes() {
  let added = 0;
  const used = new Set(state.products.map(p => (p.barcode || '').trim()).filter(Boolean));
  let seq = 200000000001;
  state.products.forEach(p => {
    if (!p.barcode || !p.barcode.trim()) {
      while (used.has(String(seq))) seq++;
      p.barcode = String(seq); used.add(p.barcode); added++;
    }
  });
  if (added > 0) { logAudit('توليد باركود تلقائي', `${added} منتوج`); saveState(); renderAll(); renderLabelsPreview(); showToast(`تم توليد ${added} باركود جديد!`); }
  else showToast('جميع المنتوجات عندها باركود بالفعل!');
}
function buildLabelsHtml() {
  const pick = document.getElementById('lbl-product').value;
  const count = Math.min(60, Math.max(1, parseInt(document.getElementById('lbl-count').value, 10) || 1));
  const showBc = document.getElementById('lbl-show-barcode').checked;
  const useWs = document.getElementById('lbl-use-wholesale').checked;
  const list = pick === '__ALL__' ? state.products : state.products.filter(p => p.id === pick);
  const cards = [];
  list.forEach(p => {
    const price = (useWs && Number(p.wholesalePrice) > 0) ? p.wholesalePrice : p.pu;
    const bc = (p.barcode || p.ref || p.id).trim();
    for (let k = 0; k < count; k++) {
      cards.push(`<div class="bg-white text-slate-900 border border-slate-400 rounded p-2 text-center space-y-1 break-inside-avoid">
        <div class="text-[11px] font-bold leading-tight line-clamp-2">${escapeHtml(p.name)}</div>
        <div class="text-base font-extrabold tabular-nums" dir="ltr">${fmt(price)} DH${useWs&&p.wholesalePrice>0?' <span class="text-[9px]">(Gros)</span>':''}</div>
        ${showBc ? `${renderBarcodeSVG(bc)}<div class="text-[9px] font-mono tracking-wider" dir="ltr">${escapeHtml(bc)}</div>` : ''}
        ${p.location ? `<div class="text-[9px] text-slate-500">${escapeHtml(p.location)}</div>` : ''}
      </div>`);
    }
  });
  return cards.join('');
}
function renderLabelsPreview() {
  document.getElementById('labels-preview').innerHTML = buildLabelsHtml();
}
function printLabelsSheet() {
  document.getElementById('bon-modal-heading').textContent = 'طباعة ملصقات الباركود والأثمنة';
  document.getElementById('bon-doc-type').textContent = 'ETIQUETTES';
  document.getElementById('bon-mode-label').textContent = 'STORE';
  document.getElementById('bon-mode').textContent = state.settings.name;
  document.getElementById('bon-echeance-label').textContent = 'DATE';
  document.getElementById('bon-echeance').textContent = fmtDate(todayStr());
  document.getElementById('bon-ref').textContent = 'SHELF LABELS';
  document.getElementById('bon-number').textContent = state.products.length + ' art.';
  document.getElementById('bon-date').textContent = fmtDate(todayStr());
  document.getElementById('bon-store-name').textContent = state.settings.name;
  document.getElementById('bon-store-city').textContent = state.settings.city;
  document.getElementById('bon-store-meta').textContent = '';
  document.getElementById('bon-client-label').textContent = 'ARTICLES';
  document.getElementById('bon-client').textContent = 'RAYONS MAGASIN';
  document.getElementById('bon-commercial').textContent = '';
  document.getElementById('bon-words').textContent = '';
  document.getElementById('bon-items-tbody').innerHTML = `<tr><td colspan="5" class="p-2"><div class="grid grid-cols-3 gap-2">${buildLabelsHtml()}</div></td></tr>`;
  document.getElementById('bon-extras').innerHTML = '';
  document.getElementById('bon-net-label').textContent = 'LABELS';
  document.getElementById('bon-net').textContent = '';
  document.getElementById('bon-footer-note').textContent = '';
  document.getElementById('bon-paper-style').value = 'white';
  updatePrintStyle();
  document.getElementById('labels-modal').classList.add('hidden');
  document.getElementById('bon-modal').classList.remove('hidden');
}

// --- WHATSAPP SUMMARY SHARING ---
function openWhatsAppModal(title, text) {
  document.getElementById('wa-title').textContent = title;
  document.getElementById('wa-text').value = text;
  document.getElementById('wa-modal').classList.remove('hidden');
}
function shareCurrentDocWhatsApp() {
  if (!lastPrintedDoc) return;
  const { doc, type } = lastPrintedDoc;
  const lines = [
    `*${state.settings.name}* (${state.settings.city})${state.settings.address ? `\n📍 ${state.settings.address}` : ''}`,
    `📄 ${type}: *${type === 'AVOIR' ? doc.number : (doc.blNumber || doc.number)}*`,
    `📅 التاريخ: ${fmtDate(doc.date)}`,
    `👤 الزبون: ${doc.client || 'CLIENT'}`,
    `------------------`
  ];
  (doc.items || []).forEach(it => {
    const netLine = Math.max(0, it.qty * it.pu - Number(it.discount || 0));
    lines.push(`• ${it.name} (${fmtQty(it.qty)} × ${fmt(it.pu)}) = ${fmt(netLine)} DH`);
  });
  lines.push(`------------------`);
  lines.push(`💰 المجموع: *${fmt(doc.total)} DH*`);
  if (type !== 'DEVIS' && type !== 'AVOIR' && doc.id && state.sales.some(s => s.id === doc.id)) {
    const rem = Math.max(0, getSaleNetTotal(doc) - Number(doc.paidAmount || 0));
    lines.push(`✅ المدفوع: ${fmt(doc.paidAmount || 0)} DH`);
    lines.push(`⏳ الباقي: *${fmt(rem)} DH*`);
  }
  if (state.settings.phone) lines.push(`📞 ${state.settings.phone}`);
  openWhatsAppModal('📲 مشاركة الوثيقة عبر WhatsApp', lines.join('\n'));
}
function shareClientCreditWhatsApp(name) {
  const sales = state.sales.filter(s => (s.client || 'CLIENT DIVERS') === name);
  const total = sales.reduce((s, x) => s + getSaleNetTotal(x), 0);
  const paid = sales.reduce((s, x) => s + Number(x.paidAmount || 0), 0);
  const rem = Math.max(0, total - paid);
  const text = [
    `السلام عليكم ${name}،`,
    `تذكير بحسابكم لدى *${state.settings.name}* (${fmtDate(todayStr())}):`,
    `• مجموع الفواتير الصافي: ${fmt(total)} DH`,
    `• مجموع المدفوعات: ${fmt(paid)} DH`,
    `• *الباقي للأداء (الكريدي): ${fmt(rem)} DH*`,
    state.settings.phone ? `📞 للاستفسار: ${state.settings.phone}` : '',
    `شكراً لتعاملكم معنا!`
  ].filter(Boolean).join('\n');
  openWhatsAppModal(`📲 ملخص حساب ${name}`, text);
}
function copyWhatsAppText() {
  const el = document.getElementById('wa-text');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(el.value).then(() => showToast('تم نسخ النص — الصقو فـ WhatsApp!')).catch(() => { el.select(); document.execCommand('copy'); showToast('تم نسخ النص!'); });
  } else { el.select(); document.execCommand('copy'); showToast('تم نسخ النص!'); }
}
function openWhatsAppLink() {
  const phone = (document.getElementById('wa-phone').value || '').replace(/[^0-9]/g, '');
  const text = encodeURIComponent(document.getElementById('wa-text').value || '');
  const url = phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
  window.open(url, '_blank', 'noopener');
}

// --- AUTO RESTOCK LIST (Grouped by Supplier) ---
function getRestockGroups() { return InventoryService.getRestockGroups(state.products); }
function openRestockModal() {
  const groups = getRestockGroups();
  const supNames = Object.keys(groups);
  if (supNames.length === 0) {
    document.getElementById('restock-body').innerHTML = '<div class="p-6 text-center text-[var(--success)] font-bold">ممتاز! ما كاين حتى منتوج ناقص فالمخزن.</div>';
    document.getElementById('restock-total').textContent = '';
  } else {
    let grandTotal = 0;
    document.getElementById('restock-body').innerHTML = supNames.map(sup => {
      const rows = groups[sup];
      const sub = rows.reduce((s, r) => s + r.estCost, 0);
      grandTotal += sub;
      return `<div class="border border-[var(--border)] rounded-lg overflow-hidden">
        <div class="bg-[var(--sidebar)] px-3 py-1.5 font-bold flex justify-between"><span>🏭 المورد: ${escapeHtml(sup)}</span><span dir="ltr">تقدير: ${fmt(sub)} DH</span></div>
        <table class="w-full text-xs">
          <thead class="text-[var(--muted-foreground)] border-b border-[var(--border)]"><tr><th class="p-1.5 text-start">السلعة</th><th class="p-1.5 text-center">الحالي</th><th class="p-1.5 text-center">الحد الأدنى</th><th class="p-1.5 text-center">الكمية المقترحة</th><th class="p-1.5 text-end">التكلفة التقديرية</th></tr></thead>
          <tbody class="divide-y divide-[var(--border)]">${rows.map(r => `<tr><td class="p-1.5 font-medium">${escapeHtml(r.name)}</td><td class="p-1.5 text-center font-bold ${r.stock<=0?'text-[var(--error)]':'text-[var(--warning)]'}" dir="ltr">${fmtQty(r.stock)}</td><td class="p-1.5 text-center" dir="ltr">${r.min}</td><td class="p-1.5 text-center font-bold text-[var(--primary)]" dir="ltr">${r.orderQty} ${escapeHtml(r.baseUnit||'pcs')}</td><td class="p-1.5 text-end tabular-nums" dir="ltr">${fmt(r.estCost)} DH</td></tr>`).join('')}</tbody>
        </table>
      </div>`;
    }).join('');
    document.getElementById('restock-total').textContent = `إجمالي التقدير للشراء: ${fmt(grandTotal)} DH`;
  }
  document.getElementById('restock-modal').classList.remove('hidden');
}
function exportRestockCSV() {
  const groups = getRestockGroups();
  const rows = [];
  Object.entries(groups).forEach(([sup, items]) => items.forEach(r => rows.push([sup, r.ref, r.name, r.stock, r.min, r.orderQty, r.baseUnit || 'pcs', fmt(r.pa), fmt(r.estCost)])));
  downloadCSV('restock_list.csv', ['Supplier','Ref','Product','Stock','Min','Suggested_Qty','Unit','PA','Est_Cost'], rows);
}
function printRestockList() {
  const body = document.getElementById('restock-body').innerHTML;
  document.getElementById('bon-modal-heading').textContent = 'طباعة لائحة النواقص وطلبات الشراء';
  document.getElementById('bon-doc-type').textContent = 'LISTE DE REAPPRO';
  document.getElementById('bon-mode-label').textContent = 'DATE';
  document.getElementById('bon-mode').textContent = fmtDate(todayStr());
  document.getElementById('bon-echeance-label').textContent = 'MAGASIN';
  document.getElementById('bon-echeance').textContent = state.settings.name;
  document.getElementById('bon-ref').textContent = 'STOCK <= MIN';
  document.getElementById('bon-number').textContent = fmtDate(todayStr());
  document.getElementById('bon-date').textContent = fmtDate(todayStr());
  applyPrintStoreHeader();
  document.getElementById('bon-client-label').textContent = 'MAGASIN';
  document.getElementById('bon-client').textContent = 'COMMANDES FOURNISSEURS';
  document.getElementById('bon-commercial').textContent = currentUser.name;
  document.getElementById('bon-words').textContent = '';
  document.getElementById('bon-items-tbody').innerHTML = `<tr><td colspan="5" class="p-2" dir="rtl">${body}</td></tr>`;
  document.getElementById('bon-extras').innerHTML = '';
  document.getElementById('bon-net-label').textContent = 'ESTIMATION';
  document.getElementById('bon-net').textContent = document.getElementById('restock-total').textContent;
  document.getElementById('bon-footer-note').textContent = 'لائحة النواقص التلقائية';
  document.getElementById('bon-paper-style').value = 'white';
  updatePrintStyle();
  document.getElementById('restock-modal').classList.add('hidden');
  document.getElementById('bon-modal').classList.remove('hidden');
}

// --- GLOBAL KEYBOARD SHORTCUTS (F2 search, F9 complete sale, Esc close modals) ---
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    ['product-modal','inventaire-modal','role-modal','alerts-modal','avoirs-modal','return-modal','statement-modal','payment-modal','expense-modal','movements-modal','convert-devis-modal','bon-modal','eod-modal','import-modal','limit-modal','loss-modal','labels-modal','wa-modal','restock-modal','held-modal','supplier-modal','bulk-import-modal','bulk-summary-modal','degroup-modal','image-preview-modal','warehouses-modal','transfer-modal','transfers-history-modal','install-help-modal'].forEach(id => {
      const m = document.getElementById(id); if (m) m.classList.add('hidden');
    });
    closeMobileMenu();
    closeConfirm(false);
  } else if (ev.key === 'F2') {
    ev.preventDefault();
    switchTab('sales');
    setTimeout(() => { const el = document.getElementById('pos-search'); if (el) { el.focus(); el.select(); } }, 30);
  } else if (ev.key === 'F9' && activeTab === 'sales') {
    const anyOpen = ['product-modal','inventaire-modal','role-modal','confirm-modal','bon-modal','supplier-modal','bulk-import-modal','bulk-summary-modal','degroup-modal'].some(id => {
      const m = document.getElementById(id); return m && !m.classList.contains('hidden');
    });
    if (!anyOpen) {
      ev.preventDefault();
      if (builderMode === 'devis') saveAsDevis(); else finalizeSale();
    }
  }
});

window.addEventListener('beforeunload', (e) => { if (dirtySinceExport && isAdmin()) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('themechange', () => { if (activeTab === 'reports' && isAdmin()) renderReports(); });
window.addEventListener('resize', () => { if (activeTab === 'reports' && isAdmin()) renderReports(); });

// --- BULK IMPORT (CSV / XLSX) FOR PRODUCTS & SUPPLIERS (100% OFFLINE) ---
const PRODUCT_TEMPLATE_HEADERS = CsvService.PRODUCT_TEMPLATE_HEADERS;
const SUPPLIER_TEMPLATE_HEADERS = CsvService.SUPPLIER_TEMPLATE_HEADERS;

let bulkImportCtx = null; // { kind, fileName, rows, newSuppliers }
let bulkImportInFlight = false;

function downloadProductsTemplate() {
  downloadCSV('template_products.csv', PRODUCT_TEMPLATE_HEADERS, []);
  showToast('تم تحميل نموذج المنتوجات (UTF-8 BOM)');
}
function downloadSuppliersTemplate() {
  downloadCSV('template_suppliers.csv', SUPPLIER_TEMPLATE_HEADERS, []);
  showToast('تم تحميل نموذج الموردين (UTF-8 BOM)');
}

const normalizeHeaderKey = CsvService.normalizeHeaderKey;
const detectCsvDelimiter = CsvService.detectCsvDelimiter;
const parseCsvText = CsvService.parseCsvText;
const findHeaderIndexes = CsvService.findHeaderIndexes;
function validateBulkRows(kind, matrix) { return CsvService.validateBulkRows(kind, matrix, state); }

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذرت قراءة الملف من الجهاز.'));
    reader.readAsDataURL(file);
  });
}

function readFileAsTextUtf8(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذرت قراءة ملف CSV.'));
    reader.readAsText(file, 'UTF-8');
  });
}

async function handleBulkFileInput(event, kind) {
  if (!isAdmin()) { showToast('الاستيراد الجماعي خاص بالأدمين فقط'); event.target.value = ''; return; }
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (ext === 'xls') {
    showToast('صيغة Excel القديمة (.xls) غير مدعومة. احفظ الملف بصيغة .xlsx أو CSV (UTF-8).');
    return;
  }
  if (ext !== 'csv' && ext !== 'xlsx') {
    showToast('يرجى اختيار ملف بصيغة .xlsx أو .csv فقط.');
    return;
  }
  try {
    let matrix = [];
    if (ext === 'csv') {
      const txt = await readFileAsTextUtf8(file);
      matrix = parseCsvText(txt);
    } else {
      const b64 = await readFileAsBase64(file);
      let apiRes;
      try {
        apiRes = await StorageService.LocalApi.parseXlsx(b64);
      } catch (netErr) {
        Errors.capture(netErr, 'parseXlsx', 'قراءة ملفات .xlsx تتطلب تشغيل البرنامج عبر الخادم المحلي (start.bat)، أو احفظ الملف بصيغة CSV.');
        return;
      }
      if (!apiRes.ok || !apiRes.data.ok) {
        showToast(apiRes.data.error || 'تعذرت قراءة ملف Excel (.xlsx)');
        return;
      }
      matrix = apiRes.data.rows || [];
    }
    const validated = validateBulkRows(kind, matrix);
    if (!validated.ok) {
      showToast(validated.error);
      return;
    }
    bulkImportCtx = { kind, fileName: file.name, rows: validated.rows, newSuppliers: validated.newSuppliers };
    // Reset controls
    const skipRadio = document.querySelector('input[name="bulk-dup-policy"][value="skip"]');
    if (skipRadio) skipRadio.checked = true;
    document.getElementById('bulk-modal-title').textContent = kind === 'products' ? 'معاينة استيراد المنتوجات (Excel / CSV)' : 'معاينة استيراد الموردين (Excel / CSV)';
    document.getElementById('bulk-file-meta').textContent = `الملف: ${file.name} • عدد السطور المقروءة: ${validated.rows.length}`;
    document.getElementById('bulk-dup-label').textContent = kind === 'products' ? 'في حالة تكرار الكودبار:' : 'في حالة تكرار اسم المورد:';
    document.getElementById('bulk-dup-skip-text').textContent = 'تجاهل المكرر (Skip)';
    document.getElementById('bulk-dup-update-text').textContent = kind === 'products' ? 'تحديث الأثمنة والكمية فقط (Update)' : 'تحديث بيانات المورد (Update)';
    const supWrap = document.getElementById('bulk-add-sups-wrap');
    const supChk = document.getElementById('bulk-add-new-suppliers');
    if (kind === 'products' && validated.newSuppliers.length > 0) {
      supWrap.classList.remove('hidden');
      supChk.checked = true;
      document.getElementById('bulk-add-sups-label').textContent = `إضافة الموردين الجدد تلقائياً (${validated.newSuppliers.length}): ${validated.newSuppliers.slice(0, 3).join('، ')}${validated.newSuppliers.length > 3 ? '...' : ''}`;
    } else {
      supWrap.classList.add('hidden');
    }
    renderBulkPreviewTable();
    document.getElementById('bulk-import-modal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message || 'خطأ غير متوقع أثناء قراءة الملف');
  }
}

function getBulkDupPolicy() {
  const checked = document.querySelector('input[name="bulk-dup-policy"]:checked');
  return checked ? checked.value : 'skip';
}

function renderBulkPreviewTable() {
  if (!bulkImportCtx) return;
  const { kind, rows } = bulkImportCtx;
  const policy = getBulkDupPolicy();
  const newCount = rows.filter(r => r.status === 'new').length;
  const dupCount = rows.filter(r => r.status === 'duplicate').length;
  const errCount = rows.filter(r => r.status === 'error').length;
  const warnCount = rows.filter(r => r.status !== 'error' && r.warnings.length > 0).length;
  const actionable = newCount + (policy === 'update' ? dupCount : 0);

  document.getElementById('bulk-stats-bar').innerHTML = [
    `<span class="px-2 py-1 rounded bg-emerald-500/15 text-[var(--success)]">🟢 جديد: ${newCount}</span>`,
    `<span class="px-2 py-1 rounded bg-amber-500/15 text-[var(--warning)]">🟡 مكرر: ${dupCount} (${policy === 'update' ? 'سيُحدَّث' : 'سيُتجاهَل'})</span>`,
    `<span class="px-2 py-1 rounded bg-red-500/15 text-[var(--error)]">🔴 خطأ: ${errCount}</span>`,
    warnCount > 0 ? `<span class="px-2 py-1 rounded bg-amber-500/10 text-[var(--warning)]">⚠ تنبيه سعر: ${warnCount}</span>` : ''
  ].filter(Boolean).join('');

  const confirmBtn = document.getElementById('bulk-confirm-btn');
  confirmBtn.disabled = actionable === 0;
  confirmBtn.classList.toggle('opacity-50', actionable === 0);
  confirmBtn.textContent = actionable > 0 ? `✓ تأكيد الاستيراد (${actionable})` : 'لا توجد سطور صالحة للاستيراد';

  if (kind === 'products') {
    document.getElementById('bulk-preview-thead').innerHTML = `<tr>
      <th class="p-1.5 text-center">#</th>
      <th class="p-1.5 text-start">الحالة</th>
      <th class="p-1.5 text-start">الاسم</th>
      <th class="p-1.5 text-start">الكودبار</th>
      <th class="p-1.5 text-start">التصنيف / الوحدة</th>
      <th class="p-1.5 text-end">شراء</th>
      <th class="p-1.5 text-end">بيع</th>
      <th class="p-1.5 text-end">جملة</th>
      <th class="p-1.5 text-center">الكمية</th>
      <th class="p-1.5 text-center">الحد</th>
      <th class="p-1.5 text-start">المورد</th>
      <th class="p-1.5 text-start">ملاحظات / سبب الخطأ</th>
    </tr>`;
    document.getElementById('bulk-preview-tbody').innerHTML = rows.map(r => {
      const d = r.data;
      const rowCls = r.status === 'error' ? 'bg-red-500/10' : (r.status === 'duplicate' ? 'bg-amber-500/10' : '');
      const badge = r.status === 'error'
        ? '<span class="font-bold text-[var(--error)]">🔴 خطأ</span>'
        : (r.status === 'duplicate'
          ? `<span class="font-bold text-[var(--warning)]">🟡 ${policy === 'update' ? 'تحديث' : 'تجاهل'}</span>`
          : '<span class="font-bold text-[var(--success)]">🟢 جديد</span>');
      const notes = [];
      if (r.errors.length) notes.push(`<span class="text-[var(--error)] font-semibold">${escapeHtml(r.errors.join(' • '))}</span>`);
      if (r.status === 'duplicate') notes.push(`موجود: ${escapeHtml(r.existingName)} (ستوك ${fmtQty(r.existingStock)})`);
      if (r.warnings.length) notes.push(`<span class="text-[var(--warning)]">⚠ ${escapeHtml(r.warnings.join(' • '))}</span>`);
      return `<tr class="${rowCls}">
        <td class="p-1.5 text-center font-mono" dir="ltr">${r.lineNo}</td>
        <td class="p-1.5 whitespace-nowrap">${badge}</td>
        <td class="p-1.5 font-semibold">${escapeHtml(d.name || '—')}</td>
        <td class="p-1.5 font-mono" dir="ltr">${escapeHtml(d.barcode || '—')}</td>
        <td class="p-1.5">${escapeHtml(d.category)} / ${escapeHtml(d.baseUnit)}</td>
        <td class="p-1.5 text-end tabular-nums" dir="ltr">${fmt(d.pa)}</td>
        <td class="p-1.5 text-end tabular-nums font-semibold" dir="ltr">${fmt(d.pu)}</td>
        <td class="p-1.5 text-end tabular-nums" dir="ltr">${d.wholesalePrice > 0 ? fmt(d.wholesalePrice) : '—'}</td>
        <td class="p-1.5 text-center tabular-nums" dir="ltr">${fmtQty(d.stock)}</td>
        <td class="p-1.5 text-center tabular-nums" dir="ltr">${fmtQty(d.min)}</td>
        <td class="p-1.5">${escapeHtml(d.supplier || '—')}</td>
        <td class="p-1.5">${notes.join(' | ') || '—'}</td>
      </tr>`;
    }).join('');
  } else {
    document.getElementById('bulk-preview-thead').innerHTML = `<tr>
      <th class="p-1.5 text-center">#</th>
      <th class="p-1.5 text-start">الحالة</th>
      <th class="p-1.5 text-start">الاسم</th>
      <th class="p-1.5 text-start">الهاتف</th>
      <th class="p-1.5 text-start">العنوان</th>
      <th class="p-1.5 text-end">الرصيد الافتتاحي</th>
      <th class="p-1.5 text-start">ملاحظات</th>
      <th class="p-1.5 text-start">سبب الخطأ / تنبيه</th>
    </tr>`;
    document.getElementById('bulk-preview-tbody').innerHTML = rows.map(r => {
      const d = r.data;
      const rowCls = r.status === 'error' ? 'bg-red-500/10' : (r.status === 'duplicate' ? 'bg-amber-500/10' : '');
      const badge = r.status === 'error'
        ? '<span class="font-bold text-[var(--error)]">🔴 خطأ</span>'
        : (r.status === 'duplicate'
          ? `<span class="font-bold text-[var(--warning)]">🟡 ${policy === 'update' ? 'تحديث' : 'تجاهل'}</span>`
          : '<span class="font-bold text-[var(--success)]">🟢 جديد</span>');
      const msg = r.errors.length
        ? `<span class="text-[var(--error)] font-semibold">${escapeHtml(r.errors.join(' • '))}</span>`
        : (r.status === 'duplicate' ? 'مورد موجود ديجا بنفس الاسم' : '—');
      return `<tr class="${rowCls}">
        <td class="p-1.5 text-center font-mono" dir="ltr">${r.lineNo}</td>
        <td class="p-1.5 whitespace-nowrap">${badge}</td>
        <td class="p-1.5 font-semibold">${escapeHtml(d.name || '—')}</td>
        <td class="p-1.5 font-mono" dir="ltr">${escapeHtml(d.phone || '—')}</td>
        <td class="p-1.5">${escapeHtml(d.address || '—')}</td>
        <td class="p-1.5 text-end tabular-nums" dir="ltr">${fmt(d.openingBalance)} DH</td>
        <td class="p-1.5">${escapeHtml(d.notes || '—')}</td>
        <td class="p-1.5">${msg}</td>
      </tr>`;
    }).join('');
  }
}

function closeBulkImportModal() {
  bulkImportCtx = null;
  document.getElementById('bulk-import-modal').classList.add('hidden');
}

function generateUniqueBulkRef(existingRefs) {
  let n = state.products.length + 1;
  while (existingRefs.has(`IMP-${String(n).padStart(3, '0')}`.toLowerCase())) n++;
  const ref = `IMP-${String(n).padStart(3, '0')}`;
  existingRefs.add(ref.toLowerCase());
  return ref;
}

function confirmBulkImport() {
  if (!isAdmin() || !bulkImportCtx || bulkImportInFlight) return;
  const ctx = bulkImportCtx;
  const policy = getBulkDupPolicy();
  const addNewSups = ctx.kind === 'products' && document.getElementById('bulk-add-new-suppliers').checked;
  const newCount = ctx.rows.filter(r => r.status === 'new').length;
  const dupCount = ctx.rows.filter(r => r.status === 'duplicate').length;
  const errCount = ctx.rows.filter(r => r.status === 'error').length;
  const updateCount = policy === 'update' ? dupCount : 0;
  if (newCount + updateCount === 0) { showToast('لا توجد سطور صالحة للاستيراد'); return; }

  const label = ctx.kind === 'products' ? 'منتوج' : 'مورد';
  const confirmMsg = `سيتم إضافة ${newCount} ${label}${updateCount > 0 ? ` وتحديث ${updateCount}` : ''}${errCount > 0 ? ` وتجاهل ${errCount} بسبب أخطاء` : ''}.\nالبيانات القديمة غتبقى محفوظة، وغتتاخد نسخة احتياطية للأمان قبل الحفظ. واش متأكد؟`;
  askConfirm('تأكيد الاستيراد الجماعي', confirmMsg, () => {
    if (bulkImportInFlight) return;
    bulkImportInFlight = true;
    try {
      // Pre-import safety backup (localStorage + disk if online)
      createDailySnapshot(false);
      if (diskDbOnline) {
        StorageService.LocalApi.createBackup().catch(err => Errors.record(err, 'preBulkDiskBackup'));
      }

      let added = 0, updated = 0, skippedDup = 0, skippedErr = 0, addedSups = 0;
      const nowId = Date.now();
      state.suppliers = Array.isArray(state.suppliers) ? state.suppliers : [];

      if (ctx.kind === 'products') {
        const existingRefs = new Set(state.products.map(p => String(p.ref || '').toLowerCase()));
        const existingSupNames = new Set(state.suppliers.map(s => String(s.name || '').toLowerCase()));
        ctx.rows.forEach((r, idx) => {
          if (r.status === 'error') { skippedErr++; return; }
          const d = r.data;
          if (r.status === 'duplicate') {
            if (policy !== 'update') { skippedDup++; return; }
            const target = state.products.find(p => p.id === r.existingId);
            if (!target) { skippedErr++; return; }
            const oldStock = Number(target.stock || 0);
            if (d.paProvided) target.pa = d.pa;
            if (d.puProvided) target.pu = d.pu;
            if (d.wsProvided) target.wholesalePrice = d.wholesalePrice;
            if (d.stockProvided) {
              const whId = activeWhId();
              const prevQ = WarehouseService.getStock(state, target.id, whId);
              const savedQ = WarehouseService.setStock(state, target.id, fmtQty(d.stock), whId);
              const diff = fmtQty(savedQ - prevQ);
              if (diff !== 0) {
                logMovement('INV', target.name, diff, `استيراد جماعي — تحديث (${fmtQty(prevQ)} → ${savedQ})`, { productId: target.id, oldQty: prevQ, newQty: savedQ, reason: 'استيراد جماعي', warehouseId: whId });
              }
            }
            updated++;
          } else {
            const np = {
              id: `p_imp_${nowId}_${idx}`,
              ref: generateUniqueBulkRef(existingRefs),
              barcode: d.barcode,
              name: d.name,
              category: d.category,
              location: '',
              supplier: d.supplier,
              baseUnit: d.baseUnit,
              packUnit: '',
              packSize: 1,
              pa: d.pa,
              pu: d.pu,
              wholesalePrice: d.wholesalePrice,
              stock: fmtQty(d.stock),
              min: fmtQty(d.min),
              expiryDate: ''
            };
            state.products.unshift(np);
            WarehouseService.setStock(state, np.id, np.stock, activeWhId());
            if (np.stock > 0) logMovement('IN', np.name, np.stock, `استيراد جماعي (${ctx.fileName})`, { productId: np.id, oldQty: 0, newQty: np.stock, reason: 'استيراد جماعي', warehouseId: activeWhId() });
            added++;
          }
          if (addNewSups && d.supplier && !existingSupNames.has(d.supplier.toLowerCase())) {
            existingSupNames.add(d.supplier.toLowerCase());
            state.suppliers.push({ id: `sup_imp_${nowId}_${addedSups}`, name: d.supplier, phone: '', address: '', openingBalance: 0, notes: '' });
            addedSups++;
          }
        });
        logAudit('استيراد جماعي للمنتوجات', `${ctx.fileName}: +${added} جديد، ${updated} تحديث، ${skippedDup} مكرر متجاهَل، ${skippedErr} خطأ${addedSups ? `، +${addedSups} مورد` : ''}`);
      } else {
        ctx.rows.forEach((r, idx) => {
          if (r.status === 'error') { skippedErr++; return; }
          const d = r.data;
          if (r.status === 'duplicate') {
            if (policy !== 'update') { skippedDup++; return; }
            const target = state.suppliers.find(s => s.id === r.existingId);
            if (!target) { skippedErr++; return; }
            if (d.phone) target.phone = d.phone;
            if (d.address) target.address = d.address;
            if (d.notes) target.notes = d.notes;
            if (d.obProvided) target.openingBalance = d.openingBalance;
            updated++;
          } else {
            state.suppliers.unshift({
              id: `sup_imp_${nowId}_${idx}`,
              name: d.name,
              phone: d.phone,
              address: d.address,
              openingBalance: d.openingBalance,
              notes: d.notes
            });
            added++;
          }
        });
        logAudit('استيراد جماعي للموردين', `${ctx.fileName}: +${added} جديد، ${updated} تحديث، ${skippedDup} مكرر متجاهَل، ${skippedErr} خطأ`);
      }

      closeBulkImportModal();
      saveState();
      renderAll();

      const parts = [];
      if (added > 0) parts.push(`تم إضافة ${added} ${label}`);
      if (updated > 0) parts.push(`${added > 0 ? 'تحديث' : 'تم تحديث'} ${updated} ${added > 0 ? '' : label}`.trim());
      if (addedSups === 1) parts.push('إضافة مورد واحد جديد تلقائياً');
      else if (addedSups > 1) parts.push(`إضافة ${addedSups} موردين جدد تلقائياً`);
      if (skippedDup > 0) parts.push(`تجاهل ${skippedDup} مكرر`);
      if (skippedErr > 0) parts.push(`تجاهل ${skippedErr} بسبب أخطاء`);
      const summaryMsg = (parts.length ? parts.join('، ') : 'لم يتم إجراء أي تغييرات') + '.';
      document.getElementById('bulk-summary-text').textContent = summaryMsg;
      document.getElementById('bulk-summary-modal').classList.remove('hidden');
      showToast(summaryMsg);
    } finally {
      bulkImportInFlight = false;
    }
  });
}

// --- DESKTOP DISK DATABASE SYNC (server.py) ---
let diskBackupsCache = [];
let diskSaveTimer = null;
let diskSaveInFlight = false;
let diskSavePending = false;

function updateDbPill(online, msg) {
  diskDbOnline = online;
  const pill = document.getElementById('db-status-pill');
  if (!pill) return;
  if (online) {
    pill.className = 'px-2.5 py-1.5 rounded-lg bg-emerald-500/15 text-[var(--success)] border border-emerald-500/30 text-xs font-bold';
    pill.textContent = msg || '💾 محفوظ على القرص';
    const rem = document.getElementById('backup-reminder-bar');
    if (rem) rem.classList.add('hidden');
  } else {
    pill.className = 'px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-[var(--warning)] border border-amber-500/30 text-xs font-bold';
    pill.textContent = msg || '⚠ وضع المتصفح فقط';
  }
}

async function flushDiskSave() {
  if (typeof DEMO_STATIC_PWA !== 'undefined' && DEMO_STATIC_PWA) {
    try {
      await IdbService.putState(state);
      dirtySinceExport = false;
      updateDbPill(true, '🧪 تجريبي (IndexedDB)');
    } catch (err) {
      Errors.record(err, 'idb.demoFlush');
    }
    return;
  }
  if (window.location.protocol === 'file:') return;
  if (diskSaveInFlight) { diskSavePending = true; return; }
  diskSaveInFlight = true;
  diskSavePending = false;
  try {
    const apiRes = await StorageService.LocalApi.saveState(state);
    if (!apiRes.ok) throw new Errors.AppError('HTTP ' + apiRes.status, 'DISK_SAVE_FAILED');
    const data = apiRes.data;
    dirtySinceExport = false;
    state.settings.lastBackupDate = todayStr();
    updateDbPill(true, '💾 محفوظ على القرص');
    const info = document.getElementById('last-backup-info');
    if (info && data.dailyBackup) {
      info.textContent = `آخر حفظ تلقائي على القرص: ${data.savedAt} (${data.dailyBackup})`;
    }
  } catch (err) {
    Errors.record(err, 'flushDiskSave');
    updateDbPill(false, '⚠ تعذر الحفظ على القرص');
  } finally {
    diskSaveInFlight = false;
    if (diskSavePending) flushDiskSave();
  }
}

function scheduleDiskSave() {
  clearTimeout(diskSaveTimer);
  diskSaveTimer = setTimeout(flushDiskSave, 120);
}

// Subscribe cleanly instead of monkey-patching saveState!
StorageService.onSave(() => scheduleDiskSave());

async function refreshDiskBackups() {
  try {
    const apiRes = await StorageService.LocalApi.listBackups();
    if (!apiRes.ok) return;
    diskBackupsCache = Array.isArray(apiRes.data.backups) ? apiRes.data.backups : [];
    renderAutoBackups();
  } catch (err) {
    Errors.record(err, 'refreshDiskBackups');
  }
}

async function createDiskBackupNow() {
  try {
    await flushDiskSave();
    const apiRes = await StorageService.LocalApi.createBackup();
    const data = apiRes.data;
    if (!apiRes.ok || !data.ok) { showToast(data.error || 'تعذر إنشاء النسخة'); return; }
    diskBackupsCache = data.backups || [];
    renderAutoBackups();
    showToast(`تم حفظ النسخة: ${data.name}`);
  } catch (err) {
    Errors.record(err, 'createDiskBackupNow');
    createDailySnapshot(true);
  }
}

function restoreDiskBackup(name) {
  askConfirm('استرجاع نسخة احتياطية', `سيتم استرجاع النسخة ${name} (وسيحفظ البرنامج نسخة أمان للبيانات الحالية قبل الاستبدال). واش متأكد؟`, async () => {
    try {
      const apiRes = await StorageService.LocalApi.restoreBackup(name);
      const data = apiRes.data;
      if (!apiRes.ok || !data.ok) { showToast(data.error || 'تعذر الاسترجاع'); return; }
      state = migrateState(data.state);
      StorageService.writeLocalJson(STORAGE_KEY, state);
      diskBackupsCache = data.backups || [];
      renderAll();
      showToast('تم استرجاع النسخة الاحتياطية بنجاح');
    } catch (err) {
      Errors.capture(err, 'restoreDiskBackup', 'تعذر الاتصال بالخادم المحلي');
    }
  });
}

async function openBackupsFolder() {
  try {
    const apiRes = await StorageService.LocalApi.openBackupsFolder();
    const data = apiRes.data;
    showToast(data.path ? `مجلد النسخ: ${data.path}` : 'تم فتح مجلد النسخ');
  } catch (err) {
    Errors.record(err, 'openBackupsFolder');
    showToast('مجلد النسخ: C:\\SaniStock\\backups');
  }
}

const DEMO_STATIC_PWA = true;

async function initDesktopStorage() {
  try {
    // Load persisted demo state from IndexedDB first (offline-first Android PWA)
    const idbState = await IdbService.getState();
    if (idbState && Array.isArray(idbState.products) && idbState.products.length > 0) {
      state = migrateState(idbState);
      StorageService.writeLocalJson(STORAGE_KEY, state);
    } else {
      state = migrateState(state);
      StorageService.writeLocalJson(STORAGE_KEY, state);
      await IdbService.putState(state).catch(err => Errors.record(err, 'idb.demoSeed'));
    }
  } catch (err) {
    Errors.record(err, 'initDemoIDB');
  }
  updateDbPill(true, '🧪 تجريبي (IndexedDB)');
  const params = new URLSearchParams(window.location.search || '');
  const reqTab = params.get('tab');
  const validTabs = ['dashboard', 'sales', 'devis', 'stock', 'purchases', 'partners', 'expenses', 'reports', 'settings'];
  if (reqTab && validTabs.includes(reqTab)) {
    activeTab = reqTab;
  }
  const commEl = document.getElementById('sale-commercial');
  if (commEl) commEl.value = state.settings.commercial || 'SAID';
  applyTheme(getSavedTheme());
  applyLang(); applyRoleUI();
  if (reqTab && validTabs.includes(reqTab)) {
    switchTab(reqTab);
  } else {
    renderAll();
  }
  renderPwaStatusUI();
}

// --- PHASE 4: PWA & INDEXEDDB UI ---
function installPwaApp() {
  PwaService.promptInstall();
}

async function renderPwaStatusUI() {
  const badge = document.getElementById('pwa-status-badge');
  const line = document.getElementById('idb-status-line');
  const st = PwaService.getStatus();
  if (badge) {
    if (st.standalone) {
      badge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/15 text-[var(--success)] text-[10px] font-bold';
      badge.textContent = 'مثبّت (App Mode)';
    } else if (st.swRegistered) {
      badge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/15 text-[var(--success)] text-[10px] font-bold';
      badge.textContent = 'جاهز أوفلاين ✓';
    } else if (window.location.protocol === 'file:') {
      badge.className = 'px-2 py-0.5 rounded-full bg-amber-500/15 text-[var(--warning)] text-[10px] font-bold';
      badge.textContent = 'معاينة محلية (file://)';
    } else {
      badge.className = 'px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold';
      badge.textContent = st.online ? 'متصل' : 'أوفلاين';
    }
  }
  if (line) {
    const idb = await IdbService.getStats();
    line.textContent = idb.supported
      ? `IndexedDB (${idb.dbName}): نشط ✓ • لقطات محفوظة: ${idb.snapshotsCount} • طابور المزامنة (Phase 5): ${idb.pendingOpsCount}`
      : 'IndexedDB غير متاح في هذا المتصفح (الاعتماد على localStorage + القرص).';
  }
}

// --- PHASE 5: SYNCHRONIZATION QUEUE & CONFLICT UI ---
function queueSaleForCloudSync(sale, allowNeg) {
  if (!SupabaseService || !SupabaseService.isConfigured()) return;
  const biz = TenantService.getActiveBusiness(state);
  const store = TenantService.getActiveStore(state);
  SyncService.enqueueOp('finalize_sale', {
    p_business_id: biz.id,
    p_store_id: store.id,
    p_client_op_id: sale.clientOpId,
    p_client_name: sale.client,
    p_commercial: sale.commercial,
    p_mode: sale.mode,
    p_ref: sale.ref || '',
    p_discount: sale.discount || 0,
    p_tva_rate: sale.tvaRate || 0,
    p_paid_amount: sale.paidAmount || 0,
    p_price_tier: sale.priceTier || 'detail',
    p_allow_negative: Boolean(allowNeg),
    p_items: (sale.items || []).map(i => ({
      product_id: i.isCustom ? null : i.productId,
      name: i.name,
      unit: i.unit || 'pcs',
      qty: i.qty,
      base_qty: i.baseQty ?? i.qty,
      pu: i.pu,
      pa: i.pa || 0,
      discount: i.discount || 0,
      is_custom: Boolean(i.isCustom)
    }))
  }, {
    clientOpId: sale.clientOpId,
    businessId: biz.id,
    storeId: store.id,
    label: `${sale.blNumber} — ${sale.client}`
  }).then(() => {
    if (navigator.onLine !== false) SyncService.flushQueue();
  });
}

function openSyncPanel() {
  if (!isAdmin()) { showToast('لوحة المزامنة خاصة بالأدمين فقط'); return; }
  switchTab('settings');
  renderSyncUI();
  setTimeout(() => {
    const el = document.getElementById('sync-queue-panel');
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, 80);
}

async function renderSyncUI(providedSummary) {
  const sum = providedSummary || await SyncService.getSummary();
  const pill = document.getElementById('sync-status-pill');
  if (pill) {
    const map = {
      'local-only': { cls: 'bg-[var(--sidebar)] text-[var(--muted-foreground)]', txt: '↻ محلي' },
      'offline': { cls: 'bg-amber-500/15 text-[var(--warning)] font-bold', txt: sum.totalOpen > 0 ? `○ أوفلاين (${sum.totalOpen})` : '○ أوفلاين' },
      'auth-required': { cls: 'bg-amber-500/15 text-[var(--warning)] font-bold', txt: `🔑 دخول (${sum.totalOpen})` },
      'syncing': { cls: 'bg-blue-500/15 text-[var(--link)] font-bold', txt: '↻ جاري المزامنة...' },
      'conflict': { cls: 'bg-red-500/15 text-[var(--error)] font-bold', txt: `⚠ تعارض (${sum.conflicts})` },
      'error': { cls: 'bg-amber-500/15 text-[var(--warning)] font-bold', txt: `⚠ معلّق (${sum.failed + sum.pending})` },
      'pending': { cls: 'bg-blue-500/15 text-[var(--link)] font-bold', txt: `↑ معلّق (${sum.pending})` },
      'pending-local': { cls: 'bg-amber-500/15 text-[var(--warning)] font-bold', txt: `↑ معلّق (${sum.totalOpen})` },
      'synced': { cls: 'bg-emerald-500/15 text-[var(--success)] font-bold', txt: '✓ متزامن' }
    };
    const info = map[sum.state] || map['local-only'];
    pill.className = `px-2 py-1 rounded-lg cursor-pointer ${info.cls}`;
    pill.textContent = info.txt;
  }

  const line = document.getElementById('sync-summary-line');
  if (line) {
    line.textContent = `معلّق: ${sum.pending} • تعارض: ${sum.conflicts} • خطأ: ${sum.failed} • متزامن: ${sum.synced}${sum.lastSyncAt ? ` • آخر مزامنة: ${sum.lastSyncAt.slice(11, 19)}` : ''}`;
  }

  const listEl = document.getElementById('sync-queue-list');
  if (listEl) {
    const ops = (sum.ops || []).slice().reverse();
    if (ops.length === 0) {
      listEl.innerHTML = '<div class="p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)] text-center text-[var(--muted-foreground)]">لا توجد عمليات في طابور المزامنة حالياً.</div>';
    } else {
      const badgeMap = {
        pending: 'bg-blue-500/15 text-[var(--link)]',
        syncing: 'bg-blue-500/15 text-[var(--link)]',
        conflict: 'bg-red-500/15 text-[var(--error)]',
        failed: 'bg-amber-500/15 text-[var(--warning)]',
        synced: 'bg-emerald-500/15 text-[var(--success)]'
      };
      listEl.innerHTML = ops.slice(0, 20).map(op => `
        <div class="p-2 rounded-lg bg-[var(--background)] border border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="font-bold flex flex-wrap items-center gap-1.5">
              <span>${escapeHtml(op.label || op.type)}</span>
              <span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${badgeMap[op.status] || ''}">${escapeHtml(op.status)}${op.idempotentReplay ? ' (idempotent)' : ''}</span>
            </div>
            <div class="text-[10px] text-[var(--muted-foreground)] font-mono" dir="ltr">${escapeHtml(op.id)}</div>
            ${op.lastError ? `<div class="text-[11px] text-[var(--error)] mt-0.5">${escapeHtml(op.lastError)}</div>` : ''}
          </div>
          ${op.status !== 'synced' ? `<div class="flex gap-1.5 shrink-0">
            <button type="button" onclick="retrySyncOp('${escapeHtml(op.id)}')" class="px-2 py-1 rounded border border-[var(--border)] font-semibold hover:bg-[var(--sidebar)] cursor-pointer">إعادة</button>
            <button type="button" onclick="discardSyncOp('${escapeHtml(op.id)}')" class="px-2 py-1 rounded border border-[var(--error)] text-[var(--error)] font-semibold cursor-pointer">تجاهل</button>
          </div>` : ''}
        </div>`).join('');
    }
  }
}

async function runManualSync() {
  const res = await SyncService.flushQueue({ forceRetry: true });
  if (res.reason === 'local-only') showToast('البرنامج في الوضع المحلي — اربط Supabase أولاً لتفعيل المزامنة السحابية.');
  else if (res.reason === 'offline') showToast('لا يوجد اتصال بالإنترنت حالياً — العمليات محفوظة بأمان.');
  else if (res.reason === 'auth-required') showToast('سجّل الدخول فـ Supabase باش تبدأ المزامنة.');
  else if (res.reason === 'in-flight') showToast('المزامنة خدامة دابا...');
  else showToast(`تمت المزامنة: ${res.synced || 0} ناجحة • ${res.conflicts || 0} تعارض • ${res.failed || 0} فشل`);
  renderSyncUI();
}

async function retrySyncOp(id) {
  await SyncService.retryOp(id);
  renderSyncUI();
}

function discardSyncOp(id) {
  askConfirm('تجاهل عملية من الطابور', 'واش متأكد بغيتي تحذف هاد العملية من طابور المزامنة؟ (السجل المحلي ما غيتمسحش)', async () => {
    await SyncService.discardOp(id);
    renderSyncUI();
    showToast('تمت إزالة العملية من الطابور');
  });
}


// --- PHASE 6: COMMERCIAL SAAS SUBSCRIPTION & PLATFORM ADMIN UI ---
function renderSubscriptionUI() {
  if (!SubscriptionService) return;
  const sub = SubscriptionService.ensureSubscriptionDefaults(state);
  const plan = SubscriptionService.getPlanById(sub.planId);
  const usage = SubscriptionService.computeUsage(state);

  const planBadge = document.getElementById('saas-plan-badge');
  const statusBadge = document.getElementById('saas-status-badge');
  const cycleSel = document.getElementById('saas-cycle-select');
  const statusSel = document.getElementById('saas-account-status');
  if (planBadge) planBadge.textContent = plan.nameAr;
  if (statusBadge) {
    const label = SubscriptionService.STATUS_LABELS[sub.status] || sub.status;
    statusBadge.textContent = label;
    statusBadge.className = `px-2 py-0.5 rounded-full text-[10px] font-bold ${
      sub.status === 'active' ? 'bg-emerald-500/15 text-[var(--success)]'
      : sub.status === 'suspended' ? 'bg-red-500/15 text-[var(--error)]'
      : 'bg-amber-500/15 text-[var(--warning)]'
    }`;
  }
  if (cycleSel) cycleSel.value = sub.billingCycle || 'monthly';
  if (statusSel) statusSel.value = sub.status || 'active';

  const usageGrid = document.getElementById('saas-usage-grid');
  if (usageGrid) {
    const meters = [
      { l: 'المحلات / الفروع', cur: usage.stores, max: plan.maxStores },
      { l: 'أعضاء الفريق', cur: usage.users, max: plan.maxUsers },
      { l: 'المنتوجات', cur: usage.products, max: plan.maxProducts },
      { l: 'فواتير هذا الشهر', cur: usage.monthlySales, max: plan.maxMonthlySales }
    ];
    usageGrid.innerHTML = meters.map(m => {
      const unlimited = m.max === -1;
      const pct = unlimited ? 12 : Math.min(100, Math.round((m.cur / Math.max(1, m.max)) * 100));
      const barCls = !unlimited && pct >= 90 ? 'bg-[var(--error)]' : (!unlimited && pct >= 70 ? 'bg-[var(--warning)]' : 'bg-[var(--primary)]');
      return `<div class="p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)] space-y-1.5">
        <div class="flex justify-between items-center gap-1"><span class="text-[var(--muted-foreground)] font-semibold">${m.l}</span><b class="tabular-nums" dir="ltr">${m.cur} / ${unlimited ? '∞' : m.max}</b></div>
        <div class="h-1.5 rounded-full bg-[var(--sidebar)] overflow-hidden"><div class="h-full ${barCls}" style="width:${pct}%"></div></div>
      </div>`;
    }).join('');
  }

  const plansGrid = document.getElementById('saas-plans-grid');
  if (plansGrid) {
    const yearly = sub.billingCycle === 'yearly';
    plansGrid.innerHTML = SubscriptionService.PLANS.map(pl => {
      const active = pl.id === sub.planId;
      const price = yearly ? pl.priceYearly : pl.priceMonthly;
      return `<div class="p-3 rounded-xl bg-[var(--background)] border ${active ? 'border-[var(--primary)] ring-1 ring-[var(--primary)]' : 'border-[var(--border)]'} flex flex-col justify-between gap-2">
        <div class="space-y-1">
          <div class="flex items-center justify-between gap-1"><b class="text-xs">${escapeHtml(pl.nameAr)}</b>${active ? '<span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[var(--success)] text-[10px] font-bold">الحالية</span>' : ''}</div>
          <div class="text-lg font-extrabold tabular-nums" dir="ltr">${price} DH <span class="text-[10px] font-normal text-[var(--muted-foreground)]">/${yearly ? 'سنة' : 'شهر'}</span></div>
          <ul class="text-[11px] text-[var(--muted-foreground)] space-y-0.5 pt-1">${pl.featuresAr.map(f => `<li>• ${escapeHtml(f)}</li>`).join('')}</ul>
        </div>
        <button type="button" onclick="selectSaasPlan('${pl.id}')" ${active ? 'disabled' : ''} class="w-full py-1.5 rounded-lg font-bold text-[11px] ${active ? 'bg-[var(--sidebar)] text-[var(--muted-foreground)] cursor-default' : 'bg-[var(--primary)] text-[var(--primary-foreground)] cursor-pointer hover:opacity-95'}">${active ? '✓ الباقة المفعّلة' : 'اختيار الباقة'}</button>
      </div>`;
    }).join('');
  }

  const evEl = document.getElementById('saas-events-list');
  if (evEl) {
    const evs = sub.events || [];
    evEl.innerHTML = evs.length === 0
      ? '<div class="p-2 rounded bg-[var(--background)] border border-[var(--border)] text-[var(--muted-foreground)]">لا توجد تغييرات بعد.</div>'
      : evs.slice(0, 10).map(e => `<div class="p-2 rounded bg-[var(--background)] border border-[var(--border)] flex flex-wrap justify-between gap-1">
          <span><b>${escapeHtml(e.oldPlanId || '—')} → ${escapeHtml(e.newPlanId || '—')}</b> • ${escapeHtml(e.note || SubscriptionService.STATUS_LABELS[e.status] || e.type)}</span>
          <span class="text-[10px] text-[var(--muted-foreground)]" dir="ltr">${escapeHtml(e.date)}</span>
        </div>`).join('');
  }

  loadPlatformBusinessesUI(true);
}

function selectSaasPlan(planId) {
  if (!isAdmin()) { showToast('هاد الإعداد خاص بالأدمين فقط'); return; }
  const sub = SubscriptionService.ensureSubscriptionDefaults(state);
  const pl = SubscriptionService.getPlanById(planId);
  askConfirm('تغيير باقة الاشتراك', `تغيير الباقة إلى "${pl.nameAr}" (بلا مسح أي بيانات حالية). واش متأكد؟`, () => {
    const res = SubscriptionService.setPlan(state, planId, sub.billingCycle, sub.status === 'suspended' ? 'active' : sub.status, 'تغيير الباقة محلياً');
    if (!res.ok) { showToast(res.error); return; }
    logAudit('تغيير الباقة (SaaS)', `${pl.nameAr} (${sub.billingCycle})`);
    saveState(); renderSubscriptionUI();
    showToast(`تم تفعيل باقة: ${pl.nameAr}`);
  });
}

function toggleSaasBillingCycle(cycle) {
  if (!isAdmin()) return;
  const sub = SubscriptionService.ensureSubscriptionDefaults(state);
  SubscriptionService.setPlan(state, sub.planId, cycle, sub.status, `دورة الفوترة: ${cycle}`);
  saveState(); renderSubscriptionUI();
}

function setSaasAccountStatus(status) {
  if (!isAdmin()) return;
  const sub = SubscriptionService.ensureSubscriptionDefaults(state);
  SubscriptionService.setPlan(state, sub.planId, sub.billingCycle, status, `تحديث حالة الحساب: ${status}`);
  logAudit('تحديث حالة الحساب', status);
  saveState(); renderSubscriptionUI();
  showToast(`حالة الحساب: ${SubscriptionService.STATUS_LABELS[status] || status}`);
}

async function loadPlatformBusinessesUI(silent = false) {
  const box = document.getElementById('saas-admin-businesses');
  if (!box) return;
  if (SupabaseService && SupabaseService.isConfigured() && SupabaseService.getSession()) {
    const res = await SupabaseService.adminListBusinessesRpc();
    if (res.ok && Array.isArray(res.data)) {
      box.innerHTML = res.data.length === 0
        ? '<div class="p-2 rounded bg-[var(--background)] border border-[var(--border)] text-[var(--muted-foreground)]">لا توجد مقاولات مسجلة بعد.</div>'
        : res.data.map(b => `<div class="p-2 rounded bg-[var(--background)] border border-[var(--border)] flex flex-wrap justify-between gap-1">
            <div><b>${escapeHtml(b.name)}</b> <span class="text-[var(--muted-foreground)]">• ${escapeHtml(b.city || '')}</span></div>
            <span class="px-1.5 py-0.5 rounded bg-[var(--sidebar)] text-[10px] font-bold">${escapeHtml(b.plan_id || 'free')} • ${escapeHtml(b.status || 'active')}</span>
          </div>`).join('');
      return;
    }
    if (!silent) showToast(res.error || 'خاص بمسؤول المنصة (platform_admins)');
  }
  const biz = TenantService.getActiveBusiness(state);
  const sub = SubscriptionService.ensureSubscriptionDefaults(state);
  box.innerHTML = `<div class="p-2 rounded bg-[var(--background)] border border-[var(--border)] flex flex-wrap justify-between gap-1">
    <div><b>${escapeHtml(biz.name)}</b> <span class="text-[var(--muted-foreground)]">• ${escapeHtml(biz.city || '')} ${biz.ice ? '• ICE: ' + escapeHtml(biz.ice) : ''}</span></div>
    <span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[var(--success)] text-[10px] font-bold">${escapeHtml(sub.planId)} • ${escapeHtml(SubscriptionService.STATUS_LABELS[sub.status] || sub.status)}</span>
  </div>`;
}

// Init
PwaService.setNotifier(showToast);
PwaService.onStatusChange(() => renderPwaStatusUI());
SyncService.onChange((s) => renderSyncUI(s));
document.getElementById('sale-commercial').value = state.settings.commercial || 'SAID';
applyTheme(getSavedTheme());
createDailySnapshot(false);
IdbService.putState(state).catch(err => Errors.record(err, 'idb.bootMirror'));
applyLang(); applyRoleUI(); renderAll();
PwaService.init();
SyncService.init();
renderPwaStatusUI();
renderSyncUI();
initDesktopStorage();




// --- TASK 2: MULTI-STORE & INDEPENDENT WAREHOUSE INVENTORY UI ---
function renderWarehouseControls() {
  if (!WarehouseService) return;
  const warehouses = WarehouseService.listWarehouses(state);
  const activeWh = WarehouseService.getActiveWarehouse(state);
  const stores = TenantService.listStores(state);

  // Sync stock warehouse selector
  const whSel = document.getElementById('stock-warehouse-filter');
  if (whSel) {
    const curVal = stockViewFilter === 'ALL' ? 'ALL' : (activeWh ? activeWh.id : '');
    whSel.innerHTML =
      warehouses.map(w => `<option value="${escapeHtml(w.id)}" ${w.id === curVal ? 'selected' : ''}>🏭 ${escapeHtml(w.name)} (${escapeHtml(w.code)})</option>`).join('') +
      (warehouses.length > 1 ? `<option value="ALL" ${curVal === 'ALL' ? 'selected' : ''}>🌐 كل المخازن (المجموع)</option>` : '');
  }
  const metaEl = document.getElementById('stock-wh-meta');
  if (metaEl) {
    metaEl.textContent = warehouses.length > 1 ? `${warehouses.length} مخازن مستقلة` : 'مخزن واحد (يمكن إضافة مخازن أخرى)';
  }

  // Sync store filter dropdowns in Sales, Purchases, and Reports
  ['sales-store-filter', 'pur-store-filter', 'rep-store-filter'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value || 'ALL';
    el.innerHTML = `<option value="ALL">كل المحلات</option>` + stores.map(st =>
      `<option value="${escapeHtml(st.id)}" ${st.id === prev ? 'selected' : ''}>🏪 ${escapeHtml(st.name)}</option>`
    ).join('');
  });
}

function switchActiveWarehouseUI(val) {
  if (val === 'ALL') {
    stockViewFilter = 'ALL';
    renderStockTable();
    return;
  }
  const res = WarehouseService.setActiveWarehouse(state, val);
  if (!res.ok) { showToast(res.error); return; }
  stockViewFilter = '';
  saveState(); renderAll();
  showToast(`المخزن النشط: ${res.warehouse.name}`);
}

function openWarehousesModal() {
  if (!isAdmin()) { showToast('إدارة المخازن خاصة بالأدمين فقط'); return; }
  renderWarehousesModal();
  document.getElementById('warehouses-modal').classList.remove('hidden');
}

function renderWarehousesModal() {
  const warehouses = WarehouseService.listWarehouses(state);
  const activeWh = WarehouseService.getActiveWarehouse(state);
  const stores = TenantService.listStores(state);
  const storeMap = Object.fromEntries(stores.map(s => [s.id, s]));

  const listEl = document.getElementById('warehouses-list');
  if (listEl) {
    listEl.innerHTML = warehouses.map(w => {
      const rep = WarehouseService.computeInventoryReport(state, w.id);
      const links = (state.storeWarehouses || []).filter(sw => sw.warehouseId === w.id)
        .map(sw => `${escapeHtml((storeMap[sw.storeId] || {}).name || sw.storeId)}${sw.isPrimary ? ' (رئيسي)' : ''}`).join('، ');
      const isAct = activeWh && activeWh.id === w.id;
      return `<div class="p-2.5 rounded-xl bg-[var(--background)] border ${isAct ? 'border-[var(--accent)]' : 'border-[var(--border)]'} flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="font-bold">${escapeHtml(w.name)} <span class="text-[10px] font-mono text-[var(--muted-foreground)]" dir="ltr">(${escapeHtml(w.code)})</span>${isAct ? ' <span class="px-1.5 py-0.5 rounded bg-blue-500/15 text-[var(--link)] text-[10px]">نشط</span>' : ''}</div>
          <div class="text-[11px] text-[var(--muted-foreground)]">الكمية: <b dir="ltr">${fmtQty(rep.totalUnits)}</b> • قيمة الشراء: <b dir="ltr">${fmt(rep.costValue)} DH</b>${links ? ` • مرتبط بـ: ${links}` : ''}</div>
        </div>
        <div class="flex items-center gap-1.5">
          ${isAct ? '' : `<button type="button" onclick="switchActiveWarehouseUI('${escapeHtml(w.id)}'); renderWarehousesModal();" class="px-2.5 py-1 rounded-lg border border-[var(--border)] font-semibold hover:bg-[var(--sidebar)] cursor-pointer">تفعيل</button>`}
        </div>
      </div>`;
    }).join('');
  }

  const storeSel = document.getElementById('wh-new-store');
  if (storeSel) {
    storeSel.innerHTML = stores.map(st => `<option value="${escapeHtml(st.id)}">ربط بـ: ${escapeHtml(st.name)}</option>`).join('');
  }
}

function addWarehouseUI() {
  if (!isAdmin()) { showToast('هاد العملية خاصة بالأدمين فقط'); return; }
  const name = document.getElementById('wh-new-name').value;
  const code = document.getElementById('wh-new-code').value;
  const location = document.getElementById('wh-new-location').value;
  const storeId = document.getElementById('wh-new-store').value;
  const isPrimary = document.getElementById('wh-new-primary').checked;
  const res = WarehouseService.createWarehouse(state, { name, code, location, storeId, isPrimary });
  if (!res.ok) { showToast(res.error); return; }
  document.getElementById('wh-new-name').value = '';
  document.getElementById('wh-new-code').value = '';
  document.getElementById('wh-new-location').value = '';
  document.getElementById('wh-new-primary').checked = false;
  logAudit('إنشاء مخزن مستقل', `${res.warehouse.name} (${res.warehouse.code})`);
  saveState(); renderAll(); renderWarehousesModal();
  showToast(`تم إنشاء المخزن "${res.warehouse.name}" بنجاح`);
}

function openTransferModal() {
  if (!isAdmin()) { showToast('تحويل المخزون خاص بالأدمين فقط'); return; }
  const warehouses = WarehouseService.listWarehouses(state);
  if (warehouses.length < 2) {
    showToast('خاصك على الأقل مخزنين باش تدير تحويل! أضف مخزن جديد أولاً.');
    openWarehousesModal();
    return;
  }
  transferCart = [];
  const errEl = document.getElementById('tr-error-box');
  if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
  const activeWh = WarehouseService.getActiveWarehouse(state);
  const fromSel = document.getElementById('tr-from-wh');
  const toSel = document.getElementById('tr-to-wh');
  fromSel.innerHTML = warehouses.map(w => `<option value="${escapeHtml(w.id)}" ${activeWh && w.id === activeWh.id ? 'selected' : ''}>${escapeHtml(w.name)} (${escapeHtml(w.code)})</option>`).join('');
  const second = warehouses.find(w => !activeWh || w.id !== activeWh.id) || warehouses[0];
  toSel.innerHTML = warehouses.map(w => `<option value="${escapeHtml(w.id)}" ${w.id === second.id ? 'selected' : ''}>${escapeHtml(w.name)} (${escapeHtml(w.code)})</option>`).join('');
  document.getElementById('tr-notes').value = '';
  refreshTransferProductOptions();
  renderTransferLines();
  document.getElementById('transfer-modal').classList.remove('hidden');
}

function refreshTransferProductOptions() {
  const fromId = document.getElementById('tr-from-wh')?.value;
  const sel = document.getElementById('tr-product-select');
  if (!sel) return;
  sel.innerHTML = state.products.map(p => {
    const avail = WarehouseService.getStock(state, p.id, fromId);
    return `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} — متوفر: ${fmtQty(avail)} ${escapeHtml(p.baseUnit || 'pcs')}</option>`;
  }).join('');
}

function addTransferLine() {
  const fromId = document.getElementById('tr-from-wh').value;
  const pid = document.getElementById('tr-product-select').value;
  const qty = parseFloat(document.getElementById('tr-qty-input').value) || 0;
  const errEl = document.getElementById('tr-error-box');
  errEl.classList.add('hidden');
  if (!pid || qty <= 0) { errEl.textContent = 'أدخل كمية صحيحة أكبر من 0.'; errEl.classList.remove('hidden'); return; }
  const p = state.products.find(x => x.id === pid); if (!p) return;
  const avail = WarehouseService.getStock(state, pid, fromId);
  const alreadyInCart = transferCart.filter(x => x.productId === pid).reduce((s, x) => s + Number(x.qty), 0);
  if (alreadyInCart + qty > avail + 0.0001) {
    errEl.textContent = `⛔ المتوفر في المخزن المصدر من "${p.name}" فقط: ${fmtQty(avail)} ${p.baseUnit || 'pcs'}.`;
    errEl.classList.remove('hidden');
    return;
  }
  const ex = transferCart.find(x => x.productId === pid);
  if (ex) ex.qty = fmtQty(ex.qty + qty);
  else transferCart.push({ productId: pid, name: p.name, qty: fmtQty(qty), unit: p.baseUnit || 'pcs' });
  document.getElementById('tr-qty-input').value = '1';
  renderTransferLines();
}

function renderTransferLines() {
  const wrap = document.getElementById('tr-lines-wrap');
  if (!wrap) return;
  if (transferCart.length === 0) {
    wrap.innerHTML = `<div class="text-center text-[var(--muted-foreground)] py-2">أضف سلعة أو أكثر للتحويل...</div>`;
    return;
  }
  wrap.innerHTML = transferCart.map((line, i) => `
    <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--card)] border border-[var(--border)]">
      <span class="font-semibold truncate">${escapeHtml(line.name)}</span>
      <div class="flex items-center gap-2 shrink-0">
        <span class="font-bold tabular-nums text-[var(--accent)]" dir="ltr">${fmtQty(line.qty)} ${escapeHtml(line.unit)}</span>
        <button type="button" onclick="transferCart.splice(${i},1); renderTransferLines();" class="text-[var(--error)] font-bold cursor-pointer">✕</button>
      </div>
    </div>
  `).join('');
}

function confirmStockTransfer() {
  const fromWarehouseId = document.getElementById('tr-from-wh').value;
  const toWarehouseId = document.getElementById('tr-to-wh').value;
  const reason = document.getElementById('tr-reason').value.trim();
  const notes = document.getElementById('tr-notes').value.trim();
  const errEl = document.getElementById('tr-error-box');
  errEl.classList.add('hidden');
  const res = WarehouseService.executeTransfer(state, {
    fromWarehouseId, toWarehouseId, items: transferCart, reason, notes,
    user: `${currentUser.name} (${currentUser.role})`
  });
  if (!res.ok) {
    errEl.textContent = res.error;
    errEl.classList.remove('hidden');
    showToast(res.error);
    return;
  }
  (res.movements || []).forEach(m => {
    state.movements.unshift(m);
    if (state.movements.length > MAX_MOVEMENTS) state.movements = state.movements.slice(0, MAX_MOVEMENTS);
  });
  logAudit('تحويل مخزون', `${res.transfer.number}: ${res.transfer.fromWarehouseName} → ${res.transfer.toWarehouseName} (${res.transfer.items.length} سلعة)`);
  transferCart = [];
  saveState();
  document.getElementById('transfer-modal').classList.add('hidden');
  renderAll();
  showToast(`✓ تم التحويل ${res.transfer.number} بنجاح!`);
}

function openTransfersHistoryModal() {
  const list = state.stockTransfers || [];
  const tbody = document.getElementById('transfers-history-tbody');
  if (tbody) {
    tbody.innerHTML = list.length === 0
      ? `<tr><td colspan="6" class="p-4 text-center text-[var(--muted-foreground)]">لا توجد تحويلات مسجلة بعد.</td></tr>`
      : list.map(tr => {
          const itemsTxt = (tr.items || []).map(it => `${escapeHtml(it.name)} (${fmtQty(it.qty)} ${escapeHtml(it.unit || 'pcs')})`).join('، ');
          return `<tr>
            <td class="p-2 font-mono font-bold text-[var(--primary)]" dir="ltr">${escapeHtml(tr.number)}</td>
            <td class="p-2 text-[var(--muted-foreground)]" dir="ltr">${escapeHtml(tr.date)}</td>
            <td class="p-2 font-semibold">${escapeHtml(tr.fromWarehouseName)} <span class="text-[var(--accent)]">←</span> ${escapeHtml(tr.toWarehouseName)}</td>
            <td class="p-2">${itemsTxt}</td>
            <td class="p-2">${escapeHtml(tr.reason || '')}${tr.notes ? ` — ${escapeHtml(tr.notes)}` : ''}<div class="text-[10px] text-[var(--muted-foreground)]">${escapeHtml(tr.user || '')}</div></td>
            <td class="p-2 text-center"><span class="px-2 py-0.5 rounded bg-emerald-500/15 text-[var(--success)] font-bold">مكتمل</span></td>
          </tr>`;
        }).join('');
  }
  document.getElementById('transfers-history-modal').classList.remove('hidden');
}

// --- MOBILE FLOATING CART BAR (Android UX Polish) ---
function updateMobileCartBar() {
  const bar = document.getElementById('mobile-cart-bar');
  const sum = document.getElementById('mcb-summary');
  if (!bar || !sum) return;
  const show = activeTab === 'sales' && cart.length > 0;
  bar.classList.toggle('hidden', !show);
  if (show) {
    const totals = calcCartTotals();
    const count = cart.reduce((s, c) => s + Number(c.qty || 0), 0);
    sum.textContent = `${fmtQty(count)} سلع • ${fmt(totals.total)} DH`;
  }
}
function scrollToMobileCart() {
  const el = document.getElementById('cart-tbody');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
