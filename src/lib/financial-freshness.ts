import { financialReportingTransactions } from "@/lib/financial-summary";
import { assertLedgerDate, ledgerDateToDate, transactionLedgerDate } from "@/lib/ledger-date";
import type { Transaction } from "@/types";

export type FinancialFreshnessScope = {
  accountIds?: string[];
  categoryIds?: string[];
  from?: string;
  to?: string;
};

/**
 * Returns the newest accounting date in the supplied financial scope. This is
 * deliberately derived from transaction ledger dates, never from a refresh or
 * calculation timestamp.
 */
export function latestTransactionLedgerDate(
  transactions: Transaction[],
  scope: FinancialFreshnessScope = {},
): string | null {
  const accountIds = scope.accountIds?.length ? new Set(scope.accountIds) : null;
  const categoryIds = scope.categoryIds?.length ? new Set(scope.categoryIds) : null;
  let latest: string | null = null;
  for (const transaction of financialReportingTransactions(transactions)) {
    if (accountIds && (!transaction.accountId || !accountIds.has(transaction.accountId))) continue;
    if (categoryIds && (!transaction.categoryId || !categoryIds.has(transaction.categoryId))) continue;
    let date: string;
    try {
      date = transactionLedgerDate(transaction);
    } catch {
      continue;
    }
    if (scope.from && date < assertLedgerDate(scope.from)) continue;
    if (scope.to && date > assertLedgerDate(scope.to)) continue;
    if (!latest || date > latest) latest = date;
  }
  return latest;
}

export function latestTransactionDateForCategoryScope(
  transactions: Transaction[],
  categoryIds: string[],
  period?: { from: string; to: string },
) {
  return latestTransactionLedgerDate(transactions, {
    categoryIds,
    from: period?.from,
    to: period?.to,
  });
}

export function formatFinancialFreshness(
  ledgerDate: string | null,
  emptyLabel = "No posted activity",
): string {
  if (!ledgerDate) return emptyLabel;
  return `Transactions through ${new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(ledgerDateToDate(assertLedgerDate(ledgerDate)))}`;
}
