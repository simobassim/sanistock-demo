(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const { roundMoney, fmtQty } = NS.Utils;

  function calcLineNet(item) {
    const gross = roundMoney(Number(item.qty || 0) * Number(item.pu || 0));
    const disc = Math.min(gross, Math.max(0, roundMoney(Number(item.discount) || 0)));
    return roundMoney(Math.max(0, gross - disc));
  }

  function calcCartTotals(cart, invoiceDiscount, tvaOn) {
    const subtotalCents = (cart || []).reduce((s, c) => s + Math.round(calcLineNet(c) * 100), 0);
    const subtotal = subtotalCents / 100;
    const discount = roundMoney(Math.min(subtotal, Math.max(0, Number(invoiceDiscount) || 0)));
    const afterDiscount = roundMoney(subtotal - discount);
    const tva = tvaOn ? roundMoney(afterDiscount * 0.20) : 0;
    return { subtotal, discount, tvaRate: tvaOn ? 20 : 0, tva, total: roundMoney(afterDiscount + tva) };
  }

  function getSaleReturnedTotal(avoirs, saleId) {
    return (avoirs || [])
      .filter(a => a.saleId === saleId)
      .reduce((s, a) => s + Number(a.total || 0), 0);
  }

  function getSaleNetTotal(avoirs, sale) {
    return Math.max(0, Number(sale.total || 0) - getSaleReturnedTotal(avoirs, sale.id));
  }

  function getSaleReturnedQtyForProduct(avoirs, saleId, lineIdx, productId, name) {
    let sum = 0;
    (avoirs || [])
      .filter(a => a.saleId === saleId)
      .forEach(a => {
        (a.items || []).forEach(i => {
          if (i.lineIdx !== undefined && i.lineIdx !== null) {
            if (i.lineIdx === lineIdx) sum += Number(i.baseQty ?? i.qty);
          } else if ((productId && i.productId === productId) || i.name === name) {
            sum += Number(i.baseQty ?? i.qty);
          }
        });
      });
    return sum;
  }

  /**
   * Single source of truth for gross profit of a sale invoice (historical snapshot).
   * Profit = sum((pu - pa_at_sale) * qty - item_discount) - invoice_discount
   */
  function calcSaleGrossProfit(sale) {
    let profit = -Number(sale.discount || 0);
    (sale.items || []).forEach(i => {
      profit += (Number(i.pu || 0) - Number(i.pa || 0)) * Number(i.qty || 0) - Number(i.discount || 0);
    });
    return profit;
  }

  function calcAvoirProfitImpact(avoir) {
    let delta = Number(avoir.discountShare || 0);
    (avoir.items || []).forEach(i => {
      delta -= (Number(i.pu || 0) - Number(i.pa || 0)) * Number(i.qty || 0);
    });
    return delta;
  }

  function calcClientCurrentDebt(sales, avoirs, name) {
    return (sales || [])
      .filter(s => (s.client || 'CLIENT DIVERS') === name)
      .reduce((sum, s) => sum + Math.max(0, getSaleNetTotal(avoirs, s) - Number(s.paidAmount || 0)), 0);
  }

  function calcSupplierTotalBalance(supplier, purchases) {
    const key = String(supplier.name || '').trim().toLowerCase();
    const purBal = (purchases || [])
      .filter(p => String(p.supplier || '').trim().toLowerCase() === key)
      .reduce((s, p) => s + Math.max(0, Number(p.total || 0) - Number(p.paidAmount || 0)), 0);
    return roundMoney(Number(supplier.openingBalance || 0) + purBal);
  }

  function calcDashboardTodayMetrics(state, dt) {
    const sales = state.sales || [];
    const avoirs = state.avoirs || [];
    const expenses = state.expenses || [];
    const losses = state.losses || [];

    const todaySalesList = sales.filter(s => s.date === dt);
    const todayAvoirsList = avoirs.filter(a => a.date === dt);
    const todayExpenses = expenses.filter(e => e.date === dt).reduce((s, e) => s + Number(e.amount || 0), 0);
    const todayLosses = losses.filter(l => l.date === dt).reduce((s, l) => s + Number(l.costTotal || 0), 0);

    let todaySalesTotal = 0;
    let todayCash = 0;
    let todayCredit = 0;
    let todayOtherPaid = 0;
    let todayGrossProfit = 0;

    todaySalesList.forEach(s => {
      const net = getSaleNetTotal(avoirs, s);
      todaySalesTotal += net;
      const paidList = (s.payments || []).filter(p => p.date === dt && p.amount > 0);
      todayCash += paidList.filter(p => p.mode === 'Espèces').reduce((a, p) => a + Number(p.amount || 0), 0);
      todayOtherPaid += paidList.filter(p => p.mode !== 'Espèces').reduce((a, p) => a + Number(p.amount || 0), 0);
      todayCredit += Math.max(0, net - Number(s.paidAmount || 0));
      todayGrossProfit += calcSaleGrossProfit(s);
    });
    todayAvoirsList.forEach(a => {
      todayGrossProfit += calcAvoirProfitImpact(a);
    });

    return {
      todaySalesList,
      todaySalesTotal,
      todayCash,
      todayCredit,
      todayOtherPaid,
      todayExpenses,
      todayLosses,
      todayGrossProfit,
      todayNetProfit: todayGrossProfit - todayExpenses - todayLosses
    };
  }

  function calcDailyCashDrawer(state, dt) {
    const opening = Number(((state.cashOpenings || {})[dt]) || 0);
    let totalSalesDay = 0;
    let cashSales = 0;
    let creditSales = 0;
    let creditPaymentsCash = 0;
    let refundsCash = 0;
    let grossProfitDay = 0;

    (state.sales || []).forEach(s => {
      if (s.date === dt) {
        totalSalesDay += Number(s.total || 0);
        const initPaid = (s.payments || [])
          .filter(p => p.date === dt && p.amount > 0 && p.mode === 'Espèces')
          .reduce((a, p) => a + Number(p.amount || 0), 0);
        cashSales += initPaid;
        creditSales += Math.max(
          0,
          Number(s.total || 0) - (s.payments || []).filter(p => p.date === dt && p.amount > 0).reduce((a, p) => a + Number(p.amount || 0), 0)
        );
        grossProfitDay += calcSaleGrossProfit(s);
      } else {
        creditPaymentsCash += (s.payments || [])
          .filter(p => p.date === dt && p.amount > 0 && p.mode === 'Espèces')
          .reduce((a, p) => a + Number(p.amount || 0), 0);
      }
      refundsCash += (s.payments || [])
        .filter(p => p.date === dt && p.amount < 0 && p.mode === 'Espèces')
        .reduce((a, p) => a + Math.abs(Number(p.amount || 0)), 0);
    });

    (state.avoirs || [])
      .filter(a => a.date === dt)
      .forEach(a => { grossProfitDay += calcAvoirProfitImpact(a); });

    const cashExpenses = (state.expenses || [])
      .filter(e => e.date === dt && (!e.mode || e.mode === 'Espèces'))
      .reduce((a, e) => a + Number(e.amount || 0), 0);
    const totalExpenses = (state.expenses || [])
      .filter(e => e.date === dt)
      .reduce((a, e) => a + Number(e.amount || 0), 0);
    const lossesDay = (state.losses || [])
      .filter(l => l.date === dt)
      .reduce((a, l) => a + Number(l.costTotal || 0), 0);

    const expectedCash = roundMoney(opening + cashSales + creditPaymentsCash - cashExpenses - refundsCash);
    const netProfitDay = roundMoney(grossProfitDay - totalExpenses - lossesDay);

    return {
      opening, totalSalesDay, cashSales, creditSales, creditPaymentsCash,
      cashExpenses, totalExpenses, lossesDay, refundsCash, expectedCash, netProfitDay
    };
  }

  function calcReportMetrics(state, from, to, storeId) {
    const { inDateRange } = NS.Utils;
    const matchStore = (x) => !storeId || storeId === 'ALL' || !x.storeId || x.storeId === storeId;
    const fSales = (state.sales || []).filter(s => inDateRange(s.date, from, to) && matchStore(s));
    const fAvoirs = (state.avoirs || []).filter(a => inDateRange(a.date, from, to) && matchStore(a));
    const fPur = (state.purchases || []).filter(p => inDateRange(p.date, from, to) && matchStore(p));
    const fExp = (state.expenses || []).filter(e => inDateRange(e.date, from, to) && matchStore(e));
    const fLosses = (state.losses || []).filter(l => inDateRange(l.date, from, to) && matchStore(l));

    const totalSales = fSales.reduce((s, x) => s + Number(x.total || 0), 0) - fAvoirs.reduce((s, a) => s + Number(a.total || 0), 0);
    const totalPur = fPur.reduce((s, x) => s + Number(x.total || 0), 0);
    const totalExp = fExp.reduce((s, x) => s + Number(x.amount || 0), 0);
    const totalLoss = fLosses.reduce((s, l) => s + Number(l.costTotal || 0), 0);

    let grossProfit = 0;
    const prodSales = {};
    fSales.forEach(s => {
      grossProfit += calcSaleGrossProfit(s);
      (s.items || []).forEach(i => {
        const iDisc = Number(i.discount || 0);
        prodSales[i.name] = prodSales[i.name] || { qty: 0, rev: 0 };
        prodSales[i.name].qty += Number(i.baseQty ?? i.qty);
        prodSales[i.name].rev += Number(i.qty || 0) * Number(i.pu || 0) - iDisc;
      });
    });
    fAvoirs.forEach(a => {
      grossProfit += calcAvoirProfitImpact(a);
    });

    const netProfit = grossProfit - totalExp - totalLoss;
    return { totalSales, totalPur, totalExp, totalLoss, grossProfit, netProfit, prodSales };
  }

  function calcCumpCost(oldStock, oldPa, addedQty, addedUnitPa) {
    const prevQty = Math.max(0, Number(oldStock || 0));
    const qty = Math.max(0, Number(addedQty || 0));
    const totalQty = prevQty + qty;
    if (totalQty <= 0) return Math.round(Number(addedUnitPa || oldPa || 0) * 1000) / 1000;
    return Math.round((((prevQty * Number(oldPa || 0)) + (qty * Number(addedUnitPa || 0))) / totalQty) * 1000) / 1000;
  }

  NS.Finance = {
    calcLineNet,
    calcCartTotals,
    getSaleReturnedTotal,
    getSaleNetTotal,
    getSaleReturnedQtyForProduct,
    calcSaleGrossProfit,
    calcAvoirProfitImpact,
    calcClientCurrentDebt,
    calcSupplierTotalBalance,
    calcDashboardTodayMetrics,
    calcDailyCashDrawer,
    calcReportMetrics,
    calcCumpCost,
    fmtQty
  };
})(window);
