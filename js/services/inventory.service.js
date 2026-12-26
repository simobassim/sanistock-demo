(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const { normalizeSearchText, daysUntil, fmtDate, fmtQty } = NS.Utils;

  function productMatchesSmartQuery(p, rawQuery) {
    const q = normalizeSearchText(rawQuery);
    if (!q) return true;
    const hay = normalizeSearchText(
      [p.name, p.ref, p.barcode, p.location, p.category, p.supplier].join(' ')
    );
    const tokens = q.split(' ').filter(Boolean);
    return tokens.every(tok => hay.includes(tok));
  }

  function getSmartAlerts(products) {
    const alerts = [];
    (products || []).forEach(p => {
      if (p.stock <= 0) {
        alerts.push({ type: 'out', product: p, label: 'نفد من المخزن (0)' });
      } else if (p.stock <= p.min) {
        alerts.push({ type: 'low', product: p, label: `قريب يسالي (${fmtQty(p.stock)} / ${p.min})` });
      }
      if (p.expiryDate) {
        const d = daysUntil(p.expiryDate);
        if (d < 0) {
          alerts.push({ type: 'expired', product: p, label: `منتهي الصلاحية (${fmtDate(p.expiryDate)})` });
        } else if (d <= 30) {
          alerts.push({ type: 'expiring', product: p, label: `صلاحية قريبة: ${d} يوم (${fmtDate(p.expiryDate)})` });
        }
      }
    });
    return alerts;
  }

  function getRestockGroups(products) {
    const low = (products || []).filter(p => Number(p.stock) <= Number(p.min));
    const groups = {};
    low.forEach(p => {
      const sup = (p.supplier || '').trim() || 'بدون مورد محدد';
      groups[sup] = groups[sup] || [];
      const orderQty = fmtQty(Math.max(1, (Number(p.min) * 2) - Number(p.stock)));
      groups[sup].push({ ...p, orderQty, estCost: orderQty * Number(p.pa || 0) });
    });
    return groups;
  }

  function validateSaleStock(cart, products, allowNegative) {
    const requestedById = new Map();
    for (const c of (cart || [])) {
      if (c.isCustom || !c.productId) continue;
      const qty = Number(c.baseQty ?? c.qty ?? 0);
      requestedById.set(c.productId, (requestedById.get(c.productId) || 0) + qty);
    }
    for (const [productId, totalReq] of requestedById.entries()) {
      const p = (products || []).find(x => x.id === productId);
      if (p && !allowNegative && totalReq > Number(p.stock || 0) + 0.0001) {
        return {
          ok: false,
          product: p,
          requested: fmtQty(totalReq),
          available: fmtQty(p.stock),
          error: `⛔ منع البيع بالسالب: ${p.name} (متوفر ${fmtQty(p.stock)} / مطلوب ${fmtQty(totalReq)})`
        };
      }
    }
    return { ok: true };
  }

  function validateDevisConversionStock(devisItems, products, allowNegative) {
    return validateSaleStock(devisItems, products, allowNegative);
  }

  function createMovementEntry({ date, type, productId, productName, oldQty, newQty, deltaQty, reason, ref, user, storeId }) {
    const entry = {
      date,
      type,
      productName,
      qty: fmtQty(deltaQty),
      user,
      ref: ref || ''
    };
    if (productId) entry.productId = productId;
    if (storeId) entry.storeId = storeId;
    if (oldQty !== undefined && oldQty !== null && Number.isFinite(Number(oldQty))) entry.oldQty = fmtQty(oldQty);
    if (newQty !== undefined && newQty !== null && Number.isFinite(Number(newQty))) entry.newQty = fmtQty(newQty);
    if (reason) entry.reason = String(reason).trim();
    return entry;
  }

  function validateBarcodeUnique(products, barcode, excludeId = '') {
    const bc = String(barcode || '').trim();
    if (!bc) return { ok: true };
    const dup = (products || []).find(p => p.id !== excludeId && String(p.barcode || '').trim() === bc);
    if (dup) return { ok: false, duplicate: dup, error: `الكودبار (${bc}) ديجا مستعمل للمنتوج: ${dup.name}` };
    return { ok: true };
  }

  function validateRefUnique(products, ref, excludeId = '') {
    const r = String(ref || '').trim().toLowerCase();
    if (!r) return { ok: true };
    const dup = (products || []).find(p => p.id !== excludeId && String(p.ref || '').trim().toLowerCase() === r);
    if (dup) return { ok: false, duplicate: dup, error: `المرجع (${ref}) ديجا مستعمل للمنتوج: ${dup.name}` };
    return { ok: true };
  }

  function generateUniqueBulkRef(existingRefs) {
    let idx = 1;
    let candidate = '';
    do {
      candidate = `IMP-${String(idx).padStart(4, '0')}`;
      idx++;
    } while (existingRefs.has(candidate.toLowerCase()));
    existingRefs.add(candidate.toLowerCase());
    return candidate;
  }

  NS.Inventory = {
    productMatchesSmartQuery,
    getSmartAlerts,
    getRestockGroups,
    validateSaleStock,
    validateDevisConversionStock,
    createMovementEntry,
    validateBarcodeUnique,
    validateRefUnique,
    generateUniqueBulkRef
  };
})(window);
