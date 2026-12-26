(function (global) {
  'use strict';
  const NS = (global.SaniStock = global.SaniStock || {});

  const STORAGE_KEY = 'sanistock_demo_v1';
  const AUTOBACKUP_PREFIX = 'sanistock_demo_autobackup_';
  const THEME_KEY = 'sanistock_demo_theme';
  const ERROR_LOG_MAX = 100;

  const I18N = {
    ar: {
      tabs: {
        dashboard: 'لوحة التحكم',
        sales: 'البيع (Bon)',
        devis: 'عروض الأثمنة (Devis)',
        stock: 'المخزن والجرد',
        purchases: 'الشراء (Achats)',
        expenses: 'المصاريف',
        partners: 'الزبناء والموردين',
        reports: 'التقارير والأرباح',
        settings: 'الإعدادات والأمان'
      },
      sections: {
        ops: 'العمليات اليومية',
        inv: 'المخزون والشراء',
        fin: 'المالية والإدارة'
      },
      bnav: {
        dashboard: 'الرئيسية',
        stock: 'المخزن',
        sales: 'البيع',
        partners: 'الديون',
        more: 'المزيد'
      },
      newSale: 'بيع جديد',
      caisseTitle: 'توزيع الصندوق والأداء (La Caisse)',
      lowStockTitle: 'تنبيهات ذكية (المخزن + الصلاحية)',
      recentSalesTitle: 'آخر المبيعات (Bons de Sortie)',
      viewAll: 'عرض الكل',
      pickProducts: 'اختيار السلع / كودبار'
    },
    fr: {
      tabs: {
        dashboard: 'Tableau de bord',
        sales: 'Ventes (BL)',
        devis: 'Devis',
        stock: 'Stock & Inventaire',
        purchases: 'Achats',
        expenses: 'Dépenses',
        partners: 'Clients & Fourn.',
        reports: 'Rapports',
        settings: 'Paramètres'
      },
      sections: {
        ops: 'Opérations',
        inv: 'Stock & Achats',
        fin: 'Finance & Admin'
      },
      bnav: {
        dashboard: 'Accueil',
        stock: 'Stock',
        sales: 'Vente',
        partners: 'Comptes',
        more: 'Plus'
      },
      newSale: 'Nouvelle Vente',
      caisseTitle: 'Répartition de la Caisse',
      lowStockTitle: 'Alertes Stock & Expiration',
      recentSalesTitle: 'Dernières Ventes',
      viewAll: 'Voir tout',
      pickProducts: 'Articles / Code-barres'
    }
  };

  /**
   * Backend adapter configuration placeholder for future SaaS phases.
   * IMPORTANT: Never store Supabase service_role keys in frontend code.
   */
  const BACKEND = {
    mode: 'local-desktop', // 'local-desktop' | 'browser-only' | (Phase 2: 'supabase')
    supabase: {
      url: '',
      anonKey: ''
    }
  };

  NS.Config = {
    APP_NAME: 'SaniStock Pro',
    VERSION: '5.1.0',
    SCHEMA_VERSION: 1,
    STORAGE_KEY,
    AUTOBACKUP_PREFIX,
    THEME_KEY,
    ERROR_LOG_MAX,
    MAX_AUDIT_LOGS: 500,
    MAX_MOVEMENTS: 400,
    MAX_LOCAL_SNAPSHOTS: 7,
    I18N,
    BACKEND,
    ADMIN_ONLY_TABS: ['purchases', 'expenses', 'reports', 'settings'],
    PAYMENT_MODES: ['Espèces', 'Chèque', 'Effet', 'Virement', 'Crédit']
  };
})(window);
