import * as z from "zod/v4";

import { formatMoney } from "@/lib/format-money";

export const moneySchema = z.object({
  minor: z.number().int().describe("Exact amount in US cents. Use this for arithmetic."),
  text: z.string().describe("The same amount, ready to show."),
});
export type Money = z.infer<typeof moneySchema>;

export function money(minor: number): Money {
  if (!Number.isSafeInteger(minor)) throw new Error("Expected whole cents.");
  const value = minor === 0 ? 0 : minor;
  return { minor: value, text: formatMoney(value / 100).replace("−", "-") };
}

/** Ledgerly's report functions return decimal dollars built from whole cents. This puts them back. */
export function toMinor(major: number): number {
  const minor = Math.round(major * 100);
  return minor === 0 ? 0 : minor;
}

export const majorMoney = (major: number) => money(toMinor(major));

export function percent(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}
