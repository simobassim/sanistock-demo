(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const { genId, genUuid, fmtQty, nowStamp } = NS.Utils;

  function roundQty(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    return Math.round(num * 1000) / 1000;
  }

  function ensureTenantRef(stateObj) {
    if (NS.Tenant && typeof NS.Tenant.ensureTenantDefaults === 'function') {
      return NS.Tenant.ensureTenantDefaults(stateObj);
    }
    return { activeBusinessId: 'biz_default', activeStoreId: 'store_main', stores: [] };
  }

  function ensureWarehouseState(stateObj) {
    const t = ensureTenantRef(stateObj);
    const bizId = t.activeBusinessId || 'biz_default';

    const hadWarehouseStock = Boolean(
      stateObj.warehouseStock &&
      typeof stateObj.warehouseStock === 'object' &&
      Object.keys(stateObj.warehouseStock).length > 0
    );

    stateObj.warehouses = Array.isArray(stateObj.warehouses) ? stateObj.warehouses : [];
    stateObj.storeWarehouses = Array.isArray(stateObj.storeWarehouses) ? stateObj.storeWarehouses : [];
    stateObj.warehouseStock = (stateObj.warehouseStock && typeof stateObj.warehouseStock === 'object') ? stateObj.warehouseStock : {};
    stateObj.stockTransfers = Array.isArray(stateObj.stockTransfers) ? stateObj.stockTransfers : [];
    stateObj.nextTransferNumber = stateObj.nextTransferNumber || 1;

    // Ensure every store has at least one primary warehouse
    (t.stores || []).forEach(store => {
      let link = stateObj.storeWarehouses.find(sw => sw.storeId === store.id && sw.isPrimary);
      let wh = link ? stateObj.warehouses.find(w => w.id === link.warehouseId) : null;
      if (!wh) {
        const expectedCode = `WH-${String(store.code || 'MAIN').toUpperCase().replace(/[^A-Z0-9_-]/g, '')}`;
        wh = stateObj.warehouses.find(w => w.businessId === (store.businessId || bizId) && String(w.code || '').toUpperCase() === expectedCode);
        if (!wh) {
          wh = {
            id: store.id === 'store_main' ? 'wh_main' : genId('wh'),
            businessId: store.businessId || bizId,
            code: expectedCode,
            name: `مخزن ${store.name || 'المحل'}`,
            location: store.address || '',
            isDefault: Boolean(store.isDefault || store.id === 'store_main'),
            isActive: true,
            createdAt: nowStamp()
          };
          stateObj.warehouses.push(wh);
        }
        if (!stateObj.storeWarehouses.some(sw => sw.storeId === store.id && sw.warehouseId === wh.id)) {
          stateObj.storeWarehouses.push({
            storeId: store.id,
            warehouseId: wh.id,
            isPrimary: true,
            canSell: true,
            canReceive: true
          });
        }
      }
      if (!stateObj.warehouseStock[wh.id] || typeof stateObj.warehouseStock[wh.id] !== 'object') {
        stateObj.warehouseStock[wh.id] = {};
      }
    });

    // Safe fallback if tenant had no stores somehow
    if (stateObj.warehouses.length === 0) {
      const defWh = {
        id: 'wh_main',
        businessId: bizId,
        code: 'WH-MAIN',
        name: 'مخزن المحل الرئيسي',
        location: '',
        isDefault: true,
        isActive: true,
        createdAt: nowStamp()
      };
      stateObj.warehouses.push(defWh);
      stateObj.warehouseStock[defWh.id] = {};
    }

    const defaultStoreId = t.activeStoreId || (t.stores[0] && t.stores[0].id) || 'store_main';
    const primaryWh = getPrimaryWarehouseForStore(stateObj, defaultStoreId) || stateObj.warehouses[0];

    // One-time non-destructive backfill of legacy shared product.stock into the primary warehouse
    if (!hadWarehouseStock && primaryWh) {
      const bucket = stateObj.warehouseStock[primaryWh.id] = stateObj.warehouseStock[primaryWh.id] || {};
      (stateObj.products || []).forEach(p => {
        if (bucket[p.id] === undefined) {
          bucket[p.id] = roundQty(p.stock || 0);
        }
      });
    } else if (primaryWh) {
      // Ensure newly added products missing in all warehouses inherit their p.stock into primaryWh
      const allWhIds = stateObj.warehouses.map(w => w.id);
      (stateObj.products || []).forEach(p => {
        const existsAnywhere = allWhIds.some(wid => stateObj.warehouseStock[wid] && stateObj.warehouseStock[wid][p.id] !== undefined);
        if (!existsAnywhere) {
          stateObj.warehouseStock[primaryWh.id][p.id] = roundQty(p.stock || 0);
        }
      });
    }

    // Backfill storeId & warehouseId onto historical records where missing
    (stateObj.sales || []).forEach(s => {
      if (!s.storeId) s.storeId = defaultStoreId;
      if (!s.warehouseId) {
        const pwh = getPrimaryWarehouseForStore(stateObj, s.storeId) || primaryWh;
        s.warehouseId = pwh ? pwh.id : 'wh_main';
      }
    });
    (stateObj.purchases || []).forEach(pur => {
      if (!pur.storeId) pur.storeId = defaultStoreId;
      if (!pur.warehouseId) {
        const pwh = getPrimaryWarehouseForStore(stateObj, pur.storeId) || primaryWh;
        pur.warehouseId = pwh ? pwh.id : 'wh_main';
      }
    });
    (stateObj.losses || []).forEach(l => {
      if (!l.storeId) l.storeId = defaultStoreId;
      if (!l.warehouseId) {
        const pwh = getPrimaryWarehouseForStore(stateObj, l.storeId) || primaryWh;
        l.warehouseId = pwh ? pwh.id : 'wh_main';
      }
    });
    (stateObj.movements || []).forEach(m => {
      if (!m.storeId) m.storeId = defaultStoreId;
      if (!m.warehouseId) {
        const pwh = getPrimaryWarehouseForStore(stateObj, m.storeId) || primaryWh;
        m.warehouseId = pwh ? pwh.id : 'wh_main';
      }
    });

    // Ensure activeWarehouseId points to a valid active warehouse
    if (!stateObj.activeWarehouseId || !stateObj.warehouses.some(w => w.id === stateObj.activeWarehouseId && w.isActive !== false)) {
      stateObj.activeWarehouseId = primaryWh ? primaryWh.id : stateObj.warehouses[0].id;
    }

    syncProductStockProjection(stateObj, stateObj.activeWarehouseId);
    return stateObj.warehouses;
  }

  function listWarehouses(stateObj, opts) {
    ensureWarehouseState(stateObj);
    const bizId = ensureTenantRef(stateObj).activeBusinessId;
    const includeInactive = Boolean(opts && opts.includeInactive);
    return stateObj.warehouses.filter(w => (!w.businessId || w.businessId === bizId) && (includeInactive || w.isActive !== false));
  }

  function getWarehouseById(stateObj, warehouseId) {
    if (!warehouseId) return null;
    return (stateObj.warehouses || []).find(w => w.id === warehouseId) || null;
  }

  function getPrimaryWarehouseForStore(stateObj, storeId) {
    if (!storeId) return (stateObj.warehouses || [])[0] || null;
    const link = (stateObj.storeWarehouses || []).find(sw => sw.storeId === storeId && sw.isPrimary);
    if (link) {
      const wh = getWarehouseById(stateObj, link.warehouseId);
      if (wh && wh.isActive !== false) return wh;
    }
    const anyLink = (stateObj.storeWarehouses || []).find(sw => sw.storeId === storeId);
    if (anyLink) {
      const wh = getWarehouseById(stateObj, anyLink.warehouseId);
      if (wh && wh.isActive !== false) return wh;
    }
    return (stateObj.warehouses || []).find(w => w.isDefault && w.isActive !== false) || (stateObj.warehouses || [])[0] || null;
  }

  function getWarehousesForStore(stateObj, storeId) {
    const links = (stateObj.storeWarehouses || []).filter(sw => sw.storeId === storeId);
    return links
      .map(l => {
        const w = getWarehouseById(stateObj, l.warehouseId);
        return w && w.isActive !== false ? { ...w, isPrimary: Boolean(l.isPrimary), canSell: l.canSell !== false, canReceive: l.canReceive !== false } : null;
      })
      .filter(Boolean);
  }

  function getActiveWarehouse(stateObj) {
    if (!Array.isArray(stateObj.warehouses) || stateObj.warehouses.length === 0) {
      ensureWarehouseState(stateObj);
    }
    return getWarehouseById(stateObj, stateObj.activeWarehouseId) || stateObj.warehouses[0];
  }

  function setActiveWarehouse(stateObj, warehouseId) {
    const wh = getWarehouseById(stateObj, warehouseId);
    if (!wh || wh.isActive === false) return { ok: false, error: 'المخزن غير موجود أو غير نشط.' };
    stateObj.activeWarehouseId = wh.id;
    syncProductStockProjection(stateObj, wh.id);
    return { ok: true, warehouse: wh };
  }

  function getStock(stateObj, productId, warehouseId) {
    const wid = warehouseId || (getActiveWarehouse(stateObj) || {}).id;
    if (!wid || !productId) return 0;
    const bucket = (stateObj.warehouseStock && stateObj.warehouseStock[wid]) || null;
    if (bucket && bucket[productId] !== undefined) {
      return roundQty(bucket[productId]);
    }
    return 0;
  }

  function setStock(stateObj, productId, newQty, warehouseId) {
    const wid = warehouseId || (getActiveWarehouse(stateObj) || {}).id;
    if (!wid || !productId) return 0;
    stateObj.warehouseStock = stateObj.warehouseStock || {};
    stateObj.warehouseStock[wid] = stateObj.warehouseStock[wid] || {};
    const clean = roundQty(newQty);
    stateObj.warehouseStock[wid][productId] = clean;
    // Keep legacy product.stock synchronized with active warehouse projection
    if (wid === stateObj.activeWarehouseId) {
      const p = (stateObj.products || []).find(x => x.id === productId);
      if (p) p.stock = clean;
    }
    return clean;
  }

  function adjustStockBy(stateObj, productId, deltaQty, warehouseId) {
    const oldQty = getStock(stateObj, productId, warehouseId);
    const newQty = roundQty(oldQty + Number(deltaQty || 0));
    setStock(stateObj, productId, newQty, warehouseId);
    return { oldQty, newQty };
  }

  function getTotalStock(stateObj, productId) {
    const activeWhs = listWarehouses(stateObj);
    let total = 0;
    activeWhs.forEach(w => {
      total += getStock(stateObj, productId, w.id);
    });
    return roundQty(total);
  }

  function getStockBreakdown(stateObj, productId) {
    return listWarehouses(stateObj).map(w => ({
      warehouseId: w.id,
      code: w.code,
      name: w.name,
      qty: getStock(stateObj, productId, w.id)
    }));
  }

  function syncProductStockProjection(stateObj, warehouseId) {
    const wid = warehouseId || stateObj.activeWarehouseId;
    if (!wid || !stateObj.warehouseStock || !stateObj.warehouseStock[wid]) return;
    const bucket = stateObj.warehouseStock[wid];
    (stateObj.products || []).forEach(p => {
      p.stock = roundQty(bucket[p.id] !== undefined ? bucket[p.id] : 0);
    });
  }

  function createWarehouse(stateObj, payload) {
    const t = ensureTenantRef(stateObj);
    const name = String(payload && payload.name || '').trim();
    const code = String(payload && payload.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const location = String(payload && payload.location || '').trim();
    const storeId = String(payload && payload.storeId || '').trim();
    const setPrimary = Boolean(payload && payload.isPrimary);

    if (name.length < 2) return { ok: false, error: 'اسم المخزن خاصو يكون فيه على الأقل حرفين.' };
    if (!code) return { ok: false, error: 'رمز المخزن (Code) مطلوب (مثلاً: DEPOT1).' };
    if (stateObj.warehouses.some(w => w.businessId === t.activeBusinessId && String(w.code || '').toUpperCase() === code)) {
      return { ok: false, error: `الرمز ${code} مستعمل ديجا في مخزن آخر.` };
    }

    const wh = {
      id: genId('wh'),
      businessId: t.activeBusinessId,
      code,
      name,
      location,
      isDefault: false,
      isActive: true,
      createdAt: nowStamp()
    };
    stateObj.warehouses.push(wh);
    stateObj.warehouseStock[wh.id] = {};
    // Initialize all products to 0 in the brand new independent warehouse
    (stateObj.products || []).forEach(p => { stateObj.warehouseStock[wh.id][p.id] = 0; });

    if (storeId) {
      linkStoreWarehouse(stateObj, storeId, wh.id, setPrimary);
    }
    return { ok: true, warehouse: wh };
  }

  function linkStoreWarehouse(stateObj, storeId, warehouseId, isPrimary) {
    const wh = getWarehouseById(stateObj, warehouseId);
    if (!wh) return { ok: false, error: 'المخزن غير موجود.' };
    if (isPrimary) {
      stateObj.storeWarehouses.forEach(sw => {
        if (sw.storeId === storeId) sw.isPrimary = false;
      });
    }
    const existing = stateObj.storeWarehouses.find(sw => sw.storeId === storeId && sw.warehouseId === warehouseId);
    if (existing) {
      if (isPrimary) existing.isPrimary = true;
      return { ok: true, link: existing };
    }
    const link = {
      storeId,
      warehouseId,
      isPrimary: Boolean(isPrimary) || !stateObj.storeWarehouses.some(sw => sw.storeId === storeId),
      canSell: true,
      canReceive: true
    };
    stateObj.storeWarehouses.push(link);
    return { ok: true, link };
  }

  function executeTransfer(stateObj, payload) {
    const fromId = String(payload && payload.fromWarehouseId || '');
    const toId = String(payload && payload.toWarehouseId || '');
    const reason = String(payload && payload.reason || 'تحويل مخزون').trim() || 'تحويل مخزون';
    const notes = String(payload && payload.notes || '').trim();
    const userLabel = String(payload && payload.user || 'Admin');
    const rawItems = Array.isArray(payload && payload.items) ? payload.items : [];

    if (!fromId || !toId) return { ok: false, error: 'يرجى اختيار المخزن المصدر والمخزن الوجهة.' };
    if (fromId === toId) return { ok: false, error: 'لا يمكن تحويل المخزون إلى نفس المخزن!' };

    const fromWh = getWarehouseById(stateObj, fromId);
    const toWh = getWarehouseById(stateObj, toId);
    if (!fromWh || !toWh) return { ok: false, error: 'أحد المخازن المحددة غير موجود.' };
    if (rawItems.length === 0) return { ok: false, error: 'اختر سلعة واحدة على الأقل للتحويل.' };

    // Aggregate quantities per product to prevent multi-line over-transfer
    const agg = new Map();
    for (const line of rawItems) {
      const pid = String(line.productId || '');
      const qty = roundQty(line.qty);
      if (!pid || qty <= 0) return { ok: false, error: 'الكمية يجب أن تكون أكبر من 0.' };
      agg.set(pid, roundQty((agg.get(pid) || 0) + qty));
    }

    // Validate stock sufficiency across all aggregated items BEFORE mutating anything
    const validatedItems = [];
    for (const [pid, totalQty] of agg.entries()) {
      const prod = (stateObj.products || []).find(p => p.id === pid);
      if (!prod) return { ok: false, error: 'إحدى السلع غير موجودة.' };
      const avail = getStock(stateObj, pid, fromId);
      if (avail + 0.0001 < totalQty) {
        return {
          ok: false,
          error: `⛔ المخزون غير كافٍ في "${fromWh.name}" للسلعة "${prod.name}": المتوفر ${fmtQty(avail)} والمطلوب ${fmtQty(totalQty)}.`
        };
      }
      validatedItems.push({
        productId: prod.id,
        name: prod.name,
        qty: totalQty,
        unit: prod.baseUnit || 'pcs',
        unitCost: Number(prod.pa || 0)
      });
    }

    // Resolve associated stores
    const fromLink = stateObj.storeWarehouses.find(sw => sw.warehouseId === fromId && sw.isPrimary) || stateObj.storeWarehouses.find(sw => sw.warehouseId === fromId);
    const toLink = stateObj.storeWarehouses.find(sw => sw.warehouseId === toId && sw.isPrimary) || stateObj.storeWarehouses.find(sw => sw.warehouseId === toId);
    const t = ensureTenantRef(stateObj);
    const fromStoreId = (fromLink && fromLink.storeId) || t.activeStoreId;
    const toStoreId = (toLink && toLink.storeId) || t.activeStoreId;

    // Generate transfer number & apply atomically
    const num = `TR-${String(stateObj.nextTransferNumber++).padStart(4, '0')}`;
    const stamp = nowStamp();
    const movementsCreated = [];

    validatedItems.forEach(item => {
      const outRes = adjustStockBy(stateObj, item.productId, -item.qty, fromId);
      const inRes = adjustStockBy(stateObj, item.productId, item.qty, toId);
      movementsCreated.push({
        date: stamp,
        type: 'TR_OUT',
        productId: item.productId,
        productName: item.name,
        qty: -item.qty,
        oldQty: outRes.oldQty,
        newQty: outRes.newQty,
        reason: `تحويل → ${toWh.name}${notes ? ' — ' + notes : ''}`,
        ref: num,
        user: userLabel,
        storeId: fromStoreId,
        warehouseId: fromId
      });
      movementsCreated.push({
        date: stamp,
        type: 'TR_IN',
        productId: item.productId,
        productName: item.name,
        qty: item.qty,
        oldQty: inRes.oldQty,
        newQty: inRes.newQty,
        reason: `تحويل ← ${fromWh.name}${notes ? ' — ' + notes : ''}`,
        ref: num,
        user: userLabel,
        storeId: toStoreId,
        warehouseId: toId
      });
    });

    const transfer = {
      id: genId('tr'),
      clientOpId: genUuid(),
      number: num,
      date: stamp,
      fromWarehouseId: fromId,
      toWarehouseId: toId,
      fromWarehouseName: fromWh.name,
      toWarehouseName: toWh.name,
      fromStoreId,
      toStoreId,
      status: 'completed',
      reason,
      notes,
      user: userLabel,
      items: validatedItems
    };

    stateObj.stockTransfers.unshift(transfer);
    syncProductStockProjection(stateObj, stateObj.activeWarehouseId);
    return { ok: true, transfer, movements: movementsCreated };
  }

  function computeInventoryReport(stateObj, warehouseId) {
    ensureWarehouseState(stateObj);
    const isAll = !warehouseId || warehouseId === 'ALL';
    let totalUnits = 0, costValue = 0, retailValue = 0, lowCount = 0, outCount = 0;
    (stateObj.products || []).forEach(p => {
      const qty = isAll ? getTotalStock(stateObj, p.id) : getStock(stateObj, p.id, warehouseId);
      const minT = Number(p.min || 0);
      totalUnits += Math.max(0, qty);
      costValue += Math.max(0, qty) * Number(p.pa || 0);
      retailValue += Math.max(0, qty) * Number(p.pu || 0);
      if (qty <= 0) outCount++;
      else if (qty <= minT) lowCount++;
    });
    return {
      warehouseId: isAll ? 'ALL' : warehouseId,
      totalSkus: (stateObj.products || []).length,
      totalUnits: roundQty(totalUnits),
      costValue: Math.round(costValue * 100) / 100,
      retailValue: Math.round(retailValue * 100) / 100,
      lowCount,
      outCount
    };
  }

  function mergeBackupWarehouses(target, incoming) {
    const mergeById = (arrA, arrB) => {
      const seen = new Set(arrA.map(x => x.id));
      arrB.forEach(x => { if (!seen.has(x.id)) arrA.push(x); });
      return arrA;
    };
    ensureWarehouseState(target);
    if (Array.isArray(incoming.warehouses)) {
      target.warehouses = mergeById(target.warehouses, incoming.warehouses);
    }
    if (Array.isArray(incoming.storeWarehouses)) {
      const seen = new Set(target.storeWarehouses.map(l => `${l.storeId}|${l.warehouseId}`));
      incoming.storeWarehouses.forEach(l => {
        const k = `${l.storeId}|${l.warehouseId}`;
        if (!seen.has(k)) { seen.add(k); target.storeWarehouses.push(l); }
      });
    }
    if (incoming.warehouseStock && typeof incoming.warehouseStock === 'object') {
      Object.entries(incoming.warehouseStock).forEach(([wid, bucket]) => {
        target.warehouseStock[wid] = target.warehouseStock[wid] || {};
        Object.entries(bucket || {}).forEach(([pid, q]) => {
          if (target.warehouseStock[wid][pid] === undefined) {
            target.warehouseStock[wid][pid] = roundQty(q);
          }
        });
      });
    }
    if (Array.isArray(incoming.stockTransfers)) {
      target.stockTransfers = mergeById(target.stockTransfers, incoming.stockTransfers);
    }
    syncProductStockProjection(target, target.activeWarehouseId);
  }

  NS.Warehouse = {
    ensureWarehouseState,
    listWarehouses,
    getWarehouseById,
    getPrimaryWarehouseForStore,
    getWarehousesForStore,
    getActiveWarehouse,
    setActiveWarehouse,
    getStock,
    setStock,
    adjustStockBy,
    getTotalStock,
    getStockBreakdown,
    syncProductStockProjection,
    createWarehouse,
    linkStoreWarehouse,
    executeTransfer,
    computeInventoryReport,
    mergeBackupWarehouses
  };
})(window);
