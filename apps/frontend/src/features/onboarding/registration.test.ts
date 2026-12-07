import { describe, expect, it } from "vitest";
import type { PublicPricingCatalog } from "@siskop/types";
import {
  buildRegistration,
  formatTaxRate,
  normalizeRegistrationNo,
  parseDeepLink,
  priceOf,
  recalledReferral,
  referralLink,
  rememberReferral,
  requiredCustomFeatures,
  startingSelection,
  stepProblems,
  registrationPasswordMeetsMinimum,
  typeFromCooperativeName,
  unitAllowed,
  yearlySaving,
  type RegistrationForm
} from "./registration";

describe("cooperative operating principle suggestion", () => {
  it.each([
    ["Koperasi Simpan Pinjam Syari’ah Amanah", "SYARIAH"],
    ["KSPPS Sejahtera", "SYARIAH"],
    ["KSU Baitul Maal wat Tamwil Sejahtera", "SYARIAH"],
    ["Koperasi Non-Syariah Sejahtera", "KONVENSIONAL"],
    ["KSP Karyawan Muhammadiyah", "KONVENSIONAL"],
    ["KSU Amanah", "KONVENSIONAL"]
  ] as const)("suggests %s based on explicit name terms", (name, expected) => {
    expect(typeFromCooperativeName(name)).toBe(expected);
  });
});

const pkg = (code: string, monthly: string | null, yearly: string | null, isCustom = false): PublicPricingCatalog["packages"][number] => ({
  code,
  name: code,
  isCustom,
  sortOrder: 1,
  priceMonthly: monthly,
  priceYearly: yearly,
  limits: { members: 50, users: 1, savingTypes: 2, loanTypes: 2 },
  features: []
});

const catalog = {
  version: 1,
  currency: "IDR",
  packages: [pkg("free", null, null), pkg("small", "500000", "5000000"), pkg("medium", "1000000", "10000000"), pkg("custom", null, null, true)],
  features: [],
  volumeAddons: [],
  supportPlans: [],
  settings: {
    yearlyMultiplier: 10,
    enabledCycles: ["MONTHLY", "YEARLY"],
    defaultPackageCode: "free",
    customEnabled: true,
    customBaseLimits: { members: 50, users: 1, savingTypes: 2, loanTypes: 2 },
    addonsOnFixedPackages: true,
    taxRate: "0.1100"
  }
} as PublicPricingCatalog;

const form = (over: Partial<RegistrationForm> = {}): RegistrationForm => ({
  tenantName: "Koperasi Sejahtera",
  registrationNo: "123/BH/2026",
  type: "KONVENSIONAL",
  address: "Jl. Merdeka No. 1",
  province: "35",
  city: " Surabaya ",
  unitType: "KSP",
  adminName: "Budi Santoso",
  method: "password",
  email: "budi@koperasi.id",
  password: "rumput awan layar",
  confirmPassword: "rumput awan layar",
  referralCode: "",
  ...over
});

describe("unitAllowed", () => {
  it("allows KSP on any package", () => {
    expect(unitAllowed("KSP", [])).toBe(true);
  });

  it("allows Konsumen and Pasar only when the package includes the unit", () => {
    expect(unitAllowed("KONSUMEN", ["unit_ksp"])).toBe(false);
    expect(unitAllowed("KONSUMEN", ["unit_konsumen"])).toBe(true);
    expect(unitAllowed("JASA", ["unit_konsumen"])).toBe(false);
    expect(unitAllowed("JASA", ["unit_pasar"])).toBe(true);
  });
});

describe("requiredCustomFeatures", () => {
  it("names the unit feature a Custom selection must carry", () => {
    expect(requiredCustomFeatures("KSP")).toEqual([]);
    expect(requiredCustomFeatures("KONSUMEN")).toEqual(["unit_konsumen"]);
    expect(requiredCustomFeatures("JASA")).toEqual(["unit_pasar"]);
  });
});

describe("priceOf and yearlySaving", () => {
  it("returns the price for the cycle, or null for a free package", () => {
    expect(priceOf(catalog.packages[1]!, "MONTHLY")).toBe("500000");
    expect(priceOf(catalog.packages[1]!, "YEARLY")).toBe("5000000");
    expect(priceOf(catalog.packages[0]!, "MONTHLY")).toBeNull();
  });

  it("shows the yearly saving against twelve monthly payments, rounded", () => {
    expect(yearlySaving(catalog.packages[1]!)).toBe(17);
    expect(yearlySaving(catalog.packages[0]!)).toBeNull();
    expect(yearlySaving(catalog.packages[3]!)).toBeNull();
  });
});

describe("parseDeepLink", () => {
  const q = (s: string) => new URLSearchParams(s);

  it("reads a known package from an existing annual link", () => {
    expect(parseDeepLink(q("package=small&cycle=yearly"), catalog)).toEqual({ packageCode: "small", referralCode: null });
  });

  it("ignores an unknown package and legacy cycle parameters", () => {
    expect(parseDeepLink(q("package=platinum&cycle=weekly"), catalog)).toEqual({ packageCode: null, referralCode: null });
    const monthlyOnly = { ...catalog, settings: { ...catalog.settings, enabledCycles: ["MONTHLY"] } } as PublicPricingCatalog;
    expect(parseDeepLink(q("package=small&cycle=yearly"), monthlyOnly)).toEqual({ packageCode: "small", referralCode: null });
  });

  it("ignores Custom when the owner has switched it off", () => {
    const off = { ...catalog, settings: { ...catalog.settings, customEnabled: false } } as PublicPricingCatalog;
    expect(parseDeepLink(q("package=custom"), off).packageCode).toBeNull();
  });
});

describe("referral capture", () => {
  const q = (s: string) => new URLSearchParams(s);
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };
  const day = 86_400_000;

  it("reads ref from the link, trimmed, and treats blank as none", () => {
    expect(parseDeepLink(q("ref=%20nex-abc123%20"), catalog).referralCode).toBe("nex-abc123");
    expect(parseDeepLink(q("ref=%20"), catalog).referralCode).toBeNull();
    expect(parseDeepLink(q("ref=" + "x".repeat(60)), catalog).referralCode).toBeNull();
  });

  it("remembers a code for 60 days, then forgets it", () => {
    const store = memory();
    rememberReferral("NEX-ABC123", store, 0);
    expect(recalledReferral(store, 59 * day)).toBe("NEX-ABC123");
    expect(recalledReferral(store, 61 * day)).toBeNull();
  });

  it("keeps the first code: a later ref does not overwrite a live one", () => {
    const store = memory();
    rememberReferral("NEX-FIRST1", store, 0);
    rememberReferral("NEX-LATER2", store, day);
    expect(recalledReferral(store, 2 * day)).toBe("NEX-FIRST1");
  });

  it("never throws when storage is blocked or holds junk", () => {
    const blocked = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      }
    };
    expect(() => rememberReferral("NEX-ABC123", blocked, 0)).not.toThrow();
    expect(recalledReferral(blocked, 0)).toBeNull();
    expect(recalledReferral({ getItem: () => "{not json", setItem: () => undefined }, 0)).toBeNull();
  });

  it("adds ref to a register link only when there is a code", () => {
    expect(referralLink("/register?package=small", "NEX-ABC123")).toBe("/register?package=small&ref=NEX-ABC123");
    expect(referralLink("/register?package=small", null)).toBe("/register?package=small");
    expect(referralLink("/register", "NEX-ABC123")).toBe("/register?ref=NEX-ABC123");
  });

  it("sends referralCode only when the form has one", () => {
    const sel = { packageCode: "free", billingCycle: "YEARLY" as const };
    expect(buildRegistration(form({ referralCode: "  nex-abc123 " }), sel, "t").referralCode).toBe("nex-abc123");
    expect("referralCode" in buildRegistration(form(), sel, "t")).toBe(false);
  });
});

describe("startingSelection", () => {
  it("uses monthly billing even when a legacy link requests yearly", () => {
    expect(startingSelection(catalog, parseDeepLink(new URLSearchParams("package=medium&cycle=yearly"), catalog))).toEqual({
      packageCode: "medium",
      billingCycle: "MONTHLY",
      featureKeys: [],
      addons: []
    });
  });

  it("keeps the default trial and supports catalogs with a single enabled cycle", () => {
    expect(startingSelection(catalog, { packageCode: null })).toMatchObject({ packageCode: "free", billingCycle: "MONTHLY" });
    const yearlyOnly: PublicPricingCatalog = {
      ...catalog, settings: { ...catalog.settings, enabledCycles: ["YEARLY"] }
    };
    expect(startingSelection(yearlyOnly, { packageCode: null })).toMatchObject({ packageCode: "free", billingCycle: "YEARLY" });
  });
});

describe("stepProblems", () => {
  const ok = { effectiveFeatures: ["unit_ksp"] };

  it("step 1 needs identity and location details", () => {
    expect(stepProblems(1, form(), ok)).toEqual([]);
    expect(stepProblems(1, form({ tenantName: " " }), ok)).toContain("Nama koperasi wajib diisi (minimal 2 karakter).");
    expect(stepProblems(1, form({ registrationNo: "" }), ok)).toContain("Nomor badan hukum wajib diisi.");
    expect(stepProblems(1, form({ address: "Jl." }), ok)).toContain("Alamat koperasi minimal 5 karakter.");
    expect(stepProblems(1, form({ province: "", city: " " }), ok)).toEqual([
      "Pilih provinsi koperasi.", "Kota/kabupaten koperasi wajib diisi."
    ]);
  });

  it("step 3 rejects a business type the chosen package does not include", () => {
    expect(stepProblems(3, form(), ok)).toEqual([]);
    const problems = stepProblems(3, form({ unitType: "KONSUMEN" }), ok);
    expect(problems[0]).toMatch(/Konsumen/);
    expect(stepProblems(3, form({ unitType: "KONSUMEN" }), { effectiveFeatures: ["unit_konsumen"] })).toEqual([]);
  });

  it("counts Unicode characters and accepts a passphrase without character-class rules", () => {
    expect(registrationPasswordMeetsMinimum("a".repeat(13) + "🌱")).toBe(false);
    expect(registrationPasswordMeetsMinimum("teh buku payung")).toBe(true);
  });

  it("step 4 checks the account for password sign-up only", () => {
    expect(stepProblems(4, form(), ok)).toEqual([]);
    expect(stepProblems(4, form({ email: "bukan-email" }), ok)).toContain("Email pengelola tidak valid.");
    expect(stepProblems(4, form({ password: "pendek", confirmPassword: "pendek" }), ok)).toContain("Kata sandi minimal 15 karakter.");
    expect(stepProblems(4, form({ confirmPassword: "lain-lain-123" }), ok)).toContain("Konfirmasi kata sandi belum cocok.");
    expect(stepProblems(4, form({ method: "google", email: "", password: "", confirmPassword: "" }), ok)).toEqual([]);
  });
});

describe("buildRegistration", () => {
  it("sends a selection and the cooperative's details, never a price", () => {
    const payload = buildRegistration(
      form({ tenantName: "  Koperasi Sejahtera  ", unitType: "KONSUMEN" }),
      { packageCode: "medium", billingCycle: "YEARLY", featureKeys: [], addons: [{ itemKey: "MEMBERS", qty: 100 }], supportPlanCode: "SP1" },
      "token-123"
    );

    expect(payload).toEqual({
      subscription: { packageCode: "medium", billingCycle: "YEARLY", featureKeys: [], addons: [{ itemKey: "MEMBERS", qty: 100 }], supportPlanCode: "SP1" },
      tenantName: "Koperasi Sejahtera",
      registrationNo: "123/BH/2026",
      address: "Jl. Merdeka No. 1",
      province: "35",
      city: "Surabaya",
      type: "KONVENSIONAL",
      adminName: "Budi Santoso",
      firstUnit: { type: "KONSUMEN", name: "Konsumen" },
      idToken: "token-123"
    });
    expect(JSON.stringify(payload)).not.toMatch(/amount|price|total/i);
  });

  it("names the first unit after the business type", () => {
    const sel = { packageCode: "free", billingCycle: "YEARLY" as const };
    expect(buildRegistration(form({ unitType: "KSP" }), sel, "t").firstUnit).toEqual({ type: "KSP", name: "Simpan pinjam" });
    expect(buildRegistration(form({ unitType: "JASA" }), sel, "t").firstUnit).toEqual({ type: "JASA", name: "Pengelola pasar" });
  });
});

describe("formatTaxRate", () => {
  it("shows the rate as a percentage, or nothing when there is none", () => {
    expect(formatTaxRate("0.1100")).toBe("11%");
    expect(formatTaxRate("0.115")).toBe("11,5%");
    expect(formatTaxRate(null)).toBeNull();
  });
});


describe("legal registration number formatting", () => {
  it.each([
    [" 7615 / bh / II / 93 ", "7615/BH/II/93"],
    ["7615 bh ii 93", "7615/BH/II/93"],
    ["013 BH XVI.1 I 2016", "013/BH/XVI.1/I/2016"],
    ["ahu 0042968 ah 01 29 tahun 2025", "AHU-0042968.AH.01.29.TAHUN 2025"],
    ["123 / A / 2025", "123/A/2025"],
    [" ahu-0012345. ah.01.29 tahun   2025 ", "AHU-0012345.AH.01.29 TAHUN 2025"]
  ])("formats the identifier in %s", (value, expected) => {
    expect(normalizeRegistrationNo(value)).toBe(expected);
  });
});
