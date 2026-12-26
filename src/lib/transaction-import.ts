import type { Transaction } from '@/types';
import { assertLedgerDate, transactionLedgerDate } from '@/lib/ledger-date';
import { MAX_MONEY_MINOR, moneyMinor, parseMoneyToMinor } from '@/lib/money';

export type TransactionImportValidationIssue = {
  field: string;
  message: string;
};

export type TransactionImportSummary = {
  imported: number;
  duplicates: number;
  summaryRebuildFailed?: boolean;
};

export class TransactionImportPersistenceError extends Error {
  readonly imported: number;
  readonly duplicates: number;
  readonly stage?: "validation" | "transaction-batch";
  readonly errorCode?: string;

  constructor(
    message: string,
    details: {
      imported: number;
      duplicates: number;
      cause?: unknown;
      stage?: "validation" | "transaction-batch";
      errorCode?: string;
    },
  ) {
    super(message, { cause: details.cause });
    this.name = "TransactionImportPersistenceError";
    this.imported = details.imported;
    this.duplicates = details.duplicates;
    this.stage = details.stage;
    this.errorCode = details.errorCode;
  }
}

/**
 * Mirrors the client-writable portion of firestore.rules for imported rows.
 * This is not a security boundary; it gives users a row-independent explanation
 * before a batch commit can turn one invalid row into permission-denied.
 */
export function validateTransactionImport(
  transaction: Omit<Transaction, 'id'>,
): TransactionImportValidationIssue | null {
  if (!transaction.description.trim()) {
    return { field: "description", message: "Description is required." };
  }
  if (transaction.description.length > 500) {
    return { field: "description", message: "Description must be 500 characters or fewer." };
  }
  try {
    assertLedgerDate(transaction.date);
  } catch {
    return { field: "date", message: "Date must be a valid YYYY-MM-DD calendar date." };
  }
  if (transaction.ledgerDate) {
    try {
      assertLedgerDate(transaction.ledgerDate);
    } catch {
      return { field: "ledgerDate", message: "Ledger date must use a valid YYYY-MM-DD date." };
    }
  }
  if (transaction.ledgerDate && transaction.ledgerDate !== transaction.date) {
    return { field: "ledgerDate", message: "Ledger date must match the transaction date." };
  }
  if (!Number.isFinite(transaction.amount) || transaction.amount < 0 || transaction.amount > 90_000_000_000) {
    return { field: "amount", message: "Amount is outside Ledgerly's supported range." };
  }
  if (
    transaction.amountMinor !== undefined
    && (!Number.isSafeInteger(transaction.amountMinor)
      || transaction.amountMinor < 0
      || transaction.amountMinor > MAX_MONEY_MINOR
      || (() => {
        try {
          // Do not derive cents with binary floating-point multiplication. The
          // original decimal representation is already canonical for a number
          // produced by parseMoneyToMinor/minorToMajor.
          return transaction.amountMinor !== Math.abs(parseMoneyToMinor(transaction.amount));
        } catch {
          return true;
        }
      })())
  ) {
    return { field: "amountMinor", message: "Amount must contain no more than two decimal places." };
  }
  if (!['income', 'expense', 'transfer'].includes(transaction.type)) {
    return { field: "type", message: "Transaction type is not supported." };
  }
  if (transaction.category.length > 500) {
    return { field: "category", message: "Category must be 500 characters or fewer." };
  }
  if (transaction.accountId !== undefined
    && (typeof transaction.accountId !== "string"
      || transaction.accountId.length === 0
      || transaction.accountId.length > 200)) {
    return { field: "accountId", message: "The selected account is invalid." };
  }
  if (transaction.categoryId !== undefined
    && (typeof transaction.categoryId !== "string"
      || transaction.categoryId.length === 0
      || transaction.categoryId.length > 500)) {
    return { field: "categoryId", message: "The selected category is invalid." };
  }
  if (transaction.source !== undefined && transaction.source !== "actual") {
    return { field: "source", message: "Imported transactions must use the actual source." };
  }
  return null;
}

export function transactionFingerprint(
  transaction: Pick<
    Transaction,
    'date' | 'ledgerDate' | 'description' | 'amount' | 'amountMinor' | 'currency' | 'type' | 'accountId'
  >
): string {
  let dateKey: string;
  try {
    dateKey = transactionLedgerDate(transaction);
  } catch {
    dateKey = transaction.date.trim();
  }
  const description = transaction.description.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
  const amountInCents = moneyMinor(transaction);
  return [
    transaction.accountId ?? 'primary-account',
    dateKey,
    description,
    amountInCents,
    transaction.type,
  ].join('|');
}

export function prepareTransactionImport(
  transactions: Omit<Transaction, 'id'>[],
  existingTransactions: Transaction[],
  /** Positions a person has looked at and chosen to add although they match something. */
  allowedDuplicates: ReadonlySet<number> = new Set(),
): { transactions: Omit<Transaction, 'id'>[]; duplicates: number } {
  const fingerprints = new Set(existingTransactions.map(transactionFingerprint));
  const unique: Omit<Transaction, 'id'>[] = [];
  let duplicates = 0;

  for (const [index, transaction] of transactions.entries()) {
    const fingerprint = transactionFingerprint(transaction);
    if (fingerprints.has(fingerprint) && !allowedDuplicates.has(index)) {
      duplicates += 1;
      continue;
    }
    fingerprints.add(fingerprint);
    unique.push(transaction);
  }

  return { transactions: unique, duplicates };
}
