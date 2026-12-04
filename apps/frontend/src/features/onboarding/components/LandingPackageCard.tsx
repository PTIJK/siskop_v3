import { useState } from "react";
import { Link } from "react-router-dom";
import { Building2, Check, Layers, Sparkles, Star } from "lucide-react";
import type { BillingCycle, PublicPricingCatalog } from "@siskop/types";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics";
import { rupiah } from "../api";
import { priceOf, referralLink } from "../registration";

const descriptions: Record<string, string> = {
  free: "Coba alur kerja koperasi Anda.",
  small: "Untuk operasional simpan pinjam.",
  medium: "Untuk koperasi dengan beberapa unit.",
  enterprise: "Untuk kebutuhan pengelolaan lebih luas."
};

const packageIcons: Record<string, typeof Layers> = {
  free: Sparkles,
  small: Layers,
  medium: Star,
  enterprise: Building2
};

const featurePriority = [
  "audit_trail",
  "whitelabel",
  "reports_consolidated",
  "member_portal",
  "reports_regulatory",
  "period_closing",
  "unit_ksp",
  "reports_financial"
];

export function LandingPackageCard({
  pkg,
  catalog,
  referralCode
}: {
  pkg: PublicPricingCatalog["packages"][number];
  catalog: PublicPricingCatalog;
  referralCode: string | null;
}) {
  const [cycle, setCycle] = useState<BillingCycle>("YEARLY");
  const cycles = catalog.settings.enabledCycles;
  const selected = cycles.includes(cycle) ? cycle : (cycles[0] ?? "MONTHLY");
  const trial = pkg.code === "free";
  const featured = pkg.code === "medium";
  const name = trial ? "Trial" : pkg.name;
  const Icon = packageIcons[pkg.code] ?? Layers;

  const saving =
    pkg.priceMonthly !== null && pkg.priceYearly !== null
      ? Number(pkg.priceMonthly) * 12 - Number(pkg.priceYearly)
      : 0;

  const count = (value: number | null, noun: string) =>
    value === null ? `${noun} tanpa batas` : `${value.toLocaleString("id-ID")} ${noun}`;

  const highlights = featurePriority
    .filter((key) => pkg.features.includes(key))
    .slice(0, 3)
    .map((key) => {
      if (key === "unit_ksp") return "Simpanan dan pinjaman";
      if (key === "member_portal" && pkg.features.includes("collector_access")) return "Akses anggota dan kolektor";
      return catalog.features.find((feature) => feature.key === key)?.name;
    })
    .filter((label): label is string => Boolean(label));

  const features = [count(pkg.limits.members, "anggota"), count(trial ? 1 : pkg.limits.users, "pengguna"), ...highlights];
  const activePrice = priceOf(pkg, selected) ?? "0";

  return (
    <article
      className="pricing-card-shell"
      data-featured={featured}
      aria-labelledby={`pricing-${pkg.code}`}
    >
      {featured && <div className="pricing-featured-ribbon">PILIHAN TERBAIK</div>}

      <div className="pricing-card">
        <div className="pricing-card-top">
          <span className="pricing-card-icon" aria-hidden="true">
            <Icon className="h-5 w-5" strokeWidth={2} />
          </span>

          <div className="pricing-card-heading">
            <span className="pricing-card-kicker">Paket</span>
            <h3 id={`pricing-${pkg.code}`}>NexCoop {name}</h3>
            <p>{descriptions[pkg.code] ?? "Ruang untuk operasional koperasi Anda."}</p>
          </div>
        </div>

        <div className="pricing-price-block">
          {trial ? (
            <>
              <span className="pricing-price-label">Biaya Uji Coba</span>
              <div className="pricing-price-row">
                <strong>Gratis</strong>
                <span>/ 3 hari</span>
              </div>
              <p className="pricing-price-note">Aktif setelah persetujuan admin.</p>
            </>
          ) : (
            <>
              {cycles.length > 1 && (
                <div className="pricing-cycle-toggle" role="radiogroup" aria-label={`Periode tagihan ${name}`}>
                  {cycles.map((option) => (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={selected === option}
                      onClick={() => setCycle(option)}
                      className={selected === option ? "pricing-cycle-btn is-active" : "pricing-cycle-btn"}
                    >
                      {option === "MONTHLY" ? "Bulanan" : "Tahunan"}
                    </button>
                  ))}
                </div>
              )}

              <span className="pricing-price-label">
                Harga Langganan ({selected === "MONTHLY" ? "Bulanan" : "Tahunan"})
              </span>
              <div className="pricing-price-row">
                <strong>{rupiah(activePrice)}</strong>
                <span>/{selected === "MONTHLY" ? "bulan" : "tahun"}</span>
              </div>
              {selected === "YEARLY" && cycles.includes("MONTHLY") && saving > 0 ? (
                <p className="pricing-saving-pill">Hemat {rupiah(String(saving))} per tahun</p>
              ) : (
                <p className="pricing-price-note">Tagihan otomatis sesuai periode pilihan.</p>
              )}
            </>
          )}
        </div>

        <ul className="pricing-card-features">
          {features.map((feature) => (
            <li key={feature}>
              <Check aria-hidden="true" />
              <span>{feature}</span>
            </li>
          ))}
        </ul>

        <div className="pricing-card-actions">
          <Button asChild className="pricing-card-cta" size="lg">
            <Link
              to={referralLink(`/register?package=${encodeURIComponent(pkg.code)}&cycle=${selected.toLowerCase()}`, referralCode)}
              onClick={() =>
                track("cta_signup_click", {
                  location: "pricing",
                  label: "pilih_paket",
                  package: pkg.code,
                  cycle: selected
                })
              }
            >
              {trial ? "Mulai Trial Gratis" : "Pilih Paket"}
            </Link>
          </Button>
        </div>
      </div>
    </article>
  );
}
