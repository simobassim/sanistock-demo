(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const { fmtQty, parseStrictNonNegNumber } = NS.Utils;

  const PRODUCT_TEMPLATE_HEADERS = [
    'الاسم', 'الكودبار', 'التصنيف', 'الوحدة', 'ثمن الشراء',
    'ثمن البيع', 'ثمن الجملة', 'الكمية الحالية', 'حد التنبيه', 'اسم المورد'
  ];

  const SUPPLIER_TEMPLATE_HEADERS = [
    'الاسم', 'رقم الهاتف', 'العنوان', 'الرصيد الافتتاحي', 'ملاحظات'
  ];

  function normalizeHeaderKey(h) {
    return String(h || '').replace(/^\uFEFF/, '').replace(/[\u0640]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function detectCsvDelimiter(text) {
    const firstLine = (String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '');
    let inQ = false, commas = 0, semis = 0, tabs = 0;
    for (let i = 0; i < firstLine.length; i++) {
      const ch = firstLine[i];
      if (ch === '"') { inQ = !inQ; continue; }
      if (inQ) continue;
      if (ch === ',') commas++;
      else if (ch === ';') semis++;
      else if (ch === '\t') tabs++;
    }
    if (tabs > commas && tabs > semis) return '\t';
    if (semis > commas) return ';';
    return ',';
  }

  function parseCsvText(rawText) {
    const text = String(rawText || '').replace(/^\uFEFF/, '');
    const delim = detectCsvDelimiter(text);
    const rows = [];
    let row = [], cell = '', inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') { cell += '"'; i++; }
        else if (ch === '"') { inQuotes = false; }
        else { cell += ch; }
      } else {
        if (ch === '"') { inQuotes = true; }
        else if (ch === delim) { row.push(cell.trim()); cell = ''; }
        else if (ch === '\r' && next === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; i++; }
        else if (ch === '\n' || ch === '\r') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
        else { cell += ch; }
      }
    }
    row.push(cell.trim());
    rows.push(row);
    return rows.filter(r => r.some(v => String(v || '').trim() !== ''));
  }

  function findHeaderIndexes(headerRow, aliasMap) {
    const normHeaders = (headerRow || []).map(normalizeHeaderKey);
    const out = {};
    Object.entries(aliasMap).forEach(([field, aliases]) => {
      const idx = normHeaders.findIndex(h => aliases.some(a => normalizeHeaderKey(a) === h));
      if (idx >= 0) out[field] = idx;
    });
    return out;
  }

  function buildCsvString(headers, rows) {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    return '\uFEFF' + [headers.map(esc).join(','), ...(rows || []).map(r => r.map(esc).join(','))].join('\r\n');
  }

  function validateBulkRows(kind, matrix, currentState) {
    if (!Array.isArray(matrix) || matrix.length === 0) {
      return { ok: false, error: 'الملف فارغ أو لا يحتوي على أي سطور.' };
    }
    const header = matrix[0];
    const dataRows = matrix.slice(1).filter(r => Array.isArray(r) && r.some(v => String(v ?? '').trim() !== ''));
    if (dataRows.length === 0) {
      return { ok: false, error: 'الملف فيه العناوين فقط بدون أي بيانات للاستيراد.' };
    }

    if (kind === 'products') {
      const map = findHeaderIndexes(header, {
        name: ['الاسم', 'اسم المنتوج', 'اسم السلعة', 'name', 'nom', 'designation', 'désignation'],
        barcode: ['الكودبار', 'الكود بار', 'باركود', 'barcode', 'code-barres', 'code barres', 'ean'],
        category: ['التصنيف', 'الصنف', 'category', 'catégorie', 'categorie'],
        unit: ['الوحدة', 'unit', 'unité', 'unite'],
        pa: ['ثمن الشراء', 'سعر الشراء', 'pa', 'p.a', 'prix achat', 'purchase_price'],
        pu: ['ثمن البيع', 'سعر البيع', 'pu', 'p.u', 'prix vente', 'sale_price', 'retail_price'],
        wholesalePrice: ['ثمن الجملة', 'سعر الجملة', 'wholesale', 'wholesale_price', 'prix gros', 'gros'],
        stock: ['الكمية الحالية', 'الكمية', 'المخزون', 'stock', 'qte', 'qté', 'quantite', 'quantité'],
        min: ['حد التنبيه', 'الحد الأدنى', 'min', 'stock min', 'seuil', 'min_stock'],
        supplier: ['اسم المورد', 'المورد', 'supplier', 'fournisseur']
      });
      if (map.name === undefined) {
        return { ok: false, error: 'لم يتم العثور على عمود "الاسم". استعمل زر "⬇ نموذج CSV" باش تكون العناوين مطابقة.' };
      }
      const existingByBarcode = new Map();
      (currentState.products || []).forEach(p => {
        const bc = String(p.barcode || '').trim();
        if (bc) existingByBarcode.set(bc, p);
      });
      const existingSups = new Set((currentState.suppliers || []).map(s => String(s.name || '').trim().toLowerCase()));
      const seenFileBarcodes = new Set();
      const newSuppliersSet = new Set();
      const newSuppliersList = [];

      const parsedRows = dataRows.map((r, i) => {
        const lineNo = i + 2;
        const get = f => (map[f] !== undefined ? String(r[map[f]] ?? '').trim() : '');
        const name = get('name');
        const barcode = get('barcode');
        const category = get('category') || 'PVC';
        const unit = get('unit') || 'pcs';
        const supplier = get('supplier');

        const errors = [];
        const warnings = [];
        if (!name) errors.push('الاسم فارغ');

        const paRes = parseStrictNonNegNumber(get('pa'), 'ثمن الشراء', 0);
        const puRes = parseStrictNonNegNumber(get('pu'), 'ثمن البيع', 0);
        const wsRes = parseStrictNonNegNumber(get('wholesalePrice'), 'ثمن الجملة', 0);
        const stRes = parseStrictNonNegNumber(get('stock'), 'الكمية', 0);
        const mnRes = parseStrictNonNegNumber(get('min'), 'حد التنبيه', 5);
        [paRes, puRes, wsRes, stRes, mnRes].forEach(res => { if (!res.ok) errors.push(res.error); });

        let existingMatch = null;
        if (barcode) {
          if (seenFileBarcodes.has(barcode)) {
            errors.push(`كودبار مكرر داخل الملف (${barcode})`);
          } else {
            seenFileBarcodes.add(barcode);
          }
          if (existingByBarcode.has(barcode)) existingMatch = existingByBarcode.get(barcode);
        }

        if (paRes.ok && puRes.ok && paRes.value > 0 && puRes.value > 0 && puRes.value < paRes.value) {
          warnings.push('ثمن البيع أقل من ثمن الشراء');
        }

        if (errors.length === 0 && supplier && !existingSups.has(supplier.toLowerCase()) && !newSuppliersSet.has(supplier.toLowerCase())) {
          newSuppliersSet.add(supplier.toLowerCase());
          newSuppliersList.push(supplier);
        }

        const status = errors.length > 0 ? 'error' : (existingMatch ? 'duplicate' : 'new');
        return {
          lineNo, status, errors, warnings,
          existingId: existingMatch ? existingMatch.id : '',
          existingName: existingMatch ? existingMatch.name : '',
          existingStock: existingMatch ? Number(existingMatch.stock || 0) : 0,
          data: {
            name, barcode, category, baseUnit: unit,
            pa: paRes.ok ? Math.round(paRes.value * 1000) / 1000 : 0,
            paProvided: paRes.ok && !paRes.empty,
            pu: puRes.ok ? Math.round(puRes.value * 100) / 100 : 0,
            puProvided: puRes.ok && !puRes.empty,
            wholesalePrice: wsRes.ok ? Math.round(wsRes.value * 100) / 100 : 0,
            wsProvided: wsRes.ok && !wsRes.empty,
            stock: stRes.ok ? fmtQty(stRes.value) : 0,
            stockProvided: stRes.ok && !stRes.empty,
            min: mnRes.ok ? fmtQty(mnRes.value) : 5,
            supplier
          }
        };
      });
      return { ok: true, rows: parsedRows, newSuppliers: newSuppliersList };
    }

    const map = findHeaderIndexes(header, {
      name: ['الاسم', 'اسم المورد', 'المورد', 'name', 'nom', 'fournisseur', 'supplier'],
      phone: ['رقم الهاتف', 'الهاتف', 'phone', 'tel', 'tél', 'telephone', 'téléphone'],
      address: ['العنوان', 'address', 'adresse', 'ville'],
      openingBalance: ['الرصيد الافتتاحي', 'الرصيد', 'الدين الافتتاحي', 'opening balance', 'solde initial', 'solde'],
      notes: ['ملاحظات', 'ملاحظة', 'notes', 'note', 'remarque', 'remarques']
    });
    if (map.name === undefined) {
      return { ok: false, error: 'لم يتم العثور على عمود "الاسم". استعمل زر "⬇ نموذج الموردين" باش تكون العناوين مطابقة.' };
    }
    const existingByName = new Map();
    (currentState.suppliers || []).forEach(s => existingByName.set(String(s.name || '').trim().toLowerCase(), s));
    const seenFileNames = new Set();

    const parsedRows = dataRows.map((r, i) => {
      const lineNo = i + 2;
      const get = f => (map[f] !== undefined ? String(r[map[f]] ?? '').trim() : '');
      const name = get('name');
      const phone = get('phone');
      const address = get('address');
      const notes = get('notes');
      const errors = [];
      const warnings = [];
      if (!name) errors.push('الاسم فارغ');
      const key = name.toLowerCase();
      if (name) {
        if (seenFileNames.has(key)) errors.push(`اسم مورد مكرر داخل الملف (${name})`);
        else seenFileNames.add(key);
      }
      const obRes = parseStrictNonNegNumber(get('openingBalance'), 'الرصيد الافتتاحي', 0);
      if (!obRes.ok) errors.push(obRes.error);
      const existingMatch = name && existingByName.has(key) ? existingByName.get(key) : null;
      const status = errors.length > 0 ? 'error' : (existingMatch ? 'duplicate' : 'new');
      return {
        lineNo, status, errors, warnings,
        existingId: existingMatch ? existingMatch.id : '',
        data: {
          name, phone, address, notes,
          openingBalance: obRes.ok ? Math.round(obRes.value * 100) / 100 : 0,
          obProvided: obRes.ok && !obRes.empty
        }
      };
    });
    return { ok: true, rows: parsedRows, newSuppliers: [] };
  }

  NS.Csv = {
    PRODUCT_TEMPLATE_HEADERS,
    SUPPLIER_TEMPLATE_HEADERS,
    normalizeHeaderKey,
    detectCsvDelimiter,
    parseCsvText,
    findHeaderIndexes,
    buildCsvString,
    validateBulkRows
  };
})(window);
