import type { Category, SubCategory, Transaction } from "@/types";
import { ledgerDateToDate, parseCalendarDate, transactionLedgerDate } from "@/lib/ledger-date";
import { minorToMajor, parseMoneyToMinor } from "@/lib/money";
import { transactionFingerprint } from "@/lib/transaction-import";

/**
 * Turns the rows of a bank CSV into something a person can check. Every
 * non-empty line of the file stays in the result with one status, so nothing
 * can be left out of an import without being shown.
 */
export type ImportColumnMapping = {
  date: string;
  description: string;
  credit: string;
  debit: string;
  category: string;
};

export type ImportField = "date" | "description" | "amount";

export type ImportRow = {
  /** Position in the file, not counting the header. */
  rowNumber: number;
  date: string;
  description: string;
  /** Signed text as the person sees it: money out is negative. */
  amount: string;
  categoryId?: string;
  /** Category text from the file when it matches nothing in Ledgerly. */
  unmatchedCategory?: string;
  /** A reason the amount could not be read from the file, until it is edited. */
  amountNote?: string;
  /** The line did not have the same columns as the header. */
  misaligned?: boolean;
  skipped: boolean;
  addAnyway: boolean;
};

export type ImportRowStatus = "ready" | "fix" | "duplicate" | "skipped";

export type ReviewedImportRow = {
  row: ImportRow;
  status: ImportRowStatus;
  problems: Partial<Record<ImportField, string>>;
  type?: "income" | "expense";
  amountMinor?: number;
  ledgerDate?: string;
  duplicateOf?: { ledgerDate: string; description: string } | { rowNumber: number };
};

/** Reads a bank amount exactly, or throws. It never drops characters it does not understand. */
export function parseImportAmount(value: string): number {
  let text = value.trim().replace(/[\u2212\u2013]/g, "-").replace(/\s+/g, "");
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (/^[^-]*-$/.test(text)) {
    negative = true;
    text = text.slice(0, -1);
  }
  const sign = /^(-|\+)?\$?(-|\+)?/.exec(text)!;
  if (sign[1] && sign[2]) throw new Error("Use one minus sign.");
  if ((sign[1] ?? sign[2]) === "-") {
    if (negative) throw new Error("Use one minus sign.");
    negative = true;
  }
  text = text.slice(sign[0].length);
  if (text.includes(",")) {
    if (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(text)) {
      throw new Error("Check the commas in this amount.");
    }
    text = text.replace(/,/g, "");
  }
  if (/^\.\d+$/.test(text)) text = `0${text}`;
  if (/^\d+\.$/.test(text)) text = text.slice(0, -1);
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    throw new Error("Use digits with up to two decimals.");
  }
  const minor = parseMoneyToMinor(text);
  return negative && minor !== 0 ? -minor : minor;
}

function amountText(minor: number): string {
  return minorToMajor(minor).toFixed(2);
}

function readAmount(
  record: Record<string, unknown>,
  mapping: ImportColumnMapping,
): Pick<ImportRow, "amount" | "amountNote"> {
  const credit = cell(record, mapping.credit);
  const debit = cell(record, mapping.debit);

  // One signed amount column: the person chose the same column for both.
  if (mapping.credit === mapping.debit) return normalizeAmount(credit, 1);

  let creditMinor = 0;
  let debitMinor = 0;
  try {
    creditMinor = credit ? parseImportAmount(credit) : 0;
  } catch {
    return { amount: credit };
  }
  try {
    debitMinor = debit ? parseImportAmount(debit) : 0;
  } catch {
    return { amount: debit.startsWith("-") || debit.startsWith("(") ? debit : `-${debit}` };
  }
  if (creditMinor !== 0 && debitMinor !== 0) {
    return {
      amount: "",
      amountNote: `The file has money in (${credit}) and money out (${debit}) on this line.`,
    };
  }
  if (creditMinor !== 0) return { amount: amountText(creditMinor) };
  if (debitMinor !== 0) return { amount: amountText(-Math.abs(debitMinor)) };
  return { amount: credit || debit ? "0.00" : "" };
}

function normalizeAmount(text: string, direction: 1 | -1) {
  if (!text) return { amount: "" };
  try {
    return { amount: amountText(direction * parseImportAmount(text)) };
  } catch {
    return { amount: text };
  }
}

function cell(record: Record<string, unknown>, column: string): string {
  const value = column ? record[column] : "";
  return typeof value === "string" ? value.trim() : "";
}

export function findImportCategory(
  categories: Category[],
  name: string,
  type: Category["type"],
): Category | SubCategory | undefined {
  const target = name.trim().toLocaleLowerCase();
  if (!target) return undefined;
  const walk = (nodes: (Category | SubCategory)[]): Category | SubCategory | undefined => {
    for (const node of nodes) {
      if (node.name.trim().toLocaleLowerCase() === target) return node;
      const nested = node.subCategories ? walk(node.subCategories) : undefined;
      if (nested) return nested;
    }
    return undefined;
  };
  return walk(categories.filter((category) => category.type === type));
}

/** Keeps every line that has anything on it. Only fully blank lines are ignored. */
export function buildImportRows(
  records: Record<string, unknown>[],
  mapping: ImportColumnMapping,
  categories: Category[],
): ImportRow[] {
  const rows: ImportRow[] = [];
  records.forEach((record, index) => {
    const extra = record.__parsed_extra;
    const values = Object.entries(record).filter(([key]) => key !== "__parsed_extra");
    const hasExtra = Array.isArray(extra) && extra.some((value) => String(value).trim());
    if (!hasExtra && !values.some(([, value]) => String(value ?? "").trim())) return;

    const amount = readAmount(record, mapping);
    const fileCategory = cell(record, mapping.category);
    let categoryId: string | undefined;
    if (fileCategory) {
      const type = amount.amount.startsWith("-") ? "expense" : "income";
      categoryId = findImportCategory(categories, fileCategory, type)?.id;
    }
    rows.push({
      rowNumber: index + 1,
      date: cell(record, mapping.date),
      description: cell(record, mapping.description),
      ...amount,
      categoryId,
      unmatchedCategory: fileCategory && !categoryId ? fileCategory : undefined,
      misaligned: hasExtra || undefined,
      skipped: false,
      addAnyway: false,
    });
  });
  return rows;
}

function readDate(value: string): { ledgerDate?: string; problem?: string } {
  if (!value.trim()) return { problem: "Date is missing." };
  try {
    return { ledgerDate: parseCalendarDate(value) };
  } catch {
    return { problem: "Not a date Ledgerly can read. Use month/day/year." };
  }
}

/** Checks each row on its own, then against saved transactions and earlier rows of the file. */
export function reviewImportRows(
  rows: ImportRow[],
  accountId: string,
  existing: Transaction[],
): ReviewedImportRow[] {
  const known = new Map<string, NonNullable<ReviewedImportRow["duplicateOf"]>>();
  for (const transaction of existing) {
    const fingerprint = transactionFingerprint(transaction);
    if (known.has(fingerprint)) continue;
    let ledgerDate = transaction.date;
    try {
      ledgerDate = transactionLedgerDate(transaction);
    } catch {
      // An unreadable legacy date still matches on its original text.
    }
    known.set(fingerprint, { ledgerDate, description: transaction.description });
  }

  return rows.map((row) => {
    const problems: ReviewedImportRow["problems"] = {};
    const { ledgerDate, problem: dateProblem } = readDate(row.date);
    if (dateProblem) problems.date = dateProblem;

    const description = row.description.trim();
    if (!description) problems.description = "Description is missing.";
    else if (description.length > 500) problems.description = "Use 500 characters or fewer.";

    let amountMinor: number | undefined;
    if (row.misaligned) {
      problems.amount = "This line has more columns than the header. Check the date, description, and amount.";
    } else if (row.amountNote) {
      problems.amount = row.amountNote;
    } else if (!row.amount.trim()) {
      problems.amount = "Amount is missing.";
    } else {
      try {
        amountMinor = parseImportAmount(row.amount);
        if (amountMinor === 0) problems.amount = "Amount is zero.";
      } catch (error) {
        problems.amount = error instanceof Error ? error.message : "Check this amount.";
      }
    }

    const type = amountMinor ? (amountMinor > 0 ? "income" : "expense") : undefined;
    const reviewed: ReviewedImportRow = {
      row,
      problems,
      type,
      amountMinor: amountMinor === undefined ? undefined : Math.abs(amountMinor),
      ledgerDate,
      status: "ready",
    };
    if (row.skipped) return { ...reviewed, status: "skipped" };
    if (Object.keys(problems).length > 0 || !type || !ledgerDate) {
      return { ...reviewed, status: "fix" };
    }

    const fingerprint = transactionFingerprint({
      accountId,
      date: ledgerDate,
      ledgerDate,
      description,
      amount: minorToMajor(Math.abs(amountMinor!)),
      amountMinor: Math.abs(amountMinor!),
      type,
    });
    const duplicateOf = known.get(fingerprint);
    if (!duplicateOf) known.set(fingerprint, { rowNumber: row.rowNumber });
    return {
      ...reviewed,
      duplicateOf,
      status: duplicateOf && !row.addAnyway ? "duplicate" : "ready",
    };
  });
}

/** Applies a person's correction and drops notes that only described the file. */
export function editImportRow(row: ImportRow, change: Partial<Pick<ImportRow, ImportField>>): ImportRow {
  const next = { ...row, ...change, addAnyway: false };
  if (change.amount !== undefined) {
    next.amountNote = undefined;
    next.misaligned = undefined;
    // Income and expense categories are separate lists.
    if (change.amount.trim().startsWith("-") !== row.amount.trim().startsWith("-")) {
      next.categoryId = undefined;
    }
  }
  return next;
}

export type ImportFallbackCategories = {
  income?: Pick<Category, "id" | "name">;
  expense?: Pick<Category, "id" | "name">;
};

export function neededFallbacks(rows: ReviewedImportRow[]): Array<"income" | "expense"> {
  const types = new Set(
    rows.filter((row) => row.status === "ready" && !row.row.categoryId).map((row) => row.type!),
  );
  return [...types];
}

export function importTransactionsFromReview(
  rows: ReviewedImportRow[],
  accountId: string,
  categoryName: (id: string) => string | undefined,
  fallback: ImportFallbackCategories,
): { transactions: Omit<Transaction, "id">[]; allowedDuplicates: Set<number> } {
  const allowedDuplicates = new Set<number>();
  const transactions = rows
    .filter((row) => row.status === "ready")
    .map((reviewed, index): Omit<Transaction, "id"> => {
      const type = reviewed.type!;
      const name = reviewed.row.categoryId ? categoryName(reviewed.row.categoryId) : undefined;
      const category = name ? { id: reviewed.row.categoryId!, name } : fallback[type];
      if (!category) throw new Error(`Row ${reviewed.row.rowNumber} has no category.`);
      if (reviewed.duplicateOf) allowedDuplicates.add(index);
      return {
        amount: minorToMajor(reviewed.amountMinor!),
        amountMinor: reviewed.amountMinor!,
        date: reviewed.ledgerDate!,
        ledgerDate: reviewed.ledgerDate!,
        description: reviewed.row.description.trim(),
        type,
        category: category.name,
        categoryId: category.id,
        accountId,
      };
    });
  return { transactions, allowedDuplicates };
}

export function describeDuplicate(duplicateOf: NonNullable<ReviewedImportRow["duplicateOf"]>): string {
  if ("rowNumber" in duplicateOf) return `Same as row ${duplicateOf.rowNumber}`;
  let label = duplicateOf.ledgerDate;
  try {
    label = new Intl.DateTimeFormat("en-US", {
      month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
    }).format(ledgerDateToDate(duplicateOf.ledgerDate));
  } catch {
    // Keep the stored text.
  }
  return `Matches ${label}`;
}
