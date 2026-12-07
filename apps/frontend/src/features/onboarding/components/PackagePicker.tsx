import { useEffect, useMemo, useRef } from "react";
import type { PricingQuote, PricingSelection, PublicPricingCatalog } from "@siskop/types";
import { Checkbox } from "@/components/ui/checkbox";
import { buildFeatureRows, toggleCustomFeature } from "@/lib/featureTree";
import { rupiah } from "../api";
import { formatTaxRate, requiredCustomFeatures, unitAllowed, UNIT_CHOICES, type UnitChoiceType } from "../registration";
import { LandingPackageCard } from "./LandingPackageCard";
import "../landing.css";

type Package = PublicPricingCatalog["packages"][number];

/** The quote the server computed for this selection. The browser never adds prices up itself. */
export function QuoteSummary({ quote, taxRate, loading, compact = false }: {
  quote: PricingQuote | undefined; taxRate: string | null; loading?: boolean; compact?: boolean;
}) {
  if (!quote) return <p className='form-note'>{loading ? "Menghitung harga…" : "Pilih paket untuk melihat harga."}</p>;
  const tax = formatTaxRate(quote.taxRate ?? taxRate);
  const free = Number(quote.total) === 0;
  const packageOnly = compact && quote.lines.length === 1 && quote.lines[0]?.kind === "PACKAGE";
  return (
    <dl className='quote-summary' aria-live='polite'>
      {(!packageOnly || (!free && quote.taxRate === null)) && quote.lines.map((line) => (
        <div key={`${line.kind}-${line.key}`}>
          <dt>{line.label}</dt>
          <dd>{Number(line.amount) === 0 && line.kind === "PACKAGE" ? "Gratis" : rupiah(line.amount)}</dd>
        </div>
      ))}
      {!free && Number(quote.supportYearly) > 0 ? <p className='form-note'>Biaya dukungan ditagih sekali per tahun.</p> : null}
      {!free && quote.taxRate !== null ? (
        <>
          <div>
            <dt>{packageOnly ? "Harga paket" : "Subtotal"}</dt>
            <dd>{rupiah(quote.subtotal)}</dd>
          </div>
          <div>
            <dt>PPN {tax}</dt>
            <dd>{rupiah(quote.taxAmount)}</dd>
          </div>
        </>
      ) : null}
      <div className='quote-total'>
        <dt>{free ? "Total" : "Total tagihan pertama"}</dt>
        <dd>{free ? "Gratis" : rupiah(quote.total)}</dd>
      </div>
      {!free && quote.taxRate === null ? <p className='form-note'>Harga belum termasuk PPN.</p> : null}
    </dl>
  );
}

export function PackagePicker({
  catalog,
  selection,
  onChange,
  unitType,
  disabled
}: {
  catalog: PublicPricingCatalog;
  selection: PricingSelection;
  onChange: (next: PricingSelection) => void;
  unitType: UnitChoiceType;
  disabled?: boolean;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rowRef.current;
    const selected = row?.querySelector<HTMLElement>("[data-featured='true']");
    if (!row || !selected) return;
    const rowBounds = row.getBoundingClientRect();
    const cardBounds = selected.getBoundingClientRect();
    if (cardBounds.left < rowBounds.left) row.scrollLeft += cardBounds.left - rowBounds.left - 4;
    else if (cardBounds.right > rowBounds.right) row.scrollLeft += cardBounds.right - rowBounds.right + 4;
  }, [selection.packageCode, catalog.packages]);

  const chosen = catalog.packages.find((p) => p.code === selection.packageCode);
  const packages = catalog.packages.filter((pkg) => !pkg.isCustom || catalog.settings.customEnabled);
  const locked = useMemo(() => requiredCustomFeatures(unitType), [unitType]);
  const priced = useMemo(() => buildFeatureRows(catalog.features.filter((f) => Number(f.customPrice) > 0)), [catalog.features]);
  const unitLabel = UNIT_CHOICES.find((u) => u.type === unitType)?.label ?? "";

  const pick = (pkg: Package) => {
    if (disabled || selection.packageCode === pkg.code) return;
    onChange({
      ...selection,
      packageCode: pkg.code,
      featureKeys: pkg.isCustom ? [...locked] : [],
      addons: []
    });
  };

  const card = (pkg: Package) => (
    <LandingPackageCard key={pkg.code} pkg={pkg} catalog={catalog} cycle={selection.billingCycle}
      choice={{
        selected: selection.packageCode === pkg.code,
        disabled,
        unavailable: !pkg.isCustom && !unitAllowed(unitType, pkg.features) ? `Tidak mencakup unit ${unitLabel}` : undefined,
        onSelect: () => pick(pkg)
      }}
    />
  );

  return (
    <div className='package-picker'>
      <div ref={rowRef} className='package-choices' role='group' aria-label='Pilih paket'>
        {packages.map(card)}
      </div>

      {chosen?.isCustom ? (
        <fieldset className='custom-builder'>
          <legend>Fitur paket Custom</legend>
          <p className='form-note'>Fitur dasar sudah termasuk. Centang fitur tambahan; yang dibutuhkan fitur lain ikut terpilih.</p>
          <div className='custom-features'>
            {priced.map(({ feature, depth }) => {
              const isLocked = locked.includes(feature.key);
              return (
                <label key={feature.key} style={{ paddingLeft: `${depth * 18}px` }}>
                  <Checkbox
                    checked={(selection.featureKeys ?? []).includes(feature.key)}
                    disabled={isLocked}
                    onCheckedChange={(c) => onChange({ ...selection, featureKeys: toggleCustomFeature(selection.featureKeys ?? [], feature.key, c === true, catalog.features) })}
                  />
                  <span>{feature.name}</span>
                  <span className='custom-feature-price'>{rupiah(feature.customPrice)}/bln</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
