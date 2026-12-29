"use client";

import { forwardRef, useId } from "react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

interface FloatingInputProps extends React.ComponentProps<typeof Input> {
  label: string;
}

const FloatingInput = forwardRef<HTMLInputElement, FloatingInputProps>(
  ({ label, className, id: propId, ...props }, ref) => {
    const autoId = useId();
    const id = propId ?? autoId;
    const filled = props.value !== undefined && props.value !== "";

    return (
      <div className="relative">
        <Input
          ref={ref}
          id={id}
          className={cn("peer h-12 pt-5 pb-1.5 text-sm", className)}
          {...props}
        />
        <label
          htmlFor={id}
          className={cn(
            "pointer-events-none absolute left-3 origin-top-left transition-all duration-150",
            "text-muted-foreground",
            filled
              ? "top-1 text-[10px]"
              : "top-1/2 -translate-y-1/2 text-sm peer-focus:top-1 peer-focus:translate-y-0 peer-focus:text-[10px] peer-focus:text-primary",
          )}
        >
          {label}
        </label>
      </div>
    );
  }
);

FloatingInput.displayName = "FloatingInput";

interface FloatingFieldProps {
  label: string;
  filled?: boolean;
  children: React.ReactNode;
  className?: string;
}

function FloatingField({ label, filled, children, className }: FloatingFieldProps) {
  return (
    <div className={cn("relative", className)}>
      {children}
      <span
        className={cn(
          "pointer-events-none absolute left-3 origin-top-left transition-all duration-150",
          "text-muted-foreground",
          filled
            ? "top-0 -translate-y-1/2 bg-background px-1 text-[10px]"
            : "top-1/2 -translate-y-1/2 text-sm",
        )}
      >
        {label}
      </span>
    </div>
  );
}

export { FloatingInput, FloatingField };
