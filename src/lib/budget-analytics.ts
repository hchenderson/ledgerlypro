import { getYear } from "date-fns";

import {
  findCategoryByIdRecursive,
  findCategoryWithPathById,
  getCategorySubtreeIdsAndNames,
  normalizeCategoryName,
} from "@/lib/category-tree";
import {
  financialReportingTransactions,
  financialTransactionAmount,
} from "@/lib/financial-summary";
import type { Budget, Category, Transaction } from "@/types";
import { minorToMajor, moneyMinor } from "@/lib/money";
import { ledgerDateToDate, transactionLedgerDate } from "@/lib/ledger-date";
import {
  aggregateBudgetsForView,
  type BudgetViewBasis,
} from "@/lib/budget-calculations";

export interface BudgetDetails extends Budget {
  categoryName: string;
  spent: number;
  remaining: number;
  progress: number;
  deltas: {
    amount: number;
    spent: number;
    remaining: number;
  } | null;
  allocationBasis?: BudgetViewBasis;
  sourceBudgetIds?: string[];
  allocationConflict?: boolean;
}

export interface GetBudgetDetailsParams {
  activeBudgets: Budget[];
  comparisonBudgets?: Budget[];
  /** Transactions already scoped to the accounts selected by the caller. */
  transactions: Transaction[];
  categories: Category[];
  forDate: Date;
  comparisonYear?: number;
  viewBasis?: BudgetViewBasis;
}

/**
 * Computes the per-budget cards used by Budgets and Dashboard.
 *
 * A parent budget intentionally includes its whole category subtree. When a
 * parent and child budget both exist, their individual cards overlap; callers
 * must not sum those card values. The Reports aggregate instead assigns each
 * expense to the most-specific matching budget so its total can reconcile to
 * report expenses without double counting.
 */
export function calculateBudgetDetails(
  {
    activeBudgets,
    comparisonBudgets = [],
    transactions,
    categories,
    forDate,
    comparisonYear,
    viewBasis,
  }: GetBudgetDetailsParams,
  firstYear: number,
): BudgetDetails[] {
  const reportYear = getYear(forDate);
  const reportingTransactions = financialReportingTransactions(transactions);

  const findFirstTransactionYearForBudget = (
    allTransactions: Transaction[],
    categoryIds: string[],
    categoryNames: string[],
  ) => {
    const budgetTransactions = allTransactions
      .filter(
        (transaction) =>
          transaction.type === "expense" &&
          (transaction.categoryId
            ? categoryIds.includes(transaction.categoryId)
            : categoryNames.includes(transaction.category)),
      )
      .sort(
        (first, second) =>
          transactionLedgerDate(first).localeCompare(transactionLedgerDate(second)),
      );

    return budgetTransactions.length > 0
      ? getYear(ledgerDateToDate(transactionLedgerDate(budgetTransactions[0])))
      : null;
  };

  const relevantBudgets = activeBudgets.filter((budget) => {
    let effectiveYear = budget.year;
    if (typeof effectiveYear !== "number") {
      const category = findCategoryByIdRecursive(
        budget.categoryId,
        categories,
      );
      const subtree = category
        ? getCategorySubtreeIdsAndNames(category)
        : { ids: [], names: [] };
      effectiveYear =
        findFirstTransactionYearForBudget(
          reportingTransactions,
          subtree.ids,
          subtree.names,
        ) ?? firstYear;
    }
    return effectiveYear === reportYear;
  });

  const calculateSpending = (
    budget: Budget,
    categoryIds: string[],
    categoryNames: string[],
    currentDate: Date,
    year: number,
  ) =>
    reportingTransactions
      .filter((transaction) => {
        const transactionDate = ledgerDateToDate(transactionLedgerDate(transaction));
        if (getYear(transactionDate) !== year) return false;
        if (transaction.type !== "expense") return false;

        const categoryMatches = transaction.categoryId
          ? categoryIds.includes(transaction.categoryId)
          : categoryNames.includes(
              normalizeCategoryName(transaction.category),
            );
        if (!categoryMatches) return false;

        if (budget.period === "monthly") {
          return transactionDate.getMonth() ===
            (budget.month === undefined ? currentDate.getMonth() : budget.month - 1);
        }
        return budget.period === "yearly";
      })
      .reduce(
        (sum, transaction) => sum + financialTransactionAmount(transaction),
        0,
      );

  const viewAllocations = viewBasis
    ? aggregateBudgetsForView(relevantBudgets, viewBasis, forDate.getMonth() + 1)
    : relevantBudgets.map((budget) => ({
      budget,
      amountMinor: moneyMinor(budget),
      sourceBudgetIds: [budget.id],
      conflict: false,
    }));
  const comparisonAllocations = viewBasis
    ? aggregateBudgetsForView(comparisonBudgets.filter((budget) => budget.year === comparisonYear), viewBasis, forDate.getMonth() + 1)
    : comparisonBudgets.map((budget) => ({
      budget,
      amountMinor: moneyMinor(budget),
      sourceBudgetIds: [budget.id],
      conflict: false,
    }));

  return viewAllocations.map(({ budget, amountMinor, sourceBudgetIds, conflict }) => {
    const budgetAmount = minorToMajor(amountMinor);
    const categoryResult = findCategoryWithPathById(
      budget.categoryId,
      categories,
    );
    const categoryName = categoryResult
      ? categoryResult.path.map((category) => category.name).join(" > ")
      : "Unknown Category";
    const subtree = categoryResult
      ? getCategorySubtreeIdsAndNames(categoryResult.category)
      : { ids: [], names: [] };
    const spent = calculateSpending(
      budget,
      subtree.ids,
      subtree.names,
      forDate,
      reportYear,
    );
    const remaining = budgetAmount - spent;
    const progress = budgetAmount > 0 ? (spent / budgetAmount) * 100 : 0;

    let deltas: BudgetDetails["deltas"] = null;
    if (comparisonYear && comparisonBudgets.length > 0) {
      const comparisonAllocation = comparisonAllocations.find(
        (candidate) => candidate.budget.categoryId === budget.categoryId,
      );
      if (comparisonAllocation) {
        const comparisonBudget = comparisonAllocation.budget;
        const comparisonDate = new Date(
          comparisonYear,
          forDate.getMonth(),
          1,
        );
        const comparisonSpent = calculateSpending(
          comparisonBudget,
          subtree.ids,
          subtree.names,
          comparisonDate,
          comparisonYear,
        );
        deltas = {
          amount: budgetAmount - minorToMajor(comparisonAllocation.amountMinor),
          spent: spent - comparisonSpent,
          remaining:
            remaining - (minorToMajor(comparisonAllocation.amountMinor) - comparisonSpent),
        };
      }
    }

    return {
      ...budget,
      amount: budgetAmount,
      amountMinor,
      ...(viewBasis ? { allocationBasis: viewBasis, sourceBudgetIds, allocationConflict: conflict } : {}),
      categoryName,
      spent,
      remaining,
      progress,
      deltas,
    };
  });
}
