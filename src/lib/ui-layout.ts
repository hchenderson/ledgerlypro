/**
 * The saved view preference. These values were once three separate page
 * designs and are stored on existing accounts, so they keep their names. They
 * now set row density.
 */
export const LEDGERLY_LAYOUTS = [
  "clarified",
  "bookkeepers-desk",
  "financial-brief",
] as const;

export type LedgerlyLayout = (typeof LEDGERLY_LAYOUTS)[number];

export type LedgerlyDensity = "standard" | "compact" | "roomy";

export const DEFAULT_LEDGERLY_LAYOUT: LedgerlyLayout = "clarified";

export const LEDGERLY_LAYOUT_LABELS: Record<LedgerlyLayout, string> = {
  clarified: "Standard",
  "bookkeepers-desk": "Compact",
  "financial-brief": "Roomy",
};

export const LEDGERLY_LAYOUT_DENSITY: Record<LedgerlyLayout, LedgerlyDensity> = {
  clarified: "standard",
  "bookkeepers-desk": "compact",
  "financial-brief": "roomy",
};

export function normalizeLedgerlyLayout(value: unknown): LedgerlyLayout {
  return LEDGERLY_LAYOUTS.includes(value as LedgerlyLayout)
    ? (value as LedgerlyLayout)
    : DEFAULT_LEDGERLY_LAYOUT;
}
