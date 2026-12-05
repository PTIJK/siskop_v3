import { FAQS, LAST_UPDATED } from "@/seo/content";
import type { PublicPricingCatalog } from "@siskop/types";
import { Check, Minus } from "lucide-react";
import { rupiah } from "../api";

type Catalog = PublicPricingCatalog;
type Pkg = Catalog["packages"][number];
type Feat = Catalog["features"][number];

const limitRows = [
  ["members", "Batas anggota"],
  ["users", "Batas pengguna (staf/pengurus)"],
  ["savingTypes", "Batas jenis simpanan"],
  ["loanTypes", "Batas jenis pinjaman"]
] as const;

function formatLimit(value: number | null) {
  return value === null ? "Tanpa batas" : value.toLocaleString("id-ID");
}

function perMemberRate(price: string | null, members: number | null): string | null {
  if (!price || !members || members <= 0) return null;
  const amount = Math.round(Number(price) / members);
  if (amount <= 0) return null;
  return rupiah(String(amount));
}

interface MatrixRow {
  key: string;
  name: string;
  indent: boolean;
  requiresLabel: string | null;
  includedIn: (pkg: Pkg) => boolean;
}

function buildFeatureRows(features: Feat[]): MatrixRow[] {
  const byKey = new Map(features.map((f) => [f.key, f]));
  const childrenMap = new Map<string, Feat[]>();
  const roots: Feat[] = [];

  for (const feat of features) {
    if (feat.parentKey && byKey.has(feat.parentKey)) {
      const list = childrenMap.get(feat.parentKey) ?? [];
      list.push(feat);
      childrenMap.set(feat.parentKey, list);
    } else {
      roots.push(feat);
    }
  }

  const rows: MatrixRow[] = [];
  const pushFeature = (feat: Feat, indent: boolean) => {
    const reqNames = (feat.requires ?? [])
      .map((k) => byKey.get(k)?.name ?? k)
      .filter(Boolean);
    rows.push({
      key: feat.key,
      name: feat.key === "config_users" && feat.name === "Pengguna" ? "Pengguna (staf/pengurus)" : feat.name,
      indent,
      requiresLabel: reqNames.length > 0 ? reqNames.join(", ") : null,
      includedIn: (pkg) => pkg.features.includes(feat.key)
    });

    // Show Mobile Apps right under Akses anggota (included whenever member_portal is included)
    if (feat.key === "member_portal") {
      rows.push({
        key: "__mobile_apps__",
        name: "Mobile Apps",
        indent: false,
        requiresLabel: null,
        includedIn: (pkg) => pkg.features.includes("member_portal")
      });
    }

    const children = childrenMap.get(feat.key) ?? [];
    for (const child of children) {
      pushFeature(child, true);
    }
  };

  for (const root of roots) {
    pushFeature(root, false);
  }
  return rows;
}

export function PricingTable({
  packages,
  features
}: {
  packages: Catalog["packages"];
  features: Catalog["features"];
}) {
  if (packages.length < 2) return null;

  const featureRows = buildFeatureRows(features);
  const diffRows = featureRows
    .filter((row) => {
      const count = packages.filter((pkg) => row.includedIn(pkg)).length;
      return count > 0 && count < packages.length;
    })
    .sort((a, b) => {
      const countA = packages.filter((pkg) => a.includedIn(pkg)).length;
      const countB = packages.filter((pkg) => b.includedIn(pkg)).length;
      return countB - countA;
    });
  const sharedRows = featureRows.filter((row) => packages.every((pkg) => row.includedIn(pkg)));
  const addonRows = featureRows.filter((row) => packages.every((pkg) => !row.includedIn(pkg)));
  const columns = packages.length + 1;

  return (
    <section id='bandingkan-paket' className='lp-compare' aria-labelledby='compare-title'>
      <div className='lp-compare-header'>
        <h3 id='compare-title'>Perbandingan Fitur &amp; Kapasitas Paket</h3>
        <p id='compare-scroll-hint' className='lp-compare-hint'>
          Geser tabel ke samping pada layar kecil untuk melihat semua kolom.
        </p>
      </div>

      <div
        className='lp-compare-scroll'
        role='region'
        aria-labelledby='compare-title'
        aria-describedby='compare-scroll-hint'
        tabIndex={0}
      >
        <table aria-label='Perbandingan fitur dan kapasitas paket NexCoop'>
          <thead>
            <tr>
              <th scope='col' className='compare-label'>
                Fitur &amp; Kapasitas
              </th>
              {packages.map((pkg) => (
                <th key={pkg.code} scope='col' data-featured={pkg.code === "medium"}>
                  <span className='compare-pkg-name'>{pkg.code === "free" ? "Free / Trial" : pkg.name}</span>
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            <tr className='compare-group'>
              <th scope='rowgroup' colSpan={columns}>
                Harga &amp; Kapasitas
              </th>
            </tr>
            <tr>
              <th scope='row' className='compare-label'>
                Harga per tahun
              </th>
              {packages.map((pkg) => (
                <td key={pkg.code} data-featured={pkg.code === "medium"} className='tabular font-semibold'>
                  {pkg.priceYearly === null ? "Rp 0" : rupiah(pkg.priceYearly)}
                </td>
              ))}
            </tr>
            <tr>
              <th scope='row' className='compare-label'>
                Biaya per anggota
              </th>
              {packages.map((pkg) => {
                const perYear = perMemberRate(pkg.priceYearly, pkg.limits.members);
                const perMonth = pkg.priceYearly && pkg.limits.members
                  ? perMemberRate(String(Number(pkg.priceYearly) / 12), pkg.limits.members)
                  : perMemberRate(pkg.priceMonthly, pkg.limits.members);
                return (
                  <td key={pkg.code} data-featured={pkg.code === "medium"} className='tabular'>
                    {pkg.code === "free" ? (
                      <span className='compare-rate-sub'>Gratis 3 hari</span>
                    ) : perYear || perMonth ? (
                      <>
                        {perYear ? <span className='compare-rate-main'>{perYear}/tahun</span> : null}
                        {perMonth ? (
                          <span className={perYear ? "compare-rate-sub" : "compare-rate-main"}>{perMonth}/bulan</span>
                        ) : null}
                      </>
                    ) : (
                      <span className='compare-rate-sub'>Tanpa batas anggota</span>
                    )}
                  </td>
                );
              })}
            </tr>
            {limitRows.map(([key, label]) => (
              <tr key={key}>
                <th scope='row' className='compare-label'>
                  {label}
                </th>
                {packages.map((pkg) => (
                  <td key={pkg.code} data-featured={pkg.code === "medium"} className='tabular'>
                    {formatLimit(key === "users" && pkg.code === "free" ? 1 : pkg.limits[key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>

          {diffRows.length > 0 ? (
            <tbody>
              <tr className='compare-group'>
                <th scope='rowgroup' colSpan={columns}>
                  Perbedaan Fitur Antar Paket
                </th>
              </tr>
              {diffRows.map((row) => (
                <tr key={row.key}>
                  <th scope='row' className='compare-label'>
                    <span>{row.name}</span>
                    {row.requiresLabel ? (
                      <small className='compare-requires'>Prasyarat: {row.requiresLabel}</small>
                    ) : null}
                  </th>
                  {packages.map((pkg) => {
                    const included = row.includedIn(pkg);
                    return (
                      <td key={pkg.code} data-featured={pkg.code === "medium"}>
                        {included ? (
                          <span className='compare-check-circle' aria-hidden='true'>
                            <Check strokeWidth={2.75} />
                          </span>
                        ) : (
                          <Minus className='compare-excluded' aria-hidden='true' />
                        )}
                        <span className='sr-only'>{included ? "Termasuk" : "Tidak termasuk"}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ) : null}

          {sharedRows.length > 0 ? (
            <tbody>
              <tr className='compare-group'>
                <th scope='rowgroup' colSpan={columns}>
                  Termasuk di Semua Paket
                </th>
              </tr>
              {sharedRows.map((row) => (
                <tr key={row.key}>
                  <th scope='row' className={`compare-label${row.indent ? " compare-indent" : ""}`}>
                    <span>{row.name}</span>
                    {row.requiresLabel ? (
                      <small className='compare-requires'>Prasyarat: {row.requiresLabel}</small>
                    ) : null}
                  </th>
                  <td colSpan={packages.length} className='compare-shared-cell'>
                    <span className='compare-shared-pill'>
                      <span className='compare-check-circle' aria-hidden='true'>
                        <Check strokeWidth={2.75} />
                      </span>
                      <span>Termasuk di semua paket</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          ) : null}

          {addonRows.length > 0 ? (
            <tbody>
              <tr className='compare-group'>
                <th scope='rowgroup' colSpan={columns}>
                  Tersedia sebagai Add-on
                </th>
              </tr>
              {addonRows.map((row) => (
                <tr key={row.key}>
                  <th scope='row' className={`compare-label${row.indent ? " compare-indent" : ""}`}>
                    <span>{row.name}</span>
                    {row.requiresLabel ? (
                      <small className='compare-requires'>Prasyarat: {row.requiresLabel}</small>
                    ) : null}
                  </th>
                  <td colSpan={packages.length} className='compare-addon-cell'>
                    Tersedia sebagai add-on
                  </td>
                </tr>
              ))}
            </tbody>
          ) : null}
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

const updated = new Date(`${LAST_UPDATED}T00:00:00Z`).toLocaleDateString("id-ID", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC"
});

export function LastUpdated() {
  return (
    <p className='lp-updated content-width'>
      Terakhir diperbarui: <time dateTime={LAST_UPDATED}>{updated}</time>
    </p>
  );
}
