import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Single source of truth for interactive form controls (Button, Input, Select,
 * NativeSelect, CurrencyInput). Backed by Layer-3 CSS tokens in `src/index.css`
 * (`--control-height-sm`, `--control-height-md`, `--control-height-lg`,
 * `--control-radius`) so buttons, dropdowns, and currency fields align cleanly.
 */
export type ControlSize = "sm" | "default" | "lg";

export const controlHeightClass: Record<ControlSize, string> = {
  sm: "h-[var(--control-height-sm)] text-[13.5px]",
  default: "h-[var(--control-height-md)] text-sm",
  lg: "h-[var(--control-height-lg)] text-base"
};

export const controlPaddingClass: Record<ControlSize, string> = {
  sm: "px-2.5",
  default: "px-3",
  lg: "px-4"
};

/** Shared base surface, border, focus ring, invalid & disabled states for inputs and dropdowns. */
export const controlFieldBaseClass =
  "w-full rounded-[var(--control-radius)] border border-input bg-card text-foreground ring-offset-background transition-colors duration-150 placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-45 aria-[invalid=true]:border-destructive";

/** Container class for composite fields (e.g. CurrencyInput with prefix). */
export const controlCompositeFieldClass = (
  size: ControlSize = "default",
  options?: { error?: boolean; disabled?: boolean; className?: string }
) =>
  cn(
    "flex w-full items-center gap-2 rounded-[var(--control-radius)] border bg-card text-foreground transition-colors duration-150 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1",
    controlHeightClass[size],
    controlPaddingClass[size],
    options?.error ? "border-destructive" : "border-input",
    options?.disabled && "cursor-not-allowed opacity-45",
    options?.className
  );

/** Trigger styling shared between Radix SelectTrigger and NativeSelect. */
export const controlSelectTriggerClass = (size: ControlSize = "default", className?: string) =>
  cn(
    "flex items-center justify-between gap-2 cursor-pointer",
    controlFieldBaseClass,
    controlHeightClass[size],
    controlPaddingClass[size],
    "focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 data-[placeholder]:text-muted-foreground [&>span]:line-clamp-1",
    className
  );

/** Unified Button variant & size specification. */
export const controlButtonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--control-radius)] text-[14.5px] font-semibold ring-offset-background transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-45 aria-busy:pointer-events-none [&_svg]:pointer-events-none [&_svg]:size-[17px] [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        brand: "bg-brand text-brand-foreground hover:bg-brand/90",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border border-input bg-card text-foreground hover:bg-muted",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-muted",
        link: "text-primary underline-offset-4 hover:underline"
      },
      size: {
        default: "h-[var(--control-height-md)] px-4",
        sm: "h-[var(--control-height-sm)] rounded-[8px] px-3 text-[13.5px]",
        lg: "h-[var(--control-height-lg)] rounded-[12px] px-6 text-base",
        icon: "h-10 w-10"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
);

export type ControlButtonVariantProps = VariantProps<typeof controlButtonVariants>;
