import { assertLedgerDate, ledgerDateToDate } from "@/lib/ledger-date";

export type ReportingPeriodPreset =
  | "current-month"
  | "previous-month"
  | "current-quarter"
  | "previous-quarter"
  | "year-to-date"
  | "full-year"
  | "previous-year"
  | "custom";

export type ReportingMonth = {
  key: string;
  year: number;
  month: number;
};

export type ReportingPeriod = {
  preset: ReportingPeriodPreset;
  startMonth: string;
  endMonth: string;
  months: ReportingMonth[];
  from: string;
  to: string;
  label: string;
};

function monthKey(year: number, month: number) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

function parseMonthKey(value: string): ReportingMonth {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (!match) throw new Error("Reporting month must use YYYY-MM.");
  return { key: value, year: Number(match[1]), month: Number(match[2]) };
}

export function addReportingMonths(value: string, offset: number): string {
  const parsed = parseMonthKey(value);
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1 + offset, 1));
  return monthKey(date.getUTCFullYear(), date.getUTCMonth() + 1);
}

export function reportingMonths(startMonth: string, endMonth: string): ReportingMonth[] {
  const start = parseMonthKey(startMonth);
  const end = parseMonthKey(endMonth);
  const startIndex = start.year * 12 + start.month;
  const endIndex = end.year * 12 + end.month;
  if (endIndex < startIndex) throw new Error("Reporting period ends before it starts.");
  return Array.from({ length: endIndex - startIndex + 1 }, (_, index) => {
    const key = addReportingMonths(start.key, index);
    return parseMonthKey(key);
  });
}

export function reportingPeriodFromMonths(
  startMonth: string,
  endMonth = startMonth,
  preset: ReportingPeriodPreset = "custom",
): ReportingPeriod {
  const months = reportingMonths(startMonth, endMonth);
  const first = months[0];
  const last = months.at(-1)!;
  const from = `${first.key}-01`;
  const lastDay = new Date(Date.UTC(last.year, last.month, 0)).getUTCDate();
  const to = `${last.key}-${String(lastDay).padStart(2, "0")}`;
  const label = first.key === last.key
    ? new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(ledgerDateToDate(from))
    : `${new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(ledgerDateToDate(from))} – ${new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(ledgerDateToDate(to))}`;
  return { preset, startMonth: first.key, endMonth: last.key, months, from, to, label };
}

export function reportingPeriodForPreset(
  preset: Exclude<ReportingPeriodPreset, "custom">,
  referenceDate: string,
): ReportingPeriod {
  const date = assertLedgerDate(referenceDate);
  const [year, month] = date.split("-").map(Number);
  const current = monthKey(year, month);
  if (preset === "current-month") return reportingPeriodFromMonths(current, current, preset);
  if (preset === "previous-month") {
    const previous = addReportingMonths(current, -1);
    return reportingPeriodFromMonths(previous, previous, preset);
  }
  if (preset === "current-quarter" || preset === "previous-quarter") {
    const currentQuarterStart = Math.floor((month - 1) / 3) * 3 + 1;
    const start = monthKey(year, currentQuarterStart);
    const quarterStart = preset === "current-quarter" ? start : addReportingMonths(start, -3);
    return reportingPeriodFromMonths(quarterStart, addReportingMonths(quarterStart, 2), preset);
  }
  if (preset === "year-to-date") return reportingPeriodFromMonths(monthKey(year, 1), current, preset);
  if (preset === "full-year") return reportingPeriodFromMonths(monthKey(year, 1), monthKey(year, 12), preset);
  return reportingPeriodFromMonths(monthKey(year - 1, 1), monthKey(year - 1, 12), preset);
}

export function reportingPeriodForSelection({
  preset,
  referenceDate,
  startMonth,
  endMonth,
}: {
  preset: ReportingPeriodPreset;
  referenceDate: string;
  startMonth?: string;
  endMonth?: string;
}): ReportingPeriod {
  if (preset === "custom") {
    if (!startMonth) throw new Error("A custom reporting period requires a start month.");
    return reportingPeriodFromMonths(startMonth, endMonth || startMonth, preset);
  }
  return reportingPeriodForPreset(preset, referenceDate);
}
