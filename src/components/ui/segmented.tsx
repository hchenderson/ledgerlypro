"use client";

import { cn } from "@/lib/utils";

/** A small set of choices where one is always on. */
export function Segmented<Value extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className,
}: {
  label: string;
  value: Value;
  options: ReadonlyArray<readonly [Value, string]>;
  onChange: (value: Value) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("inline-flex max-w-full overflow-x-auto rounded-md border border-rule bg-card", className)}
    >
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          disabled={disabled}
          onClick={() => onChange(option)}
          className={cn(
            "min-h-11 flex-1 whitespace-nowrap border-l border-rule px-3 text-sm outline-none first:border-l-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60 md:min-h-9",
            option === value ? "bg-primary font-semibold text-primary-foreground" : "hover:bg-muted",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
