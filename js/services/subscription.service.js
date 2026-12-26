(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});
  const { todayStr } = NS.Utils;

  const PLANS = [
    {
      id: 'free',
      nameAr: 'مجاني (تجريبي)',
      nameFr: 'Essai Gratuit',
      priceMonthly: 0,
      priceYearly: 0,
      maxStores: 1,
      maxUsers: 2,
      maxProducts: 250,
      maxMonthlySales: 150,
      cloudSync: false,
      multiStore: false,
      featuresAr: ['محل واحد', '2 مستخدمين', '250 منتوج', '150 فاتورة/شهر']
    },
    {
      id: 'starter',
      nameAr: 'المحل (Starter)',
      nameFr: 'Starter',
      priceMonthly: 149,
      priceYearly: 1490,
      maxStores: 1,
      maxUsers: 4,
      maxProducts: 3000,
      maxMonthlySales: -1,
      cloudSync: true,
      multiStore: false,
      featuresAr: ['محل واحد', '4 مستخدمين', '3,000 منتوج', 'مبيعات غير محدودة + سحابة']
    },
    {
      id: 'pro',
      nameAr: 'الاحترافي (Pro)',
      nameFr: 'Pro',
      priceMonthly: 299,
      priceYearly: 2990,
      maxStores: 5,
      maxUsers: 15,
      maxProducts: 25000,
      maxMonthlySales: -1,
      cloudSync: true,
      multiStore: true,
      featuresAr: ['حتى 5 فروع', '15 مستخدم', '25,000 منتوج', 'تعدد الفروع + مزامنة + WhatsApp']
    },
    {
      id: 'enterprise',
      nameAr: 'الموزّع (Enterprise)',
      nameFr: 'Enterprise',
      priceMonthly: 599,
      priceYearly: 5990,
      maxStores: -1,
      maxUsers: -1,
      maxProducts: -1,
      maxMonthlySales: -1,
      cloudSync: true,
      multiStore: true,
      featuresAr: ['فروع غير محدودة', 'مستخدمين غير محدودين', 'منتوجات غير محدودة', 'دعم مخصص للشركات']
    }
  ];

  const STATUS_LABELS = {
    trialing: 'فترة تجريبية',
    active: 'نشط',
    past_due: 'تأخر في الأداء',
    suspended: 'موقوف مؤقتاً',
    cancelled: 'ملغى'
  };

  function getPlanById(planId) {
    return PLANS.find((p) => p.id === planId) || PLANS[0];
  }

  function ensureSubscriptionDefaults(stateObj) {
    if (!stateObj.subscription || typeof stateObj.subscription !== 'object') {
      stateObj.subscription = {
        planId: 'pro',
        status: 'active',
        billingCycle: 'monthly',
        periodStart: todayStr(),
        periodEnd: '',
        events: []
      };
    } else {
      const sub = stateObj.subscription;
      if (!PLANS.some((p) => p.id === sub.planId)) sub.planId = 'pro';
      if (!STATUS_LABELS[sub.status]) sub.status = 'active';
      if (sub.billingCycle !== 'yearly') sub.billingCycle = 'monthly';
      sub.events = Array.isArray(sub.events) ? sub.events : [];
    }
    return stateObj.subscription;
  }

  function computeUsage(stateObj) {
    const biz = NS.Tenant ? NS.Tenant.getActiveBusiness(stateObj) : null;
    const storesCount = NS.Tenant && biz
      ? NS.Tenant.listStores(stateObj, biz.id).length
      : 1;
    const usersCount = NS.Tenant && biz
      ? NS.Tenant.listMembers(stateObj, biz.id).length
      : 1;
    const productsCount = Array.isArray(stateObj.products) ? stateObj.products.length : 0;
    const monthPrefix = todayStr().slice(0, 7);
    const monthlySalesCount = Array.isArray(stateObj.sales)
      ? stateObj.sales.filter((s) => String(s.date || '').slice(0, 7) === monthPrefix).length
      : 0;
    return {
      stores: storesCount,
      users: usersCount,
      products: productsCount,
      monthlySales: monthlySalesCount
    };
  }

  function checkLimit(stateObj, resource) {
    const sub = ensureSubscriptionDefaults(stateObj);
    const plan = getPlanById(sub.planId);
    const usage = computeUsage(stateObj);

    if (sub.status === 'suspended') {
      return {
        allowed: false,
        reason: 'الحساب موقوف مؤقتاً — راجع إعدادات الاشتراك لإعادة التفعيل.',
        plan,
        status: sub.status
      };
    }

    const limitMap = {
      stores: { cur: usage.stores, max: plan.maxStores, label: 'المحلات/الفروع' },
      users: { cur: usage.users, max: plan.maxUsers, label: 'المستخدمين' },
      products: { cur: usage.products, max: plan.maxProducts, label: 'المنتوجات' },
      monthlySales: { cur: usage.monthlySales, max: plan.maxMonthlySales, label: 'فواتير الشهر' }
    };
    const info = limitMap[resource];
    if (!info) return { allowed: true, plan };

    if (info.max !== -1 && info.cur >= info.max) {
      return {
        allowed: false,
        current: info.cur,
        limit: info.max,
        plan,
        reason: `وصلت للحد الأقصى ديال ${info.label} فـ باقة "${plan.nameAr}" (${info.cur}/${info.max}). رقّي الباقة للمتابعة.`
      };
    }
    return { allowed: true, current: info.cur, limit: info.max, plan };
  }

  function setPlan(stateObj, planId, billingCycle, status, note) {
    const sub = ensureSubscriptionDefaults(stateObj);
    const nextPlan = getPlanById(planId);
    if (nextPlan.id !== planId) return { ok: false, error: 'الباقة غير صالحة.' };
    const oldPlan = sub.planId;
    sub.planId = nextPlan.id;
    sub.billingCycle = billingCycle === 'yearly' ? 'yearly' : 'monthly';
    if (status && STATUS_LABELS[status]) sub.status = status;
    sub.periodStart = todayStr();
    const days = sub.billingCycle === 'yearly' ? 365 : 30;
    const end = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    sub.periodEnd = end;
    sub.events.unshift({
      date: new Date().toISOString().slice(0, 16).replace('T', ' '),
      type: oldPlan === nextPlan.id ? 'status_update' : 'plan_change',
      oldPlanId: oldPlan,
      newPlanId: nextPlan.id,
      status: sub.status,
      note: String(note || '')
    });
    if (sub.events.length > 50) sub.events = sub.events.slice(0, 50);
    return { ok: true, subscription: sub, plan: nextPlan };
  }

  NS.Subscription = {
    PLANS,
    STATUS_LABELS,
    getPlanById,
    ensureSubscriptionDefaults,
    computeUsage,
    checkLimit,
    setPlan
  };
})(window);
