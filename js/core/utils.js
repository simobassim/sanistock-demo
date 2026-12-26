(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function roundMoney(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function fmt(n) {
    return Number(n || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function fmtQty(n) {
    return Number(Math.round((Number(n) || 0) * 1000) / 1000);
  }

  function fmtDate(d) {
    if (!d) return '';
    const p = String(d).slice(0, 10).split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
  }

  function nowStamp() {
    const d = new Date();
    return `${d.toISOString().slice(0, 10)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  function daysSince(d) {
    if (!d) return 999;
    return Math.floor((Date.now() - new Date(String(d).slice(0, 10) + 'T00:00:00').getTime()) / 86400000);
  }

  function daysUntil(d) {
    if (!d) return 999;
    return Math.ceil((new Date(String(d).slice(0, 10) + 'T00:00:00').getTime() - new Date(todayStr() + 'T00:00:00').getTime()) / 86400000);
  }

  function inDateRange(d, from, to) {
    const dd = String(d || '').slice(0, 10);
    if (from && dd < from) return false;
    if (to && dd > to) return false;
    return true;
  }

  function normalizeSearchText(str) {
    let s = String(str ?? '').toLowerCase();
    // Remove Arabic diacritics (tashkeel) and tatweel
    s = s.replace(/[\u064B-\u065F\u0670\u0640]/g, '');
    // Normalize Arabic letters (hamzas, taa marbuta, alif maqsura)
    s = s.replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
    // Remove French/Latin accents
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
    return s.replace(/\s+/g, ' ').trim();
  }

  function isMeasureUnit(unit) {
    const u = String(unit || '').trim().toLowerCase();
    return ['kg', 'g', 'l', 'ml', 'm', 'cm', 'كيلو', 'كلغ', 'غرام', 'لتر', 'متر'].includes(u);
  }

  function parseStrictNonNegNumber(rawVal, fieldLabel, defaultVal = 0) {
    const s = String(rawVal ?? '').trim();
    if (s === '') return { ok: true, value: defaultVal, empty: true };
    let cleaned = s.replace(/[\s\u00A0]/g, '').replace(/٬/g, '').replace(/٫/g, '.');
    if (cleaned.includes(',') && !cleaned.includes('.')) cleaned = cleaned.replace(',', '.');
    else if (cleaned.includes(',') && cleaned.includes('.')) cleaned = cleaned.replace(/,/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
      return { ok: false, error: `${fieldLabel} غير رقمي ("${s}")` };
    }
    const num = parseFloat(cleaned);
    if (!Number.isFinite(num)) return { ok: false, error: `${fieldLabel} غير صالح` };
    if (num < 0) return { ok: false, error: `${fieldLabel} سالب (${s})` };
    return { ok: true, value: num, empty: false };
  }

  function genUuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : ((r & 0x3) | 0x8);
      return v.toString(16);
    });
  }

  function genId(prefix = 'id') {
    return `${prefix}_${genUuid()}`;
  }

  NS.Utils = {
    escapeHtml,
    roundMoney,
    fmt,
    fmtQty,
    fmtDate,
    nowStamp,
    todayStr,
    daysSince,
    daysUntil,
    inDateRange,
    normalizeSearchText,
    isMeasureUnit,
    parseStrictNonNegNumber,
    genUuid,
    genId
  };
})(window);
