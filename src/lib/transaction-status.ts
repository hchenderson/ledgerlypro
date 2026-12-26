import { isTransactionReviewable } from "@/lib/categorization";
import {
  financialReportingTransactions,
  summarizeTransactions,
  type FinancialSummary,
} from "@/lib/financial-summary";
import { allocationsAreComplete } from "@/lib/transaction-allocations";
import { filterTransactionsByCategory } from "@/lib/transaction-category-filter";
import type { Category, Transaction } from "@/types";

export type TransactionStatusFilter = "all" | "attention" | "pending";

export interface TransactionStatus {
  label: string;
  /** `attention` is something to fix; `bank` is a state the bank controls. */
  kind: "attention" | "bank";
}

export function transactionStatus(transaction: Transaction): TransactionStatus | null {
  if (isTransactionReviewable(transaction)) return { label: "Needs a category", kind: "attention" };
  if (
    transaction.allocations?.length &&
    !allocationsAreComplete(transaction.amount, transaction.allocations)
  ) {
    return { label: "Split does not add up", kind: "attention" };
  }
  if (transaction.refundStatus === "exception") return { label: "Check refund", kind: "attention" };
  if (transaction.recurringReconciliationStatus === "exception") {
    return { label: "Check recurring match", kind: "attention" };
  }
  if (transaction.postingStatus === "pending") return { label: "Pending", kind: "bank" };
  if (transaction.postingStatus === "removed") return { label: "Removed by bank", kind: "bank" };
  return null;
}

export function matchesStatusFilter(transaction: Transaction, filter: TransactionStatusFilter) {
  if (filter === "attention") return transactionStatus(transaction)?.kind === "attention";
  if (filter === "pending") return transaction.postingStatus === "pending";
  return true;
}

/**
 * Income and expenses for the rows on screen, by the same rules as Reports:
 * transfers and unposted entries are left out. With a category chosen, only
 * that category's share of a split counts.
 */
export function summarizeLedger(
  transactions: Transaction[],
  categoryId: string,
  categories: Category[],
): FinancialSummary {
  return summarizeTransactions(
    filterTransactionsByCategory(
      financialReportingTransactions(transactions),
      categoryId,
      categories,
    ),
  );
}
