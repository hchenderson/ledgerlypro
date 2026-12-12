export const DEFAULT_REPORTING_TIME_ZONE = "America/New_York";
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const OFFSET_TIMESTAMP = /(Z|[+-]\d{2}:?\d{2})$/;
const NUMERIC_DATE = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/;
const YEAR_FIRST_DATE = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/;
const ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

export function isValidReportingTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function assertLedgerDate(value: string): string {
  const match = DATE_ONLY.exec(value);
  if (!match) throw new Error("Ledger date must use YYYY-MM-DD.");
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (date.toISOString().slice(0, 10) !== value) throw new Error("Ledger date is not a real calendar date.");
  return value;
}

function ledgerDateFromParts(year: number, month: number, day: number): string {
  const value = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return assertLedgerDate(value);
}

/**
 * Parse a CSV/calendar date without ever routing a date-only value through
 * the host time zone. Numeric slash/dash values intentionally use the
 * existing Ledgerly convention of month/day/year.
 */
export function parseCalendarDate(value: string): string {
  const input = value.trim();
  if (!input) throw new Error("Transaction date is required.");

  const isoMatch = ISO_DATE_PREFIX.exec(input);
  if (isoMatch) {
    return ledgerDateFromParts(
      Number(isoMatch[1]),
      Number(isoMatch[2]),
      Number(isoMatch[3]),
    );
  }

  const yearFirstMatch = YEAR_FIRST_DATE.exec(input);
  if (yearFirstMatch) {
    return ledgerDateFromParts(
      Number(yearFirstMatch[1]),
      Number(yearFirstMatch[2]),
      Number(yearFirstMatch[3]),
    );
  }

  const numericMatch = NUMERIC_DATE.exec(input);
  if (numericMatch) {
    return ledgerDateFromParts(
      Number(numericMatch[3]),
      Number(numericMatch[1]),
      Number(numericMatch[2]),
    );
  }

  const monthPattern = new RegExp(
    `^(${MONTH_NAMES.map((month) => `${month.slice(0, 3)}(?:${month.slice(3)})?`).join("|")})\\s+(\\d{1,2}),?\\s+(\\d{4})$`,
    "i",
  );
  const monthMatch = monthPattern.exec(input);
  if (monthMatch) {
    const month = MONTH_NAMES.findIndex(
      (name) => name === monthMatch[1].toLocaleLowerCase() || name.slice(0, 3) === monthMatch[1].toLocaleLowerCase(),
    ) + 1;
    return ledgerDateFromParts(Number(monthMatch[3]), month, Number(monthMatch[2]));
  }

  const dayMonthMatch = new RegExp(
    `^(\\d{1,2})\\s+(${MONTH_NAMES.map((month) => `${month.slice(0, 3)}(?:${month.slice(3)})?`).join("|")})\\s+(\\d{4})$`,
    "i",
  ).exec(input);
  if (dayMonthMatch) {
    const month = MONTH_NAMES.findIndex(
      (name) => name === dayMonthMatch[2].toLocaleLowerCase() || name.slice(0, 3) === dayMonthMatch[2].toLocaleLowerCase(),
    ) + 1;
    return ledgerDateFromParts(Number(dayMonthMatch[3]), month, Number(dayMonthMatch[1]));
  }

  throw new Error("Transaction date must be a supported calendar date.");
}

export function dateInTimeZone(date: Date, timeZone = DEFAULT_REPORTING_TIME_ZONE): string {
  if (!isValidReportingTimeZone(timeZone)) throw new Error("Invalid reporting time zone.");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Date-only input stays unchanged. Offset timestamps are mapped in the ledger zone. */
export function toLedgerDate(value: string | Date, timeZone = DEFAULT_REPORTING_TIME_ZONE): string {
  if (value instanceof Date) return dateInTimeZone(value, timeZone);
  if (DATE_ONLY.test(value)) return assertLedgerDate(value);
  if (!OFFSET_TIMESTAMP.test(value)) {
    const prefix = value.slice(0, 10);
    if (DATE_ONLY.test(prefix)) return assertLedgerDate(prefix);
    try {
      return parseCalendarDate(value);
    } catch {
      // Continue to the legacy timestamp parser below.
    }
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error("Transaction date is invalid.");
  return dateInTimeZone(parsed, timeZone);
}

/** Use for calendar/date-picker values whose displayed components are the user's intended ledger day. */
export function calendarDateToLedgerDate(date: Date): string {
  if (Number.isNaN(date.getTime())) throw new Error("Transaction date is invalid.");
  return assertLedgerDate(
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
  );
}

export function transactionLedgerDate(
  transaction: { date: string; ledgerDate?: string },
  timeZone = DEFAULT_REPORTING_TIME_ZONE,
): string {
  return transaction.ledgerDate ? assertLedgerDate(transaction.ledgerDate) : toLedgerDate(transaction.date, timeZone);
}

/** Convert a transaction's date-only value to a Date for date-fns/UI APIs. */
export function transactionDateToDate(
  transaction: { date: string; ledgerDate?: string },
  timeZone = DEFAULT_REPORTING_TIME_ZONE,
): Date {
  return ledgerDateToDate(transactionLedgerDate(transaction, timeZone));
}

/** Local noon preserves calendar components when existing date-fns UI code receives a Date. */
export function ledgerDateToDate(value: string): Date {
  const [year, month, day] = assertLedgerDate(value).split("-").map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

export function todayLedgerDate(now = new Date(), timeZone = DEFAULT_REPORTING_TIME_ZONE): string {
  return dateInTimeZone(now, timeZone);
}

export function isAmbiguousLegacyDate(value: string): boolean {
  // Any non-date-only value without an explicit UTC offset depends on the
  // runtime's locale/time zone parser, including US-style MM/DD/YYYY strings.
  return !DATE_ONLY.test(value) && !OFFSET_TIMESTAMP.test(value);
}
