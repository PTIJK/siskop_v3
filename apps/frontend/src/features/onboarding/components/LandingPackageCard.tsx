import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check } from "lucide-react";
import type { BillingCycle, PublicPricingCatalog } from "@siskop/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { track } from "@/lib/analytics";
import { rupiah } from "../api";
import { priceOf, referralLink } from "../registration";

const descriptions: Record<string, string> = {
  free: "Coba langsung alur kerja koperasi Anda sebelum berlangganan.",
  small: "Untuk operasional simpan pinjam yang tertata rapi.",
  medium: "Untuk koperasi yang memperluas operasionalnya.",
  enterprise: "Untuk koperasi skala besar."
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
  referralCode
}: {
  pkg: PublicPricingCatalog["packages"][number];
  catalog: PublicPricingCatalog;
  referralCode: string | null;
}) {
  const [cycle, setCycle] = useState<BillingCycle>("YEARLY");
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

  const includedFeatures = new Map(catalog.features.filter(({ key }) => pkg.features.includes(key)).map(({ key, name }) => [key, name]));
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

  const cardFeatures = [
    countLimit(pkg.limits.members, "anggota"),
    countLimit(trial ? 1 : pkg.limits.users, "pengguna backoffice"),
    ...highlights
  ];

  // Dynamically group all backend-published features included in this package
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
      // Skip pure container headings that have children (unit_business, reports, config)
      if (feat.parentKey === null && parentKeys.has(feat.key)) continue;

      let groupKey = "__core__";
      if (feat.parentKey === "unit_business") groupKey = "unit_business";
      else if (feat.parentKey === "reports" || feat.key === "reports_consolidated") groupKey = "reports";
      else if (feat.parentKey === "config" || feat.parentKey === "config_coa" || feat.parentKey === "config_account_mapping") {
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
  const registerHref = referralLink(
    `/register?package=${encodeURIComponent(pkg.code)}&cycle=${selected.toLowerCase()}`,
    referralCode
  );

  const modalLimits = [
    countLimit(pkg.limits.members, "anggota"),
    countLimit(trial ? 1 : pkg.limits.users, "pengguna backoffice"),
    countLimit(pkg.limits.savingTypes, "jenis simpanan"),
    countLimit(pkg.limits.loanTypes, "jenis pinjaman")
  ];

  return (
    <article
      className='pricing-card-shell'
      data-featured={featured}
      aria-labelledby={`pricing-${pkg.code}`}
    >
      <div className='pricing-card'>
        <div className='pricing-card-top'>
          <div className='pricing-card-head-row'>
            <span className='pricing-card-kicker'>Paket</span>
            {featured && <span className='pricing-featured-badge'>Paling diminati</span>}
          </div>
          <h3 id={`pricing-${pkg.code}`}>NexCoop {name}</h3>
          <p className='pricing-card-desc'>
            {descriptions[pkg.code] ?? "Ruang kerja untuk operasional koperasi Anda."}
          </p>
        </div>

        <div className='pricing-price-block'>
          {trial ? (
            <>
              <div className='pricing-cycle-spacer'>
                <span className='pricing-trial-pill'>Gratis 3 Hari</span>
              </div>
              <span className='pricing-price-label'>Biaya Uji Coba</span>
              <div className='pricing-price-row'>
                <strong>Gratis</strong>
                <span>/ 3 hari</span>
              </div>
              <p className='pricing-price-note'>Aktif setelah disetujui admin.</p>
            </>
          ) : (
            <>
              {cycles.length > 1 && (
                <div
                  className='pricing-cycle-toggle'
                  role='radiogroup'
                  aria-label={`Periode tagihan NexCoop ${name}`}
                >
                  {cycles.map((option) => (
                    <button
                      key={option}
                      type='button'
                      role='radio'
                      aria-checked={selected === option}
                      onClick={() => setCycle(option)}
                      className={selected === option ? "pricing-cycle-btn is-active" : "pricing-cycle-btn"}
                    >
                      {option === "MONTHLY" ? "Bulanan" : "Tahunan"}
                    </button>
                  ))}
                </div>
              )}

              <span className='pricing-price-label'>
                Harga Langganan ({selected === "MONTHLY" ? "Bulanan" : "Tahunan"})
              </span>
              <div className='pricing-price-row'>
                <strong key={selected}>{rupiah(activePrice)}</strong>
                <span>/{selected === "MONTHLY" ? "bulan" : "tahun"}</span>
              </div>
              {selected === "YEARLY" && cycles.includes("MONTHLY") && saving > 0 ? (
                <p className='pricing-saving-pill'>Hemat {rupiah(String(saving))} per tahun</p>
              ) : (
                <p className='pricing-price-note'>{selected === "YEARLY" ? "Ditagih setiap tahun." : "Ditagih setiap bulan."}</p>
              )}
            </>
          )}
        </div>

        <ul className='pricing-card-features'>
          {cardFeatures.map((feature) => (
            <li key={feature}>
              <Check aria-hidden='true' />
              <span>{feature}</span>
            </li>
          ))}
        </ul>

        <button
          type='button'
          className='pricing-more-btn'
          onClick={() => setDetailOpen(true)}
        >
          Lihat fitur lainnya <ArrowRight className='h-3.5 w-3.5' aria-hidden='true' />
        </button>

        <div className='pricing-card-actions'>
          <Button asChild className='pricing-card-cta' size='lg'>
            <Link
              to={registerHref}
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

      {/* Compact Feature Details Modal */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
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
              <strong>{trial ? "Gratis" : rupiah(activePrice)}</strong>
              <span>{trial ? "/ 3 hari" : selected === "MONTHLY" ? "/ bulan" : "/ tahun"}</span>
            </div>
            <Button asChild className='pkg-modal-cta'>
              <Link
                to={registerHref}
                onClick={() => {
                  setDetailOpen(false);
                  track("cta_signup_click", {
                    location: "pricing_modal",
                    label: "pilih_paket",
                    package: pkg.code,
                    cycle: selected
                  });
                }}
              >
                {trial ? "Mulai Trial Gratis" : "Pilih Paket"}
              </Link>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </article>
  );
}
