import { endOfQuarter, format, startOfQuarter } from "date-fns";
import * as z from "zod/v4";

import { assertLedgerDate, ledgerDateToDate } from "@/lib/ledger-date";
import { buildReportComparisonRange } from "@/lib/report-analytics";
import { addReportingMonths, reportingPeriodForPreset, reportingPeriodFromMonths } from "@/lib/reporting-period";

import { ToolError } from "../errors";

export const PERIODS = [
  "this_month", "last_month", "this_quarter", "last_quarter", "year_to_date", "this_year", "last_year", "custom",
] as const;
export type PeriodName = (typeof PERIODS)[number];

export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
export const periodInput = {
  period: z.enum(PERIODS).optional().describe("A named period in the owner's time zone. Use custom, or just give the dates, for anything else."),
  start_date: dateSchema.optional().describe("First day, YYYY-MM-DD, included."),
  end_date: dateSchema.optional().describe("Last day, YYYY-MM-DD, included."),
};
export const periodSchema = z.object({
  name: z.string(),
  start_date: z.string(),
  end_date: z.string(),
  in_progress: z.boolean().describe("True when the period includes days after today, so totals can still change."),
});

export interface Period {
  name: PeriodName;
  from: string;
  to: string;
}
export interface PeriodInput {
  period?: PeriodName;
  start_date?: string;
  end_date?: string;
}

const PRESETS = {
  this_month: "current-month",
  last_month: "previous-month",
  this_quarter: "current-quarter",
  last_quarter: "previous-quarter",
  year_to_date: "year-to-date",
  this_year: "full-year",
  last_year: "previous-year",
} as const;

function realDate(value: string) {
  try {
    return assertLedgerDate(value);
  } catch {
    throw new ToolError("INVALID_INPUT", `${value} is not a real calendar date.`);
  }
}

export function resolvePeriod(input: PeriodInput, today: string, fallback: Exclude<PeriodName, "custom">): Period {
  const hasDates = input.start_date !== undefined || input.end_date !== undefined;
  const name = input.period ?? (hasDates ? "custom" : fallback);
  if (name !== "custom") {
    if (hasDates) throw new ToolError("INVALID_INPUT", "Give either a named period or dates, not both.");
    const { from, to } = reportingPeriodForPreset(PRESETS[name], today);
    // Ledgerly's Reports page ends year to date on today.
    return { name, from, to: name === "year_to_date" ? today : to };
  }
  if (!input.start_date || !input.end_date) throw new ToolError("INVALID_INPUT", "A custom period needs both start_date and end_date.");
  const from = realDate(input.start_date);
  const to = realDate(input.end_date);
  if (to < from) throw new ToolError("INVALID_INPUT", "end_date is before start_date.");
  if (Number(to.slice(0, 4)) - Number(from.slice(0, 4)) > 10) throw new ToolError("INVALID_INPUT", "A period can cover up to 10 years.");
  return { name, from, to };
}

export const toRange = ({ from, to }: { from: string; to: string }) => ({ from: ledgerDateToDate(from), to: ledgerDateToDate(to) });

export const describePeriod = (period: Period, today: string) => ({
  name: period.name, start_date: period.from, end_date: period.to, in_progress: period.to > today,
});

const monthEnd = (month: string) => reportingPeriodFromMonths(month).to;
export const isWholeMonths = ({ from, to }: { from: string; to: string }) => from.endsWith("-01") && to === monthEnd(to.slice(0, 7));

/**
 * Year to date compares with the same dates last year.
 * Whole months compare with the same number of whole months before; other ranges with the same number of days.
 */
export function previousPeriod(period: Period): Period {
  if (period.name === "year_to_date") return previousYear(period);
  if (isWholeMonths(period)) {
    const count = reportingPeriodFromMonths(period.from.slice(0, 7), period.to.slice(0, 7)).months.length;
    const start = addReportingMonths(period.from.slice(0, 7), -count);
    const range = reportingPeriodFromMonths(start, addReportingMonths(start, count - 1));
    return { name: "custom", from: range.from, to: range.to };
  }
  return fromRange(buildReportComparisonRange(toRange(period), "previous-period")!);
}

export function previousYear(period: Period): Period {
  const range = fromRange(buildReportComparisonRange(toRange(period), "previous-year")!);
  // February in a leap year still means the whole month.
  return isWholeMonths(period) ? { ...range, to: monthEnd(range.to.slice(0, 7)) } : range;
}

const day = (date: Date) => format(date, "yyyy-MM-dd");
const fromRange = (range: { from: Date; to: Date }): Period => ({ name: "custom", from: day(range.from), to: day(range.to) });

export function quarterPeriod(year: number, quarter: number): Period {
  const date = new Date(year, (quarter - 1) * 3, 1, 12);
  return { name: "custom", from: day(startOfQuarter(date)), to: day(endOfQuarter(date)) };
}
