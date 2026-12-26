(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const maxEntries = (NS.Config && NS.Config.ERROR_LOG_MAX) || 100;

  class AppError extends Error {
    constructor(message, code = 'APP_ERROR', context = {}) {
      super(message || 'حدث خطأ غير متوقع');
      this.name = 'AppError';
      this.code = code;
      this.context = context;
      this.timestamp = new Date().toISOString();
    }
  }

  const recentErrors = [];
  let notifyFn = null;

  function setNotifier(fn) {
    notifyFn = typeof fn === 'function' ? fn : null;
  }

  function record(err, context = '', userMessage = '') {
    const entry = {
      time: new Date().toISOString(),
      code: err && err.code ? err.code : 'UNKNOWN',
      context: String(context || ''),
      message: err && err.message ? err.message : String(err || 'Unknown error'),
      userMessage: userMessage || ''
    };
    recentErrors.unshift(entry);
    if (recentErrors.length > maxEntries) recentErrors.length = maxEntries;
    if (typeof console !== 'undefined' && console.warn) {
      console.warn(`[SaniStock:${entry.context || entry.code}]`, entry.message);
    }
    return entry;
  }

  function capture(err, context = '', userMessage = '', options = {}) {
    const entry = record(err, context, userMessage);
    if (options.notify !== false && userMessage && notifyFn) {
      notifyFn(userMessage);
    }
    return entry;
  }

  function getRecent() {
    return recentErrors.slice();
  }

  function clear() {
    recentErrors.length = 0;
  }

  function installGlobalHandlers() {
    if (typeof global.addEventListener !== 'function') return;
    global.addEventListener('error', (ev) => {
      if (ev && ev.error) record(ev.error, 'window.error');
      else if (ev && ev.message) record(new Error(ev.message), 'window.error');
    });
    global.addEventListener('unhandledrejection', (ev) => {
      const reason = ev ? ev.reason : null;
      record(reason || new Error('Unhandled promise rejection'), 'unhandledrejection');
    });
  }

  NS.Errors = {
    AppError,
    setNotifier,
    record,
    capture,
    getRecent,
    clear,
    installGlobalHandlers
  };
})(window);
