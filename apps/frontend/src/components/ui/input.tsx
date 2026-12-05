import * as React from "react";
import { Eye, EyeOff } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  controlFieldBaseClass,
  controlHeightClass,
  controlPaddingClass,
  type ControlSize
} from "@/components/ui/control-styles";

export interface InputProps extends Omit<React.ComponentProps<"input">, "size"> {
  controlSize?: ControlSize;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, controlSize = "default", ...props }, ref) => {
    const [visible, setVisible] = React.useState(false);
    const generatedId = React.useId();
    const isPassword = type === "password";
    const inputId = props.id ?? (isPassword ? generatedId : undefined);
    const input = (
      <input
        type={isPassword && visible ? "text" : type}
        className={cn(
          "flex py-2 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground",
          controlFieldBaseClass,
          controlHeightClass[controlSize],
          controlPaddingClass[controlSize],
          className
        )}
        ref={ref}
        {...props}
        id={inputId}
        style={isPassword ? { ...props.style, paddingInlineEnd: "2.75rem" } : props.style}
      />
    );
    if (!isPassword) return input;
    return (
      <div className="relative w-full">
        {input}
        <button
          type="button"
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-[var(--control-radius)] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45"
          aria-label={visible ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
          aria-controls={inputId}
          aria-pressed={visible}
          disabled={props.disabled}
          onClick={() => setVisible((value) => !value)}
        >
          {visible ? (
            <EyeOff className="h-[18px] w-[18px]" aria-hidden="true" />
          ) : (
            <Eye className="h-[18px] w-[18px]" aria-hidden="true" />
          )}
        </button>
      </div>
    );
  }
);
Input.displayName = "Input";

export { Input };
