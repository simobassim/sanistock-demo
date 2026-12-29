(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const Errors = NS.Errors;

  let deferredInstallPrompt = null;
  let swRegistration = null;
  let notifyFn = null;
  let statusListeners = new Set();

  function setNotifier(fn) {
    notifyFn = typeof fn === 'function' ? fn : null;
  }

  function onStatusChange(fn) {
    if (typeof fn === 'function') statusListeners.add(fn);
    return () => statusListeners.delete(fn);
  }

  function emitStatus() {
    const info = getStatus();
    statusListeners.forEach((fn) => {
      try { fn(info); } catch (err) { Errors.record(err, 'pwa.onStatusChange'); }
    });
  }

  function isStandalone() {
    try {
      return (
        (global.matchMedia && global.matchMedia('(display-mode: standalone)').matches) ||
        global.navigator.standalone === true
      );
    } catch (e) {
      return false;
    }
  }

  function canRegisterSW() {
    if (!('serviceWorker' in global.navigator)) return false;
    const proto = global.location && global.location.protocol;
    if (proto === 'file:') return false;
    return proto === 'https:' || global.location.hostname === 'localhost' || global.location.hostname === '127.0.0.1';
  }

  function getStatus() {
    return {
      online: global.navigator ? global.navigator.onLine !== false : true,
      standalone: isStandalone(),
      canInstall: Boolean(deferredInstallPrompt) && !isStandalone(),
      swRegistered: Boolean(swRegistration),
      swScope: swRegistration ? swRegistration.scope : '',
      swSupported: canRegisterSW()
    };
  }

  function updateInstallButtonUI() {
    const btn = global.document && global.document.getElementById('pwa-install-btn');
    if (btn) {
      btn.classList.toggle('hidden', isStandalone() || !deferredInstallPrompt);
    }
    const netPill = global.document && global.document.getElementById('network-status-pill');
    if (netPill) {
      const online = global.navigator ? global.navigator.onLine !== false : true;
      netPill.className = online
        ? 'px-2 py-0.5 rounded-md bg-emerald-500/12 text-[var(--success)] font-semibold'
        : 'px-2 py-0.5 rounded-md bg-amber-500/15 text-[var(--warning)] font-bold';
      netPill.innerHTML = online ? '●<span class="hidden sm:inline"> متصل</span>' : '○ أوفلاين';
    }
  }

  async function promptInstall() {
    if (isStandalone()) {
      if (notifyFn) notifyFn('التطبيق ديجا مثبّت على الجهاز ✓');
      return { ok: true, outcome: 'already-installed' };
    }
    if (!deferredInstallPrompt) {
      const help = global.document && global.document.getElementById('install-help-modal');
      if (help) { help.classList.remove('hidden'); return { ok: false, outcome: 'guide-shown' }; }
      if (notifyFn) notifyFn('باش تثبّت التطبيق: استعمل قائمة المتصفح ← "تثبيت التطبيق" أو "إضافة إلى الشاشة الرئيسية".');
      return { ok: false, outcome: 'unavailable' };
    }
    try {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      updateInstallButtonUI();
      emitStatus();
      return { ok: choice && choice.outcome === 'accepted', outcome: choice ? choice.outcome : 'dismissed' };
    } catch (err) {
      Errors.record(err, 'pwa.promptInstall');
      return { ok: false, error: err.message };
    }
  }

  async function registerServiceWorker() {
    if (!canRegisterSW()) return null;
    try {
      swRegistration = await global.navigator.serviceWorker.register('./service-worker.js', { scope: './' });
      swRegistration.addEventListener('updatefound', () => {
        const next = swRegistration.installing;
        if (!next) return;
        next.addEventListener('statechange', () => {
          if (next.state === 'installed' && global.navigator.serviceWorker.controller) {
            if (notifyFn) notifyFn('تحديث جديد جاهز — عاود حمّل الصفحة لتفعيله.');
          }
        });
      });
      emitStatus();
      return swRegistration;
    } catch (err) {
      Errors.record(err, 'pwa.registerSW');
      return null;
    }
  }

  function init() {
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('beforeinstallprompt', (ev) => {
        ev.preventDefault();
        deferredInstallPrompt = ev;
        updateInstallButtonUI();
        emitStatus();
      });
      global.addEventListener('appinstalled', () => {
        deferredInstallPrompt = null;
        updateInstallButtonUI();
        emitStatus();
        if (notifyFn) notifyFn('✓ تم تثبيت SaniStock Pro على الجهاز بنجاح!');
      });
      global.addEventListener('online', () => {
        updateInstallButtonUI();
        emitStatus();
        if (notifyFn) notifyFn('✓ رجع الاتصال بالإنترنت');
      });
      global.addEventListener('offline', () => {
        updateInstallButtonUI();
        emitStatus();
        if (notifyFn) notifyFn('○ راك دابا فوضع أوفلاين — الخدمة كتكمّل عادي محلياً');
      });
    }
    updateInstallButtonUI();
    registerServiceWorker();
  }

  NS.PWA = {
    setNotifier,
    onStatusChange,
    getStatus,
    isStandalone,
    canRegisterSW,
    promptInstall,
    registerServiceWorker,
    updateInstallButtonUI,
    init
  };
})(window);
