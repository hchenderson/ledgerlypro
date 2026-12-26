import { transactionLedgerDate } from "@/lib/ledger-date";
import type { Transaction } from "@/types";

const BANK_FIELDS = ["amount", "amountMinor", "date", "ledgerDate"] as const;

export function isBankTransaction(transaction?: Pick<Transaction, "provider" | "source"> | null) {
  return Boolean(transaction?.provider) || transaction?.source === "plaid";
}

/**
 * Prepares an edit for saving. The bank owns an entry's date and amount, so when the
 * person left them alone their stored form is not rewritten. A split has no category of
 * its own, so an empty one is removed instead of stored.
 */
export function transactionEditWrite(
  previous: Transaction | null,
  next: Transaction,
  reportingTimeZone?: string,
) {
  const values: Partial<Transaction> = { ...next };
  let changesBankFields = false;
  if (previous && isBankTransaction(previous)) {
    const sameAmount = Math.round(previous.amount * 100) === Math.round(next.amount * 100);
    const sameDay = transactionLedgerDate(previous, reportingTimeZone) === transactionLedgerDate(next, reportingTimeZone);
    changesBankFields = !sameAmount || !sameDay;
    for (const field of BANK_FIELDS) {
      if (field.startsWith("amount") ? sameAmount : sameDay) delete values[field];
    }
  }
  const removeCategoryId = values.categoryId === "";
  if (removeCategoryId) delete values.categoryId;
  return { values, removeCategoryId, changesBankFields };
}
