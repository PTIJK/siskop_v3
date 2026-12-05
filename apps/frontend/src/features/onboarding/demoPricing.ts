import type { PublicPricingCatalog } from "@siskop/types";

const FREE_FEATURES = [
  "dashboard",
  "members",
  "unit_business",
  "unit_ksp",
  "reports",
  "reports_financial",
  "reports_regulatory",
  "accounting_book",
  "config",
  "config_saving",
  "config_loan",
  "config_branch_units",
  "config_coa",
  "coa_standard_template",
  "config_account_mapping",
  "auto_mapping",
  "config_shu",
  "paid_in_capital"
];

const STARTER_FEATURES = [
  ...FREE_FEATURES,
  "config_roles",
  "config_users",
  "audit_trail"
];

const PRO_FEATURES = [
  ...STARTER_FEATURES,
  "portfolio_quality",
  "period_closing",
  "config_holidays",
  "self_registration",
  "member_portal"
];

/**
 * Dev-only pricing catalog fixture matching the exact Free / Starter / Pro matrix
 * so the landing page pricing cards, default comparison matrix, and Trial banner
 * can be visually previewed at /?demo=1#paket without a running local API.
 *
 * Hidden by default (isActive: false in Platform Admin -> Harga -> Matriks):
 * unit_konsumen, unit_pasar, collector_access, ai_chatbot, ocr.
 */
export const DEMO_PUBLIC_PRICING: PublicPricingCatalog = {
  version: 2,
  currency: "IDR",
  settings: {
    enabledCycles: ["MONTHLY", "YEARLY"],
    yearlyMultiplier: 10,
    defaultPackageCode: "small",
    customEnabled: true,
    customBaseLimits: { members: 50, users: 1, savingTypes: 2, loanTypes: 2 },
    addonsOnFixedPackages: true,
    taxRate: "0.11"
  },
  packages: [
    {
      code: "free",
      name: "Free",
      isCustom: false,
      sortOrder: 1,
      priceMonthly: null,
      priceYearly: null,
      limits: { members: 50, users: 1, savingTypes: 2, loanTypes: 2 },
      features: FREE_FEATURES
    },
    {
      code: "small",
      name: "Starter",
      isCustom: false,
      sortOrder: 2,
      priceMonthly: "1000000",
      priceYearly: "10000000",
      limits: { members: 500, users: 10, savingTypes: 10, loanTypes: 10 },
      features: STARTER_FEATURES
    },
    {
      code: "medium",
      name: "Pro",
      isCustom: false,
      sortOrder: 3,
      priceMonthly: "2000000",
      priceYearly: "20000000",
      limits: { members: 2000, users: 20, savingTypes: null, loanTypes: null },
      features: PRO_FEATURES
    }
  ],
  features: [
    { key: "dashboard", name: "Dashboard", parentKey: null, requires: [], customPrice: "0", priceGroup: null },
    { key: "members", name: "Anggota", parentKey: null, requires: [], customPrice: "0", priceGroup: null },
    { key: "member_receivables", name: "Piutang Anggota", parentKey: null, requires: [], customPrice: "50000", priceGroup: null },
    { key: "unit_business", name: "Unit Usaha", parentKey: null, requires: [], customPrice: "0", priceGroup: null },
    { key: "unit_ksp", name: "KSP", parentKey: "unit_business", requires: [], customPrice: "0", priceGroup: null },
    { key: "reports", name: "Laporan", parentKey: null, requires: [], customPrice: "0", priceGroup: null },
    { key: "reports_financial", name: "Laporan keuangan", parentKey: "reports", requires: [], customPrice: "0", priceGroup: null },
    { key: "reports_regulatory", name: "Laporan regulasi", parentKey: "reports", requires: [], customPrice: "100000", priceGroup: null },
    { key: "accounting_book", name: "Buku Akuntansi", parentKey: "reports", requires: [], customPrice: "150000", priceGroup: null },
    { key: "portfolio_quality", name: "Kualitas portofolio", parentKey: "reports", requires: [], customPrice: "200000", priceGroup: null },
    { key: "reports_market", name: "Laporan pasar", parentKey: "reports", requires: ["unit_pasar"], customPrice: "100000", priceGroup: null },
    { key: "manual_journal", name: "Jurnal manual", parentKey: "reports", requires: ["accounting_book"], customPrice: "150000", priceGroup: null },
    { key: "period_closing", name: "Tutup buku", parentKey: "reports", requires: ["accounting_book"], customPrice: "100000", priceGroup: null },
    { key: "reports_consolidated", name: "Laporan konsolidasi", parentKey: null, requires: ["config_branch_units"], customPrice: "150000", priceGroup: null },
    { key: "config", name: "Konfigurasi", parentKey: null, requires: [], customPrice: "0", priceGroup: null },
    { key: "config_saving", name: "Simpanan", parentKey: "config", requires: [], customPrice: "0", priceGroup: null },
    { key: "config_loan", name: "Pinjaman", parentKey: "config", requires: [], customPrice: "0", priceGroup: null },
    { key: "config_branch_units", name: "Unit koperasi", parentKey: "config", requires: [], customPrice: "50000", priceGroup: null },
    { key: "config_holidays", name: "Hari libur", parentKey: "config", requires: [], customPrice: "50000", priceGroup: null },
    { key: "config_roles", name: "Role & izin", parentKey: "config", requires: [], customPrice: "0", priceGroup: null },
    { key: "config_users", name: "Pengguna (staf/pengurus)", parentKey: "config", requires: [], customPrice: "0", priceGroup: null },
    { key: "config_coa", name: "Chart of Account", parentKey: "config", requires: [], customPrice: "0", priceGroup: null },
    { key: "coa_standard_template", name: "Buat COA Standar", parentKey: "config_coa", requires: ["config_coa"], customPrice: "250000", priceGroup: null },
    { key: "config_account_mapping", name: "Pemetaan Akun", parentKey: "config", requires: ["config_coa"], customPrice: "0", priceGroup: null },
    { key: "auto_mapping", name: "Petakan otomatis", parentKey: "config_account_mapping", requires: ["config_account_mapping"], customPrice: "250000", priceGroup: null },
    { key: "config_shu", name: "Konfigurasi SHU", parentKey: "config", requires: [], customPrice: "0", priceGroup: null },
    { key: "whitelabel", name: "Whitelabel", parentKey: "config", requires: [], customPrice: "1000000", priceGroup: "whitelabel_workspace" },
    { key: "workspace_address", name: "Alamat Workspace", parentKey: "config", requires: [], customPrice: "1000000", priceGroup: "whitelabel_workspace" },
    { key: "paid_in_capital", name: "Modal Disetor", parentKey: "config", requires: [], customPrice: "50000", priceGroup: null },
    { key: "self_registration", name: "Pendaftaran Mandiri", parentKey: "config", requires: [], customPrice: "100000", priceGroup: null },
    { key: "audit_trail", name: "Jejak Audit", parentKey: "config", requires: [], customPrice: "100000", priceGroup: null },
    { key: "member_portal", name: "Akses anggota", parentKey: null, requires: [], customPrice: "200000", priceGroup: null }
  ].map((feat, idx) => ({ ...feat, sortOrder: idx + 1 })),
  volumeAddons: [
    { itemKey: "MEMBERS", stepQty: 100, price: "500000", period: "YEARLY" },
    { itemKey: "USERS", stepQty: 1, price: "20000", period: "YEARLY" },
    { itemKey: "SAVING_TYPES", stepQty: 1, price: "5000", period: "YEARLY" },
    { itemKey: "LOAN_TYPES", stepQty: 1, price: "5000", period: "YEARLY" }
  ],
  supportPlans: []
};
