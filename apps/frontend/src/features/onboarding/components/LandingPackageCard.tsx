import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check } from "lucide-react";
import type { BillingCycle, PublicPricingCatalog } from "@siskop/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { track } from "@/lib/analytics";
import { rupiah } from "../api";
import { priceOf, referralLink } from "../registration";

const descriptions: Record<string, string> = {
  free: "Coba langsung alur kerja koperasi Anda sebelum berlangganan.",
  small: "Untuk operasional simpan pinjam yang tertata rapi.",
  medium: "Untuk koperasi aktif dengan kebutuhan layanan lebih luas.",
  enterprise: "Untuk koperasi skala besar dengan whitelabel dan audit penuh."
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

const GROUP_ORDER = [
  { key: "__core__", title: "Fitur utama" },
  { key: "unit_business", title: "Unit Usaha" },
  { key: "reports", title: "Laporan" },
  { key: "config", title: "Konfigurasi" }
] as const;

function countLimit(value: number | null, noun: string) {
  if (value === null) return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} tanpa batas`;
  return `${value.toLocaleString("id-ID")} ${noun}`;
}

export function LandingPackageCard({
  pkg,
  catalog,
  cycle,
  referralCode = null,
  choice
}: {
  pkg: PublicPricingCatalog["packages"][number];
  catalog: PublicPricingCatalog;
  cycle: BillingCycle;
  referralCode?: string | null;
  choice?: { selected: boolean; disabled?: boolean; unavailable?: string; onSelect: () => void };
}) {
  const [detailOpen, setDetailOpen] = useState(false);

  const cycles = catalog.settings.enabledCycles;
  const selected = cycles.includes(cycle) ? cycle : (cycles[0] ?? "MONTHLY");
  const trial = pkg.code === "free";
  const featured = pkg.code === "medium";
  const name = trial ? "Trial" : pkg.name;

  const saving =
    pkg.priceMonthly !== null && pkg.priceYearly !== null
      ? Number(pkg.priceMonthly) * 12 - Number(pkg.priceYearly)
      : 0;

  const perMemberYearly =
    pkg.priceYearly && pkg.limits.members
      ? rupiah(String(Math.round(Number(pkg.priceYearly) / pkg.limits.members)))
      : null;
  const perMemberMonthly =
    pkg.priceMonthly && pkg.limits.members
      ? rupiah(String(Math.round(Number(pkg.priceMonthly) / pkg.limits.members)))
      : null;

  const includedFeatures = new Map(
    catalog.features.filter(({ key }) => pkg.features.includes(key)).map(({ key, name: featName }) => [key, featName])
  );
  const highlights = featurePriority
    .filter((key) => includedFeatures.has(key))
    .slice(0, 3)
    .map((key) => {
      if (key === "unit_ksp") return "Simpanan dan pinjaman";
      if (key === "member_portal" && includedFeatures.has("collector_access")) {
        return "Akses portal anggota dan kolektor";
      }
      return includedFeatures.get(key);
    })
    .filter((label): label is string => Boolean(label));

  const memberLimit = countLimit(pkg.limits.members, "anggota");
  const userLimit = countLimit(trial ? 1 : pkg.limits.users, "pengguna (staf/pengurus)");
  const savingLimit = countLimit(pkg.limits.savingTypes, "jenis simpanan");
  const loanLimit = countLimit(pkg.limits.loanTypes, "jenis pinjaman");
  const cardFeatures = [memberLimit, userLimit, ...highlights];
  if (choice) {
    if (pkg.isCustom) cardFeatures.push("Pilih fitur tambahan");
    cardFeatures.push(savingLimit, loanLimit);
  }

  const { featureGroups, totalFeatureCount } = useMemo(() => {
    const includedSet = new Set(pkg.features);
    const parentKeys = new Set(
      catalog.features.map((f) => f.parentKey).filter((k): k is string => Boolean(k))
    );
    const bucket = new Map<string, string[]>();
    for (const g of GROUP_ORDER) bucket.set(g.key, []);

    let total = 0;
    for (const feat of catalog.features) {
      if (!includedSet.has(feat.key)) continue;
      if (feat.parentKey === null && parentKeys.has(feat.key)) continue;

      let groupKey = "__core__";
      if (feat.parentKey === "unit_business") groupKey = "unit_business";
      else if (feat.parentKey === "reports" || feat.key === "reports_consolidated") groupKey = "reports";
      else if (
        feat.parentKey === "config" ||
        feat.parentKey === "config_coa" ||
        feat.parentKey === "config_account_mapping"
      ) {
        groupKey = "config";
      }

      bucket.get(groupKey)?.push(feat.name);
      total += 1;
    }

    const groups = GROUP_ORDER.map((g) => ({
      title: g.title,
      items: bucket.get(g.key) ?? []
    })).filter((g) => g.items.length > 0);

    return { featureGroups: groups, totalFeatureCount: total };
  }, [catalog.features, pkg.features]);

  const activePrice = priceOf(pkg, selected) ?? "0";
  const price = trial ? "Gratis" : pkg.isCustom ? "Sesuai pilihan" : rupiah(activePrice);
  const priceUnit = trial ? "/ 3 hari" : pkg.isCustom ? "" : selected === "MONTHLY" ? "/ bulan" : "/ tahun";
  const registerHref = referralLink(
    `/register?package=${encodeURIComponent(pkg.code)}`,
    referralCode
  );

  const modalLimits = [memberLimit, userLimit, savingLimit, loanLimit];

  function packageAction(className: string, location: "pricing" | "pricing_modal") {
    const fromDialog = location === "pricing_modal";
    if (choice) {
      return (
        <Button type='button' className={className} size={fromDialog ? "default" : "lg"}
          aria-pressed={choice.selected} disabled={choice.disabled || Boolean(choice.unavailable)}
          onClick={() => { choice.onSelect(); if (fromDialog) setDetailOpen(false); }}>
          {choice.selected ? "Paket terpilih" : "Pilih Paket"}
        </Button>
      );
    }
    return (
      <Button asChild className={className} size={fromDialog ? "default" : "lg"}>
        <Link to={registerHref} onClick={() => {
          if (fromDialog) setDetailOpen(false);
          track("cta_signup_click", { location, label: "pilih_paket", package: pkg.code, cycle: selected });
        }}>
          Pilih Paket
        </Link>
      </Button>
    );
  }

  return (
    <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
      <article
        className='pricing-card-shell'
        data-featured={choice?.selected ?? featured}
        aria-labelledby={`pricing-${pkg.code}`}
      >
        <div className='pricing-card'>
          <div className='pricing-card-top'>
            {!choice && (
              <div className='pricing-card-head-row'>
                <span className='pricing-card-kicker'>Paket</span>
                {featured && <span className='pricing-featured-badge'>Paling diminati</span>}
              </div>
            )}
            <h3 id={`pricing-${pkg.code}`}>NexCoop {name}</h3>
            {!choice && (
              <p className='pricing-card-desc'>
                {descriptions[pkg.code] ?? "Ruang kerja untuk operasional koperasi Anda."}
              </p>
            )}
          </div>

          <div className='pricing-price-block'>
            <div className='pricing-price-row'>
              <strong key={selected}>{price}</strong>
              {priceUnit && <span>{priceUnit}</span>}
            </div>
            {selected === "YEARLY" && perMemberYearly ? (
              <p className='pricing-per-member tabular'>
                {perMemberMonthly && !choice
                  ? `${perMemberYearly}/anggota/tahun (${perMemberMonthly}/anggota/bulan)`
                  : `${perMemberYearly}/anggota/tahun`}
              </p>
            ) : selected === "MONTHLY" && perMemberMonthly ? (
              <p className='pricing-per-member tabular'>{perMemberMonthly}/anggota/bulan</p>
            ) : null}
            {!choice && !trial && !pkg.isCustom && selected === "YEARLY" && cycles.includes("MONTHLY") && saving > 0 ? (
              <p className='pricing-saving-pill'>Hemat {rupiah(String(saving))} per tahun</p>
            ) : !choice && !trial && !pkg.isCustom ? (
              <p className='pricing-price-note'>{selected === "YEARLY" ? "Dibayar sekali untuk 12 bulan." : "Tagihan fleksibel setiap bulan."}</p>
            ) : null}
          </div>

          <ul className='pricing-card-features'>
            {cardFeatures.slice(0, 5).map((feature) => (
              <li key={feature}>
                <Check aria-hidden='true' />
                <span>{feature}</span>
              </li>
            ))}
          </ul>

          <DialogTrigger asChild>
            <button type='button' className='pricing-more-btn'>
              Lihat fitur lainnya <ArrowRight className='h-3.5 w-3.5' aria-hidden='true' />
            </button>
          </DialogTrigger>

          <div className='pricing-card-actions'>
            {choice?.unavailable && <p className='form-note mb-2'>{choice.unavailable}</p>}
            {packageAction("pricing-card-cta", "pricing")}
          </div>
        </div>
      </article>
      <DialogContent className='pkg-modal-content max-w-[720px] p-0 gap-0 overflow-hidden'>
        <div className='pkg-modal-body'>
          <aside className='pkg-modal-aside'>
            <DialogTitle className='pkg-modal-title'>NexCoop {name}</DialogTitle>
            <DialogDescription className='pkg-modal-count'>
              {totalFeatureCount} fitur termasuk dalam paket ini.
            </DialogDescription>
            <div className='pkg-modal-limits'>
              {modalLimits.map((item) => (
                <div key={item} className='pkg-modal-limit-pill'>
                  {item}
                </div>
              ))}
            </div>
          </aside>

          <div className='pkg-modal-features'>
            {featureGroups.map((group) => (
              <div key={group.title} className='pkg-modal-group'>
                <div className='pkg-modal-group-title'>{group.title}</div>
                <ul className='pkg-modal-group-items'>
                  {group.items.map((item) => (
                    <li key={item}>
                      <Check className='h-3.5 w-3.5' aria-hidden='true' />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className='pkg-modal-footer'>
          <div className='pkg-modal-price'>
            <strong>{price}</strong>
            {priceUnit && <span>{priceUnit}</span>}
          </div>
          {packageAction("pkg-modal-cta", "pricing_modal")}
        </div>
      </DialogContent>
    </Dialog>
  );
}
