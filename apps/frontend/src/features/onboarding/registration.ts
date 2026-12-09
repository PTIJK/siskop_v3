import { PROVINCES } from "@siskop/types";
import type { BillingCycle, OnboardingRegistration, PricingSelection, PublicPricingCatalog } from "@siskop/types";

type Package = PublicPricingCatalog["packages"][number];

export function activationMessage(packageCode: string, requiresPayment: boolean): string {
  if (packageCode === "free") return requiresPayment
    ? "Trial memerlukan persetujuan admin platform. Faktur dikirim setelah disetujui."
    : "Trial gratis 3 hari dimulai setelah persetujuan admin platform.";
  return requiresPayment
    ? "Menunggu persetujuan admin platform. Faktur dikirim setelah disetujui dan harga final mengikuti faktur."
    : "Paket aktif setelah pendaftaran disetujui admin platform.";
}

/**
 * The business types self-registration offers. Pasar management is a JASA unit,
 * so "Koperasi pasar" is JASA. Produsen and Pemasaran have no feature in the
 * package matrix, so they are not offered here.
 */
export type UnitChoiceType = "KSP" | "KONSUMEN" | "JASA";

export const UNIT_CHOICES: { type: UnitChoiceType; label: string; hint: string; unitName: string; feature: string | null }[] = [
  { type: "KSP", label: "Simpan pinjam", hint: "Simpanan dan pinjaman anggota.", unitName: "Simpan pinjam", feature: null },
  { type: "KONSUMEN", label: "Konsumen", hint: "Toko atau waserda untuk anggota.", unitName: "Konsumen", feature: "unit_konsumen" },
  { type: "JASA", label: "Pasar", hint: "Pengelolaan pasar, kios, dan retribusi.", unitName: "Pengelola pasar", feature: "unit_pasar" }
];

const choice = (type: UnitChoiceType) => UNIT_CHOICES.find((c) => c.type === type) as (typeof UNIT_CHOICES)[number];

/** Whether a package that grants `features` can host this business type. The server checks the same rule. */
export function unitAllowed(type: UnitChoiceType, features: readonly string[]): boolean {
  const need = choice(type).feature;
  return need === null || features.includes(need);
}

/** What a Custom selection must carry for this business type. */
export function requiredCustomFeatures(type: UnitChoiceType): string[] {
  const need = choice(type).feature;
  return need === null ? [] : [need];
}

export function priceOf(pkg: Package, cycle: BillingCycle): string | null {
  return cycle === "MONTHLY" ? pkg.priceMonthly : pkg.priceYearly;
}

export function registrationBillingCycle(catalog: PublicPricingCatalog): BillingCycle {
  return catalog.settings.enabledCycles.includes("MONTHLY") ? "MONTHLY" : "YEARLY";
}

export function packagesForBillingCycle(catalog: PublicPricingCatalog, cycle: BillingCycle) {
  return catalog.packages.filter((pkg) =>
    priceOf(pkg, cycle) !== null || (pkg.priceMonthly === null && pkg.priceYearly === null)
  );
}

/** Percent saved by paying a year at once instead of twelve months; null when there is no price to compare. */
export function yearlySaving(pkg: Package): number | null {
  if (pkg.priceMonthly === null || pkg.priceYearly === null) return null;
  const twelve = Number(pkg.priceMonthly) * 12;
  return twelve <= 0 ? null : Math.round(((twelve - Number(pkg.priceYearly)) / twelve) * 100);
}

/** Reads the package and referral from a registration link. */
export function parseDeepLink(
  params: URLSearchParams,
  catalog: PublicPricingCatalog
): { packageCode: string | null; referralCode: string | null } {
  const code = params.get("package");
  const pkg = catalog.packages.find((p) => p.code === code);
  const packageCode = pkg && (!pkg.isCustom || catalog.settings.customEnabled) ? pkg.code : null;
  const ref = params.get("ref")?.trim() ?? "";
  return { packageCode, referralCode: ref !== "" && ref.length <= 30 ? ref : null };
}

const REFERRAL_KEY = "siskop.referral";
const REFERRAL_TTL_MS = 60 * 86_400_000;

interface ReferralStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): ReferralStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The code remembered from an earlier visit, or null once it is 60 days old, unreadable or missing. */
export function recalledReferral(storage: ReferralStorage | null = browserStorage(), now = Date.now()): string | null {
  try {
    const saved = JSON.parse(storage?.getItem(REFERRAL_KEY) ?? "null") as { code?: unknown; at?: unknown } | null;
    return saved && typeof saved.code === "string" && typeof saved.at === "number" && now - saved.at < REFERRAL_TTL_MS ? saved.code : null;
  } catch {
    return null;
  }
}

/** First code wins: a live remembered code is not replaced by a later link. */
export function rememberReferral(code: string, storage: ReferralStorage | null = browserStorage(), now = Date.now()): void {
  try {
    if (!storage || recalledReferral(storage, now) !== null) return;
    storage.setItem(REFERRAL_KEY, JSON.stringify({ code, at: now }));
  } catch {
    // Storage may be blocked (private window); the code then only lives in the URL.
  }
}

/** Keeps the partner's code on a register link. */
export function referralLink(path: string, code: string | null): string {
  if (!code) return path;
  return `${path}${path.includes("?") ? "&" : "?"}ref=${encodeURIComponent(code)}`;
}

export function startingSelection(
  catalog: PublicPricingCatalog,
  link: { packageCode: string | null }
): PricingSelection {
  const fallback = catalog.packages.find((p) => p.code === catalog.settings.defaultPackageCode) ?? catalog.packages[0];
  return {
    packageCode: link.packageCode ?? fallback?.code ?? "",
    billingCycle: registrationBillingCycle(catalog),
    featureKeys: [],
    addons: []
  };
}

export const MIN_REGISTRATION_PASSWORD_LENGTH = 15;

export function registrationPasswordMeetsMinimum(password: string): boolean {
  return Array.from(password).length >= MIN_REGISTRATION_PASSWORD_LENGTH;
}

export interface RegistrationForm {
  tenantName: string;
  registrationNo: string;
  type: "KONVENSIONAL" | "SYARIAH";
  address: string;
  province: string;
  city: string;
  unitType: UnitChoiceType;
  adminName: string;
  email: string;
  password: string;
  confirmPassword: string;
  /** Optional partner code; blank means none. */
  referralCode: string;
}

export function typeFromCooperativeName(name: string): RegistrationForm["type"] {
  const words = name.toLowerCase().replace(/['’‘]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  if (/\b(?:konvensional|non\s*(?:syariah|shariah?))\b/.test(words)) return "KONVENSIONAL";
  return /\b(?:syariah|shariah?|kspps|uspps|bmt|baitul\s+maal\s+(?:wat|wa)\s+tamwil)\b/.test(words) ? "SYARIAH" : "KONVENSIONAL";
}

/** What is wrong with a wizard step, in the user's words. Empty means the step may continue. */
export function stepProblems(step: 1 | 2 | 3 | 4, form: RegistrationForm, quote: { effectiveFeatures: readonly string[] }): string[] {
  const problems: string[] = [];
  if (step === 1) {
    if (form.tenantName.trim().length < 2) problems.push("Nama koperasi wajib diisi (minimal 2 karakter).");
    if (form.registrationNo.trim() === "") problems.push("Nomor badan hukum wajib diisi.");
    if (form.address.trim().length < 5) problems.push("Alamat koperasi minimal 5 karakter.");
    if (!PROVINCES.some(({ code }) => code === form.province)) problems.push("Pilih provinsi koperasi.");
    if (!form.city.trim()) problems.push("Kota/kabupaten koperasi wajib diisi.");
  }
  if (step === 3 && !unitAllowed(form.unitType, quote.effectiveFeatures)) {
    problems.push(`Paket ini tidak mencakup unit ${choice(form.unitType).label}. Pilih paket yang mencakupnya.`);
  }
  if (step === 4) {
    if (form.adminName.trim().length < 2) problems.push("Nama pengelola wajib diisi (minimal 2 karakter).");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) problems.push("Email pengelola tidak valid.");
    if (!registrationPasswordMeetsMinimum(form.password)) problems.push(`Kata sandi minimal ${MIN_REGISTRATION_PASSWORD_LENGTH} karakter.`);
    else if (form.password !== form.confirmPassword) problems.push("Konfirmasi kata sandi belum cocok.");
  }
  return problems;
}

export function normalizeRegistrationNo(value: string): string {
  const normalized = value.trim().toUpperCase().replace(/\s*([/.–-])\s*/g, "$1").replace(/\s+/g, " ");
  const legacy = /^\d+ BH(?: [A-Z0-9]+(?:\.[A-Z0-9]+)*){0,2} (?:\d{2}|\d{4})$/;
  if (legacy.test(normalized)) return normalized.replaceAll(" ", "/");
  return normalized.replace(
    /^AHU (\d+) AH (\d{2}) (\d{2}) (?:TAHUN )?(\d{4})$/,
    "AHU-$1.AH.$2.$3.TAHUN $4"
  );
}

/** The request body: a package selection and the koperasi's details. No amount is ever sent. */
type NativeRegistrationCredentials = { email: string; password: string; challenge: string; code: string };
export function buildRegistration(form: RegistrationForm, selection: PricingSelection, proof: string | NativeRegistrationCredentials):
  Omit<OnboardingRegistration, "idToken"> & ({ idToken: string } | { credentials: NativeRegistrationCredentials }) {
  return {
    subscription: selection,
    tenantName: form.tenantName.trim().replace(/\s*\r?\n\s*/g, " "),
    registrationNo: normalizeRegistrationNo(form.registrationNo),
    address: form.address.trim(),
    province: form.province,
    city: form.city.trim(),
    type: form.type,
    adminName: form.adminName.trim(),
    firstUnit: { type: form.unitType, name: choice(form.unitType).unitName },
    ...(typeof proof === "string" ? { idToken: proof } : { credentials: proof }),
    ...(form.referralCode.trim() !== "" ? { referralCode: form.referralCode.trim() } : {})
  };
}

/** "0.1100" -> "11%", "0.115" -> "11,5%"; null when the owner has set no VAT. */
export function formatTaxRate(rate: string | null): string | null {
  if (rate === null) return null;
  return `${(Number(rate) * 100).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`;
}
