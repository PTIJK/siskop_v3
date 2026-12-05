import { FAQS, LAST_UPDATED } from "@/seo/content";
import type { PublicPricingCatalog } from "@siskop/types";
import { Check, Minus } from "lucide-react";

const limitRows = [
  ["members", "Jumlah anggota"],
  ["users", "Pengguna"],
  ["savingTypes", "Jenis simpanan"],
  ["loanTypes", "Jenis pinjaman"]
] as const;

const featureGroups = [
  { title: "Operasional dan pembukuan", keys: ["members", "unit_ksp", "accounting_book", "period_closing", "reports_financial", "reports_regulatory", "reports_consolidated"] },
  { title: "Unit usaha dan akses", keys: ["unit_konsumen", "unit_pasar", "member_portal", "collector_access", "audit_trail"] }
];

type Catalog = PublicPricingCatalog;
function formatLimit(value: number | null) {
  return value === null ? "Tanpa batas" : value.toLocaleString("id-ID");
}

export function PricingTable({ packages, features }: { packages: Catalog["packages"]; features: Catalog["features"] }) {
  if (packages.length < 2) return null;
  const featureNames = new Map(features.map(({ key, name }) => [key, name]));
  const columns = packages.length + 1;

  return (
    <section id='bandingkan-paket' className='lp-compare' aria-labelledby='compare-title'>
      <div className='lp-compare-heading'>
        <h3 id='compare-title'>Bandingkan paket</h3>
        <p>Lihat kapasitas dan fitur yang termasuk dalam setiap paket.</p>
      </div>
      <p id='compare-scroll-hint' className='lp-compare-hint'>Geser tabel untuk melihat semua paket.</p>
      <div className='lp-compare-scroll' role='region' aria-labelledby='compare-title' aria-describedby='compare-scroll-hint' tabIndex={0}>
        <table aria-label='Kapasitas dan fitur setiap paket NexCoop'>
          <thead>
            <tr>
              <th scope='col' className='compare-label'>Fitur dan kapasitas</th>
              {packages.map((pkg) => (
                <th key={pkg.code} scope='col' data-featured={pkg.code === "medium"}>{pkg.code === "free" ? "Trial" : pkg.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className='compare-group'><th scope='rowgroup' colSpan={columns}>Kapasitas paket</th></tr>
            {limitRows.map(([key, label]) => (
              <tr key={key}>
                <th scope='row' className='compare-label'>{label}</th>
                {packages.map((pkg) => (
                  <td key={pkg.code}>{formatLimit(key === "users" && pkg.code === "free" ? 1 : pkg.limits[key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
          {featureGroups.map(({ title, keys }) => {
            const rows = keys.filter((key) => featureNames.has(key) && packages.some((pkg) => pkg.features.includes(key)));
            if (!rows.length) return null;
            return (
              <tbody key={title}>
                <tr className='compare-group'><th scope='rowgroup' colSpan={columns}>{title}</th></tr>
                {rows.map((key) => (
                  <tr key={key}>
                    <th scope='row' className='compare-label'>{featureNames.get(key)}</th>
                    {packages.map((pkg) => {
                      const included = pkg.features.includes(key);
                      return (
                        <td key={pkg.code}>
                          {included ? <Check className='compare-included' aria-hidden='true' /> : <Minus aria-hidden='true' />}
                          <span className='sr-only'>{included ? "Termasuk" : "Tidak termasuk"}</span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
    </section>
  );
}

/** Visible FAQ: the FAQPage JSON-LD is built from the same FAQS list. */
export function Faq() {
  return (
    <section id='faq' className='lp-faq content-width reveal' aria-labelledby='faq-title'>
      <h2 id='faq-title'>Pertanyaan yang sering diajukan</h2>
      <div>
        {FAQS.map(({ question, answer }) => (
          <div key={question} className='lp-faq-item'>
            <h3>{question}</h3>
            <p>{answer}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

const updated = new Date(`${LAST_UPDATED}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function LastUpdated() {
  return (
    <p className='lp-updated content-width'>
      Terakhir diperbarui: <time dateTime={LAST_UPDATED}>{updated}</time>
    </p>
  );
}
