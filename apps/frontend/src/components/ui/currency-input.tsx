import * as React from "react";
import { AlertCircle } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  controlCompositeFieldClass,
  type ControlSize
} from "@/components/ui/control-styles";
import { groupThousands, parseRupiahEdit, parseRupiahPaste, toDigits } from "@/lib/money-input";

export interface CurrencyInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "inputMode" | "size"> {
  /** Canonical decimal/digit string ("1250000" or "1250000.50"); empty string when blank. */
  value: string;
  onValueChange: (canonical: string) => void;
  /** Control height matching Button & Select ("sm" | "default" | "lg"). */
  controlSize?: ControlSize;
  /** Currency prefix displayed inside the field. Set to "" to hide prefix. */
  prefix?: string;
  /** Allow up to 2 decimal places (typed as `,` or `.`). Default true. */
  allowDecimal?: boolean;
  maxIntegerDigits?: number;
  /** Inline validation error message (also highlights border). */
  error?: string;
  /** Helper text shown below the field when there is no error. */
  hint?: string;
  wrapperClassName?: string;
}

/**
 * Standard Rupiah edit field: shared design-system control chrome, "Rp" prefix,
 * live Indonesian thousand grouping ("1.250.000"), optional decimals (",50"),
 * right-aligned tabular figures, and localized paste support.
 */
const CurrencyInput = React.forwardRef<HTMLInputElement, CurrencyInputProps>(
  (
    {
      value,
      onValueChange,
      controlSize = "default",
      prefix = "Rp",
      allowDecimal = true,
      maxIntegerDigits = 15,
      error,
      hint,
      id,
      disabled,
      className,
      wrapperClassName,
      placeholder = "0",
      ...props
    },
    ref
  ) => {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;
    const messageId = `${inputId}-msg`;

    const normalized = value === null || value === undefined ? "" : String(value);
    const [whole = "", cents] = normalized.split(".");
    const displayValue = allowDecimal
      ? groupThousands(whole) + (cents === undefined ? "" : `,${cents}`)
      : groupThousands(toDigits(whole));

    const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
      const field = event.currentTarget;
      if (!allowDecimal) {
        onValueChange(toDigits(field.value).slice(0, maxIntegerDigits));
        return;
      }
      const native = event.nativeEvent as InputEvent;
      const decimalAt =
        native.data === "." && field.selectionStart !== null ? field.selectionStart - 1 : undefined;
      const next = parseRupiahEdit(field.value, maxIntegerDigits, decimalAt);
      if (next !== undefined) onValueChange(next);
    };

    const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
      event.preventDefault();
      const text = event.clipboardData.getData("text");
      if (!allowDecimal) {
        const parsed = parseRupiahPaste(text, maxIntegerDigits);
        if (parsed !== undefined) {
          onValueChange(toDigits(parsed.split(".")[0] ?? "").slice(0, maxIntegerDigits));
        }
        return;
      }
      const next = parseRupiahPaste(text, maxIntegerDigits);
      if (next !== undefined) onValueChange(next);
    };

    return (
      <div className={cn("w-full space-y-1.5", wrapperClassName)}>
        <div
          className={controlCompositeFieldClass(controlSize, {
            error: Boolean(error) || props["aria-invalid"] === true || props["aria-invalid"] === "true",
            disabled,
            className
          })}
        >
          {prefix ? (
            <span
              aria-hidden="true"
              className="select-none text-xs font-semibold text-muted-foreground"
            >
              {prefix}
            </span>
          ) : null}
          <input
            ref={ref}
            id={inputId}
            type="text"
            inputMode={allowDecimal ? "decimal" : "numeric"}
            autoComplete="off"
            disabled={disabled}
            placeholder={placeholder}
            value={displayValue}
            onChange={handleChange}
            onPaste={handlePaste}
            aria-invalid={error ? true : props["aria-invalid"]}
            aria-describedby={error || hint ? messageId : props["aria-describedby"]}
            className="w-full min-w-0 border-0 bg-transparent text-right font-semibold tabular-nums text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground/70 disabled:cursor-not-allowed"
            {...props}
          />
        </div>
        {error ? (
          <p
            id={messageId}
            role="alert"
            className="flex items-center gap-1.5 text-xs font-medium text-destructive"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {error}
          </p>
        ) : hint ? (
          <p id={messageId} className="text-xs text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>
    );
  }
);
CurrencyInput.displayName = "CurrencyInput";

export { CurrencyInput };
