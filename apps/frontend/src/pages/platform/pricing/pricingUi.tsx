import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PricingCatalog, PricingDraft, PricingLimits } from "@siskop/types";
import { apiFetch, ApiRequestError } from "@/api/client";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { CurrencyInput } from "@/components/ui/currency-input";
import type { ControlSize } from "@/components/ui/control-styles";
import { Label } from "@/components/ui/label";
import { normaliseIdr } from "./pricingAdmin";

export const DRAFT_KEY = ["platform", "pricing", "draft"] as const;

/** The owner's working draft: one fetch feeds every tab. */
export function usePricingDraft() {
  return useQuery({ queryKey: DRAFT_KEY, queryFn: () => apiFetch<PricingDraft>("/platform/pricing/draft") });
}

/** Everything that depends on the draft or its history refetches after a write. */
export function useRefreshPricing() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["platform", "pricing"] });
}

export function errorMessage(err: unknown): string {
  return err instanceof ApiRequestError ? err.message : "Terjadi kesalahan";
}

export function packageName(catalog: PricingCatalog, code: string): string {
  return catalog.packages.find((p) => p.code === code)?.name ?? code;
}

export const LIMIT_FIELDS: { key: keyof PricingLimits; label: string }[] = [
  { key: "members", label: "Anggota" },
  { key: "users", label: "Pengguna" },
  { key: "savingTypes", label: "Jenis simpanan" },
  { key: "loanTypes", label: "Jenis pinjaman" }
];

/** A rupiah amount typed by hand. Formats live with thousand separators and reports the clean canonical value (or null when blank). */
export function MoneyInput({
  value,
  onChange,
  id,
  disabled,
  placeholder,
  controlSize = "sm"
}: {
  value: string | null;
  onChange: (next: string | null) => void;
  id?: string;
  disabled?: boolean;
  placeholder?: string;
  controlSize?: ControlSize;
}) {
  return (
    <CurrencyInput
      id={id}
      controlSize={controlSize}
      disabled={disabled}
      placeholder={placeholder ?? "0"}
      value={value ?? ""}
      onValueChange={(next) => {
        onChange(next.trim() === "" ? null : normaliseIdr(next));
      }}
    />
  );
}

/** A count limit where an empty box plus the checkbox means unlimited (null). */
export function LimitInput({
  label,
  value,
  onChange,
  disabled,
  controlSize = "default"
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
  disabled?: boolean;
  controlSize?: ControlSize;
}) {
  const id = `limit-${label}`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        min={0}
        controlSize={controlSize}
        className="tabular-nums"
        disabled={disabled || value === null}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? 0 : Math.max(0, Math.floor(Number(e.target.value))))}
      />
      <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
        <Checkbox checked={value === null} disabled={disabled} onCheckedChange={(c) => onChange(c === true ? null : 0)} />
        Tanpa batas
      </label>
    </div>
  );
}
