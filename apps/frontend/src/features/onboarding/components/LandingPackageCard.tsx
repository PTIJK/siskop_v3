import { useState } from "react";
import { Link } from "react-router-dom";
import { Check } from "lucide-react";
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
const featurePriority = ["audit_trail", "whitelabel", "reports_consolidated", "member_portal", "reports_regulatory", "period_closing", "unit_ksp", "reports_financial"];

export function LandingPackageCard({ pkg, catalog, referralCode }: {
  pkg: PublicPricingCatalog["packages"][number];
  catalog: PublicPricingCatalog;
  referralCode: string | null;
}) {
  const [cycle, setCycle] = useState<BillingCycle>("YEARLY");
  const cycles = catalog.settings.enabledCycles;
  const selected = cycles.includes(cycle) ? cycle : (cycles[0] ?? "MONTHLY");
  const trial = pkg.code === "free";
  const name = trial ? "Trial" : pkg.name;
  const saving = pkg.priceMonthly !== null && pkg.priceYearly !== null
    ? Number(pkg.priceMonthly) * 12 - Number(pkg.priceYearly) : 0;
  const count = (value: number | null, noun: string) => value === null ? `${noun} tanpa batas` : `${value.toLocaleString("id-ID")} ${noun}`;
  const highlights = featurePriority.filter((key) => pkg.features.includes(key)).slice(0, 2).map((key) => {
    if (key === "unit_ksp") return "Simpanan dan pinjaman";
    if (key === "member_portal" && pkg.features.includes("collector_access")) return "Akses anggota dan kolektor";
    return catalog.features.find((feature) => feature.key === key)?.name;
  }).filter((label): label is string => Boolean(label));
  const features = [
    count(pkg.limits.members, "anggota"),
    count(trial ? 1 : pkg.limits.users, "pengguna"),
    ...highlights
  ];

  return (
    <article className='pricing-card' data-featured={pkg.code === "medium"} aria-labelledby={`pricing-${pkg.code}`}>
      <header className='pricing-card-heading'>
        <h3 id={`pricing-${pkg.code}`}>{name}</h3>
        <p>{descriptions[pkg.code] ?? "Ruang untuk operasional koperasi Anda."}</p>
      </header>
      {trial ? (
        <div className='pricing-trial'>
          <strong>Gratis</strong>
          <span>Trial 3 hari</span>
          <p>Dimulai setelah persetujuan admin.</p>
        </div>
      ) : (
        <fieldset className='pricing-periods'>
          <legend className='sr-only'>Periode tagihan {name}</legend>
          {cycles.map((option) => (
            <label className='pricing-period' key={option}>
              <input type='radio' name={`billing-${pkg.code}`} value={option} checked={selected === option}
                onChange={() => setCycle(option)} />
              <span>
                <span className='pricing-period-name'>{option === "MONTHLY" ? "Bulanan" : "Tahunan"}</span>
                <span className='pricing-period-price'>
                  <strong>{rupiah(priceOf(pkg, option) ?? "0")}</strong>
                  <span>/{option === "MONTHLY" ? "bulan" : "tahun"}</span>
                </span>
                {option === "YEARLY" && cycles.includes("MONTHLY") && saving > 0
                  ? <span className='pricing-saving'>Hemat {rupiah(String(saving))} per tahun</span> : null}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <Button asChild className='pricing-card-cta' size='lg'>
        <Link to={referralLink(`/register?package=${encodeURIComponent(pkg.code)}&cycle=${selected.toLowerCase()}`, referralCode)}
          onClick={() => track("cta_signup_click", { location: "pricing", label: "pilih_paket", package: pkg.code, cycle: selected })}>
          {trial ? "Mulai trial gratis" : `Pilih ${name}`}
        </Link>
      </Button>
      <ul className='pricing-card-features'>
        {features.map((feature) => <li key={feature}><Check aria-hidden='true' />{feature}</li>)}
      </ul>
    </article>
  );
}
