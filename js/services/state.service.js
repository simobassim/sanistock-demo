(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});

  function getDefaultData() {
    return {
      lang: 'ar',
      settings: {
        name: 'SANI MEHDI CHIGUER', city: 'CASABLANCA', address: '', phone: '06 00 00 00 00',
        commercial: 'SAID', ice: '', logo: '', returnDays: 15,
        footerNote: 'السلعة المسلمة لا يقبل إرجاعها بعد مرور 15 يوما من تاريخ استلامها',
        allowNegativeStock: false, adminPin: '1234', vendeurPin: '0000', lastBackupDate: '', theme: 'light'
      },
      nextBlNumber: 1914, nextDevisNumber: 101, nextAvoirNumber: 1,
      products: [
        { id: 'p1', ref: 'PVC-110', barcode: '6111000000011', name: 'BOUCHONS 110 PVC', category: 'PVC', pa: 6.00, pu: 8.60, stock: 120, min: 20, baseUnit: 'pcs', packUnit: 'كارطونة', packSize: 20, expiryDate: '' },
        { id: 'p2', ref: 'PVC-032', barcode: '6111000000028', name: 'BOUCHONS 32 PVC', category: 'PVC', pa: 1.00, pu: 1.57, stock: 250, min: 40, baseUnit: 'pcs', packUnit: 'كيس', packSize: 50, expiryDate: '' },
        { id: 'p3', ref: 'GAL-012', barcode: '6111000000035', name: 'BOUCHON GALV 1/2', category: 'Cuivre & Galva', pa: 0.85, pu: 1.25, stock: 800, min: 100, baseUnit: 'pcs', packUnit: 'كارطونة', packSize: 100, expiryDate: '' },
        { id: 'p4', ref: 'FLX-040', barcode: '6111000000042', name: 'FLIXIBLE PORTO 1/2X1/2 MF 40*', category: 'Flexibles & Chauffe-eau', pa: 9.50, pu: 13.50, stock: 90, min: 15, baseUnit: 'pcs', packUnit: 'كارطونة', packSize: 25, expiryDate: '' },
        { id: 'p5', ref: 'CUI-034', barcode: '6111000000059', name: 'BOUCHON FEM CUIVRE 3/4', category: 'Cuivre & Galva', pa: 4.50, pu: 6.80, stock: 65, min: 15, baseUnit: 'pcs', packUnit: '', packSize: 1, expiryDate: '' },
        { id: 'p6', ref: 'FIX-CHF', barcode: '6111000000066', name: 'FIXATION CHAUFEAU', category: 'Fixation & Accessoires', pa: 4.00, pu: 6.50, stock: 50, min: 10, baseUnit: 'pcs', packUnit: 'علبة', packSize: 10, expiryDate: '' },
        { id: 'p7', ref: 'FIX-LAV', barcode: '6111000000073', name: 'FIXATION LAVABO BES', category: 'Fixation & Accessoires', pa: 4.00, pu: 6.50, stock: 45, min: 10, baseUnit: 'pcs', packUnit: 'علبة', packSize: 10, expiryDate: '' },
        { id: 'p8', ref: 'MIT-137', barcode: '6111000000080', name: 'PRO MITIGEUR LAVABO 137 CALIDA', category: 'Robinetterie', pa: 165.00, pu: 220.00, stock: 14, min: 5, baseUnit: 'pcs', packUnit: 'كارطونة', packSize: 12, expiryDate: '' },
        { id: 'p9', ref: 'MIT-155', barcode: '6111000000097', name: 'PRO MITIGEUR LAVABO 155 CALIDA', category: 'Robinetterie', pa: 210.00, pu: 280.00, stock: 10, min: 5, baseUnit: 'pcs', packUnit: 'كارطونة', packSize: 12, expiryDate: '' },
        { id: 'p10', ref: 'PVC-T110', barcode: '6111000000103', name: 'TUBE PVC 110 (عبار)', category: 'PVC', pa: 13.00, pu: 18.00, stock: 12.5, min: 10, baseUnit: 'm', packUnit: 'قصبة (4m)', packSize: 4, expiryDate: '' },
        { id: 'p11', ref: 'COL-PVC', barcode: '6111000000110', name: 'COLLE PVC TANGIT 250ML', category: 'Colle & Produits', pa: 22.00, pu: 32.00, stock: 3, min: 8, baseUnit: 'pcs', packUnit: 'كارطونة', packSize: 12, expiryDate: '2027-01-10' }
      ],
      sales: [{
        id: 's1913', blNumber: 'BL N°1913', date: '2026-12-03', echeance: '2026-12-03',
        client: 'OULFA', commercial: 'SAID', mode: 'Espèces', ref: '', discount: 0, tvaRate: 0,
        status: 'paid', paidAmount: 4883.90, total: 4883.90,
        payments: [{ date: '2026-12-03', amount: 4883.90, mode: 'Espèces', user: 'Admin' }],
        items: [
          { productId: 'p1', name: 'BOUCHONS 110 PVC', qty: 30, baseQty: 30, unit: 'pcs', pu: 8.60, pa: 6.00 },
          { productId: 'p2', name: 'BOUCHONS 32 PVC', qty: 50, baseQty: 50, unit: 'pcs', pu: 1.57, pa: 1.00 },
          { productId: 'p3', name: 'BOUCHON GALV 1/2', qty: 500, baseQty: 500, unit: 'pcs', pu: 1.25, pa: 0.85 },
          { productId: 'p4', name: 'FLIXIBLE PORTO 1/2X1/2 MF 40*', qty: 40, baseQty: 40, unit: 'pcs', pu: 13.50, pa: 9.50 },
          { productId: 'p5', name: 'BOUCHON FEM CUIVRE 3/4', qty: 18, baseQty: 18, unit: 'pcs', pu: 6.80, pa: 4.50 },
          { productId: 'p6', name: 'FIXATION CHAUFEAU', qty: 20, baseQty: 20, unit: 'pcs', pu: 6.50, pa: 4.00 },
          { productId: 'p7', name: 'FIXATION LAVABO BES', qty: 20, baseQty: 20, unit: 'pcs', pu: 6.50, pa: 4.00 },
          { productId: 'p8', name: 'PRO MITIGEUR LAVABO 137 CALIDA', qty: 6, baseQty: 6, unit: 'pcs', pu: 220.00, pa: 165.00 },
          { productId: 'p9', name: 'PRO MITIGEUR LAVABO 155 CALIDA', qty: 6, baseQty: 6, unit: 'pcs', pu: 280.00, pa: 210.00 }
        ]
      }],
      devis: [],
      avoirs: [],
      auditLogs: [],
      cashOpenings: {},
      cashClosings: [],
      customerLimits: {},
      losses: [],
      heldCarts: [],
      suppliers: [{
        id: 'sup1', name: 'STE CALIDA MAROC', phone: '', address: '', openingBalance: 0, notes: ''
      }],
      purchases: [{
        id: 'pur1', date: '2026-12-01', ref: 'FAC-2026-88', supplier: 'STE CALIDA MAROC',
        mode: 'Chèque', status: 'paid', total: 4230.00, paidAmount: 4230.00,
        payments: [{ date: '2026-12-01', amount: 4230.00, mode: 'Chèque', user: 'Admin' }],
        items: [
          { productId: 'p8', name: 'PRO MITIGEUR LAVABO 137 CALIDA', qty: 10, baseQty: 10, unit: 'pcs', pa: 165.00 },
          { productId: 'p9', name: 'PRO MITIGEUR LAVABO 155 CALIDA', qty: 12, baseQty: 12, unit: 'pcs', pa: 210.00 }
        ]
      }],
      expenses: [{ id: 'exp1', date: '2026-12-02', category: 'نقل وتوصيل', note: 'توصيل سلعة من درب عمر', amount: 180.00 }],
      movements: [{ date: '2026-12-01 10:15', type: 'IN', productName: 'PRO MITIGEUR LAVABO 137 CALIDA', qty: 10, user: 'Admin', ref: 'FAC-2026-88' }]
    };
  }

  function migrateState(data) {
    const def = getDefaultData();
    data.settings = { ...def.settings, ...(data.settings || {}) };
    data.devis = Array.isArray(data.devis) ? data.devis : [];
    data.avoirs = Array.isArray(data.avoirs) ? data.avoirs : [];
    data.expenses = Array.isArray(data.expenses) ? data.expenses.map(e => ({ mode: 'Espèces', ...e })) : [];
    data.movements = Array.isArray(data.movements) ? data.movements : [];
    data.auditLogs = Array.isArray(data.auditLogs) ? data.auditLogs : [];
    data.cashOpenings = (data.cashOpenings && typeof data.cashOpenings === 'object') ? data.cashOpenings : {};
    data.cashClosings = Array.isArray(data.cashClosings) ? data.cashClosings : [];
    data.customerLimits = (data.customerLimits && typeof data.customerLimits === 'object') ? data.customerLimits : {};
    data.losses = Array.isArray(data.losses) ? data.losses : [];
    data.heldCarts = Array.isArray(data.heldCarts) ? data.heldCarts : [];
    data.nextDevisNumber = data.nextDevisNumber || 101;
    data.nextAvoirNumber = data.nextAvoirNumber || 1;
    data.products = (data.products || []).map(p => ({
      barcode: '', location: '', supplier: '', wholesalePrice: 0, baseUnit: 'pcs',
      packUnit: '', packSize: 1, expiryDate: '', degroupTargetId: '', degroupFactor: 0, image: '', ...p
    }));
    data.sales = (data.sales || []).map(s => ({
      discount: 0, tvaRate: 0,
      payments: Array.isArray(s.payments) ? s.payments : (s.paidAmount > 0 ? [{ date: s.date, amount: s.paidAmount, mode: s.mode, user: 'Admin' }] : []),
      items: (s.items || []).map(i => ({ baseQty: i.baseQty ?? i.qty, unit: i.unit || 'pcs', ...i })),
      ...s
    }));
    data.purchases = (data.purchases || []).map(p => {
      const paid = p.paidAmount !== undefined ? p.paidAmount : (p.status === 'paid' ? p.total : 0);
      return {
        status: paid >= p.total - 0.01 ? 'paid' : (paid > 0 ? 'partial' : 'unpaid'),
        paidAmount: paid,
        payments: Array.isArray(p.payments) ? p.payments : (paid > 0 ? [{ date: p.date, amount: paid, mode: p.mode, user: 'Admin' }] : []),
        ...p
      };
    });
    data.suppliers = Array.isArray(data.suppliers)
      ? data.suppliers.map(sup => ({
          id: sup.id || ('sup' + Date.now() + Math.random().toString(36).slice(2, 6)),
          name: String(sup.name || '').trim(),
          phone: String(sup.phone || '').trim(),
          address: String(sup.address || '').trim(),
          openingBalance: Number(sup.openingBalance || 0) || 0,
          notes: String(sup.notes || '').trim()
        })).filter(sup => sup.name)
      : [];
    const supSeen = new Set(data.suppliers.map(sup => sup.name.toLowerCase()));
    const ensureSup = (rawName, idx) => {
      const nm = String(rawName || '').trim();
      if (!nm || supSeen.has(nm.toLowerCase())) return;
      supSeen.add(nm.toLowerCase());
      data.suppliers.push({ id: `sup_m_${idx}_${nm.length}`, name: nm, phone: '', address: '', openingBalance: 0, notes: '' });
    };
    data.purchases.forEach((p, idx) => ensureSup(p.supplier, idx));
    data.products.forEach((p, idx) => ensureSup(p.supplier, idx + 10000));
    if (NS.Tenant && typeof NS.Tenant.ensureTenantDefaults === 'function') {
      NS.Tenant.ensureTenantDefaults(data);
    }
    if (NS.Subscription && typeof NS.Subscription.ensureSubscriptionDefaults === 'function') {
      NS.Subscription.ensureSubscriptionDefaults(data);
    }
    if (NS.Warehouse && typeof NS.Warehouse.ensureWarehouseState === 'function') {
      NS.Warehouse.ensureWarehouseState(data);
    }
    return data;
  }

  function mergeBackupStates(target, incoming) {
    const mergeById = (arrA, arrB) => {
      const seen = new Set(arrA.map(x => x.id));
      arrB.forEach(x => { if (!seen.has(x.id)) arrA.push(x); });
      return arrA;
    };
    target.products = mergeById(target.products, incoming.products || []);
    target.sales = mergeById(target.sales, incoming.sales || []);
    target.devis = mergeById(target.devis, incoming.devis || []);
    target.avoirs = mergeById(target.avoirs, incoming.avoirs || []);
    target.purchases = mergeById(target.purchases, incoming.purchases || []);
    target.expenses = mergeById(target.expenses, incoming.expenses || []);
    target.losses = mergeById(Array.isArray(target.losses) ? target.losses : [], incoming.losses || []);
    target.cashClosings = mergeById(Array.isArray(target.cashClosings) ? target.cashClosings : [], incoming.cashClosings || []);
    target.movements = Array.isArray(target.movements) ? target.movements : [];
    const movSeen = new Set(target.movements.map(m => `${m.date}|${m.type}|${m.productName}|${m.qty}|${m.ref}`));
    (incoming.movements || []).forEach(m => {
      const k = `${m.date}|${m.type}|${m.productName}|${m.qty}|${m.ref}`;
      if (!movSeen.has(k)) { movSeen.add(k); target.movements.push(m); }
    });
    target.suppliers = Array.isArray(target.suppliers) ? target.suppliers : [];
    const supNames = new Set(target.suppliers.map(s => (s.name || '').toLowerCase()));
    (incoming.suppliers || []).forEach(s => {
      const nm = String(s.name || '').trim();
      if (nm && !supNames.has(nm.toLowerCase())) {
        supNames.add(nm.toLowerCase());
        target.suppliers.push(s);
      }
    });
    target.customerLimits = { ...(incoming.customerLimits || {}), ...(target.customerLimits || {}) };
    target.cashOpenings = { ...(incoming.cashOpenings || {}), ...(target.cashOpenings || {}) };
    if (NS.Tenant && typeof NS.Tenant.ensureTenantDefaults === 'function') {
      const tTarget = NS.Tenant.ensureTenantDefaults(target);
      if (incoming.tenant && typeof incoming.tenant === 'object') {
        tTarget.businesses = mergeById(tTarget.businesses, incoming.tenant.businesses || []);
        tTarget.stores = mergeById(tTarget.stores, incoming.tenant.stores || []);
        tTarget.memberships = mergeById(tTarget.memberships, incoming.tenant.memberships || []);
      }
    }
    if (NS.Warehouse && typeof NS.Warehouse.mergeBackupWarehouses === 'function') {
      NS.Warehouse.mergeBackupWarehouses(target, incoming);
    }
    return target;
  }

  NS.State = {
    getDefaultData,
    migrateState,
    mergeBackupStates
  };
})(window);
