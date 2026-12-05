import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PublicPricingCatalog } from "@siskop/types";

vi.mock("../api", () => ({
  rupiah: (amount: string) => `Rp ${Math.round(Number(amount)).toLocaleString("id-ID")}`
}));

import { PricingTable } from "./LandingSeo";

const FEATURES: PublicPricingCatalog["features"] = [
  { key: "dashboard", name: "Dashboard", parentKey: null, requires: [], customPrice: "0", priceGroup: null, sortOrder: 1 },
  { key: "config_users", name: "Pengguna", parentKey: null, requires: [], customPrice: "0", priceGroup: null, sortOrder: 2 },
  { key: "member_portal", name: "Akses anggota", parentKey: null, requires: [], customPrice: "200000", priceGroup: null, sortOrder: 3 },
  { key: "whitelabel", name: "Whitelabel", parentKey: null, requires: [], customPrice: "1000000", priceGroup: null, sortOrder: 4 }
];

const PACKAGES: PublicPricingCatalog["packages"] = [
  {
    code: "free",
    name: "Free",
    isCustom: false,
    sortOrder: 1,
    priceMonthly: null,
    priceYearly: null,
    limits: { members: 50, users: 1, savingTypes: 2, loanTypes: 2 },
    features: ["dashboard"]
  },
  {
    code: "small",
    name: "Starter",
    isCustom: false,
    sortOrder: 2,
    priceMonthly: null,
    priceYearly: "10000000",
    limits: { members: 500, users: 10, savingTypes: 10, loanTypes: 10 },
    features: ["dashboard", "config_users"]
  },
  {
    code: "medium",
    name: "Pro",
    isCustom: false,
    sortOrder: 3,
    priceMonthly: "2000000",
    priceYearly: "20000000",
    limits: { members: 2000, users: 20, savingTypes: null, loanTypes: null },
    features: ["dashboard", "config_users", "member_portal"]
  },
  {
    code: "enterprise",
    name: "Enterprise",
    isCustom: false,
    sortOrder: 4,
    priceMonthly: "2350000",
    priceYearly: "23500000",
    limits: { members: null, users: null, savingTypes: null, loanTypes: null },
    features: ["dashboard", "config_users", "member_portal"]
  }
];

describe("PricingTable", () => {
  it("handles unlimited-member paid packages and single-cycle pricing without mislabelling as free trial", () => {
    const html = renderToStaticMarkup(<PricingTable packages={PACKAGES} features={FEATURES} />);

    // Only the Free / Trial column should say Gratis 3 hari
    expect(html.match(/Gratis 3 hari/g)).toHaveLength(1);
    // Paid package with unlimited members (Enterprise) shows Tanpa batas anggota
    expect(html).toContain("Tanpa batas anggota");
    // Yearly-only package (Starter) renders both yearly and effective monthly (/12) per-member rates
    expect(html).toContain("Rp 20.000/tahun");
    expect(html).toContain("Rp 1.667/bulan");
    // Dual-cycle package (Pro) renders yearly and effective monthly (/12) per-member rates
    expect(html).toContain("Rp 10.000/tahun");
    expect(html).toContain("Rp 833/bulan");
  });

  it("groups differentiating, shared, and add-on rows inside the table and clarifies Pengguna", () => {
    const html = renderToStaticMarkup(<PricingTable packages={PACKAGES} features={FEATURES} />);

    expect(html).toContain("Perbedaan Fitur Antar Paket");
    expect(html).toContain("Termasuk di Semua Paket");
    expect(html).toContain("Tersedia sebagai Add-on");
    expect(html).toContain("Pengguna (staf/pengurus)");
    expect(html).toContain("Mobile Apps");
  });
});
