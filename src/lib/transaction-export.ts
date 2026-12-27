import { financialTransactionAmount } from "@/lib/financial-summary";
import { transactionLedgerDate } from "@/lib/ledger-date";
import {
  expandTransactionsForReporting,
  sourceTransactionId,
} from "@/lib/transaction-allocations";
import type { Transaction } from "@/types";

/**
 * Rows for the Transactions CSV, one for each split line. A confirmed refund is
 * a negative expense, as in the Reports export, so the expense rows add up.
 */
export function buildTransactionExportRows(
  transactions: Transaction[],
  accountName: (accountId?: string) => string,
) {
  return expandTransactionsForReporting(transactions).map((transaction) => ({
    "Source Transaction ID": sourceTransactionId(transaction),
    "Allocation ID": transaction.allocationId ?? "",
    Date: transaction.date ? transactionLedgerDate(transaction) : "",
    Description: transaction.description || "",
    Account: accountName(transaction.accountId),
    Category: transaction.category || "",
    Type: transaction.type || "",
    Direction:
      transaction.type === "transfer"
        ? transaction.transferDirection ?? ""
        : "",
    Amount: financialTransactionAmount(transaction),
  }));
}
