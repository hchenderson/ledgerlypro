import {
  addDays,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfDay,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  format,
  getDaysInMonth,
  isAfter,
  max,
  min,
  startOfDay,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
  subDays,
  subMonths,
  subQuarters,
  subYears,
} from "date-fns";

import {
  calculateAccountBalanceAsOf,
  calculateAccountBalanceBefore,
  isRecurringExpectationTransaction,
  transactionBalanceDelta,
} from "@/lib/accounts";
import {
  findCategoryWithPathById,
  getCategorySubtreeIdsAndNames,
  normalizeCategoryName,
} from "@/lib/category-tree";
import { financialCategoryPathKeys } from "@/lib/financial-category";
import { buildFinancialCategoryBreakdown } from "@/lib/financial-category-breakdown";
import {
  parseTransactionDate,
  financialTransactionAmount,
  isRefundReportingLine,
  type FinancialDateRange,
} from "@/lib/financial-summary";
import type { Account, Budget, Category, Transaction } from "@/types";
import {
  expandTransactionsForReporting,
  sourceTransactionId,
} from "@/lib/transaction-allocations";
import { ledgerDateToDate, transactionLedgerDate } from "@/lib/ledger-date";
import { aggregateBudgetsForView, budgetAnnualMinor, budgetMonthlyMinor } from "@/lib/budget-calculations";
import { calculateHierarchicalBudgetRollup } from "@/lib/hierarchical-budget";
import { minorToMajor } from "@/lib/money";

export type ReportComparisonMode =
  | "none"
  | "previous-period"
  | "previous-month"
  | "previous-quarter"
  | "previous-year"
  | "custom";

export type ReportGranularity = "day" | "week" | "month" | "quarter";

export type ReportSectionId =
  | "summary"
  | "cash-flow"
  | "category-breakdown"
  | "category-movement"
  | "insights"
  | "budgets"
  | "balances"
  | "transfers"
  | "goals"
  | "envelopes"
  | "transactions";

export type ReportMetricId =
  | "income"
  | "expenses"
  | "net"
  | "savings-rate"
  | "transaction-count"
  | "average-transaction"
  | "average-monthly-net"
  | "largest-expense"
  | "largest-income"
  | "ending-balance"
  | "budget-variance";

/** The order a new report is read in. Saved views keep the order they were saved with. */
export const DEFAULT_REPORT_SECTIONS: ReportSectionId[] = [
  "summary",
  "insights",
  "category-breakdown",
  "cash-flow",
  "budgets",
  "balances",
  "transfers",
  "goals",
  "envelopes",
  "transactions",
  "category-movement",
];

/** Income and expenses already show the comparison, so the ranked list of changes is opt-in. */
export const DEFAULT_VISIBLE_REPORT_SECTIONS = DEFAULT_REPORT_SECTIONS.filter(
  (section) => section !== "category-movement",
);

export const DEFAULT_REPORT_METRICS: ReportMetricId[] = [
  "income",
  "expenses",
  "net",
  "savings-rate",
  "transaction-count",
  "average-transaction",
  "average-monthly-net",
  "ending-balance",
];

export interface ReportFilterConfiguration {
  accountIds: string[];
  transactionTypes: ("income" | "expense")[];
  includedCategoryKeys: string[];
  excludedCategoryKeys: string[];
  includePending: boolean;
  includeTransfers: boolean;
}

export interface ReportPeriodPoint {
  key: string;
  name: string;
  income: number;
  expense: number;
  net: number;
}

export interface ReportCategoryTotal {
  key?: string;
  category: string;
  categoryId?: string | null;
  status?: "resolved" | "uncategorized" | "unresolved";
  amount: number;
  share: number;
}

export interface ReportCategoryMovement {
  category: string;
  current: number;
  comparison: number;
  change: number;
  percentChange: number | null;
}

export interface ReportSummary {
  income: number;
  expenses: number;
  net: number;
  savingsRate: number;
  transactionCount: number;
  averageTransaction: number;
  averageMonthlyNet: number;
  largestExpense: Transaction | null;
  largestIncome: Transaction | null;
}

export interface ReportAccountBalanceRow {
  accountId: string;
  accountName: string;
  startingBalance: number;
  endingBalance: number;
  change: number;
}

export interface ReportBalanceSummary {
  startingBalance: number;
  endingBalance: number;
  change: number;
  lowestBalance: number;
  highestBalance: number;
  averageDailyBalance: number;
  accounts: ReportAccountBalanceRow[];
  daily: { date: string; balance: number }[];
}

export interface ReportTransferAccountRow {
  accountId: string;
  accountName: string;
  transfersIn: number;
  transfersOut: number;
  net: number;
}

export interface ReportTransferSummary {
  transfersIn: number;
  transfersOut: number;
  totalMoved: number;
  net: number;
  count: number;
  byAccount: ReportTransferAccountRow[];
}

export interface ReportBudgetRow {
  budgetId: string;
  categoryName: string;
  budget: number;
  actual: number;
  /** Full subtree spend for drill-down. Aggregate totals use `actual` only. */
  subtreeActual?: number;
  remaining: number;
  percentUsed: number;
  projected: number;
  isUnbudgeted?: boolean;
}

export interface ReportBudgetSummary {
  budget: number;
  actual: number;
  remaining: number;
  percentUsed: number;
  rows: ReportBudgetRow[];
}

export type HierarchicalReportBudgetRow = ReportBudgetRow & {
  depth: number;
  hasChildren: boolean;
  /** The full category path. `categoryName` is only the last part of it. */
  path: string;
  parentKey?: string;
  calculatedParent?: boolean;
};

/** Builds a display tree without changing the consolidated budget totals. */
export function buildHierarchicalReportBudgetRows(
  rows: ReportBudgetRow[],
): HierarchicalReportBudgetRow[] {
  type Node = { key: string; name: string; depth: number; parentKey?: string; direct?: ReportBudgetRow; children: Node[] };
  const roots: Node[] = [];
  const byKey = new Map<string, Node>();
  for (const row of rows.filter((item) => !item.isUnbudgeted)) {
    const parts = row.categoryName.split(" > ").filter(Boolean);
    let parent: Node | undefined;
    parts.forEach((name, index) => {
      const key = parts.slice(0, index + 1).join(" > ");
      let node = byKey.get(key);
      if (!node) {
        node = { key, name, depth: index, parentKey: parent?.key, children: [] };
        byKey.set(key, node);
        if (parent) parent.children.push(node); else roots.push(node);
      }
      parent = node;
    });
    if (parent) parent.direct = row;
  }
  const flatten = (node: Node): HierarchicalReportBudgetRow[] => {
    const direct = node.direct;
    const childRows = node.children.flatMap(flatten);
    // Only the lines directly below: theirs already include everything under them.
    const directChildren = childRows.filter((row) => row.parentKey === node.key);
    const childBudget = directChildren.reduce((sum, row) => sum + row.budget, 0);
    const childActual = directChildren.reduce((sum, row) => sum + row.actual, 0);
    const budget = direct?.budget ?? childBudget;
    const actual = direct?.subtreeActual ?? direct?.actual ?? childActual;
    const row: HierarchicalReportBudgetRow = {
      budgetId: direct?.budgetId ?? `calculated:${node.key}`,
      categoryName: node.name,
      budget,
      actual,
      subtreeActual: direct?.subtreeActual ?? actual,
      remaining: budget - actual,
      percentUsed: budget > 0 ? (actual / budget) * 100 : 0,
      // A budget's own projection covers only the spending no line below it took.
      projected: (direct?.projected ?? 0) + directChildren.reduce((sum, item) => sum + item.projected, 0),
      path: node.key,
      depth: node.depth,
      hasChildren: node.children.length > 0,
      parentKey: node.parentKey,
      calculatedParent: !direct,
    };
    return [row, ...childRows];
  };
  const result = roots.flatMap(flatten);
  const unbudgeted = rows.find((row) => row.isUnbudgeted);
  return unbudgeted ? [...result, { ...unbudgeted, path: unbudgeted.categoryName, depth: 0, hasChildren: false }] : result;
}

export interface ReportAnalytics {
  transactions: Transaction[];
  financialTransactions: Transaction[];
  summary: ReportSummary;
  periods: ReportPeriodPoint[];
  incomeCategories: ReportCategoryTotal[];
  expenseCategories: ReportCategoryTotal[];
  transfers: ReportTransferSummary;
}

function isIncludedPostingStatus(
  transaction: Transaction,
  includePending: boolean,
) {
  if (transaction.providerRemovedAt || transaction.postingStatus === "removed") {
    return false;
  }
  return includePending || transaction.postingStatus !== "pending";
}

function dateWithinRange(date: Date, range: FinancialDateRange) {
  return (
    date.getTime() >= startOfDay(range.from).getTime() &&
    date.getTime() <= endOfDay(range.to).getTime()
  );
}

export function filterReportTransactions(
  transactions: Transaction[],
  range: FinancialDateRange,
  filters: ReportFilterConfiguration,
  categories: Category[],
  defaultAccountId?: string | null,
): Transaction[] {
  const accounts = new Set(filters.accountIds);
  const included = new Set(filters.includedCategoryKeys);
  const excluded = new Set(filters.excludedCategoryKeys);

  return expandTransactionsForReporting(transactions).filter((transaction) => {
    const date = parseTransactionDate(transaction.date);
    if (!date || !dateWithinRange(date, range)) return false;
    if (!isIncludedPostingStatus(transaction, filters.includePending)) {
      return false;
    }
    if (isRecurringExpectationTransaction(transaction)) return false;
    if (transaction.possibleTransfer) return false;
    const accountId = transaction.accountId ?? defaultAccountId ?? "";
    if (accounts.size > 0 && !accounts.has(accountId)) return false;
    if (transaction.type === "transfer") return filters.includeTransfers;
    if (!filters.transactionTypes.includes(transaction.type)) return false;

    const categoryKeys = financialCategoryPathKeys(transaction, categories);
    if (categoryKeys.some((categoryKey) => excluded.has(categoryKey))) {
      return false;
    }
    if (
      included.size > 0 &&
      !categoryKeys.some((categoryKey) => included.has(categoryKey))
    ) {
      return false;
    }
    return true;
  });
}

function periodBoundary(date: Date, granularity: ReportGranularity) {
  if (granularity === "day") return startOfDay(date);
  if (granularity === "week") return startOfWeek(date, { weekStartsOn: 1 });
  if (granularity === "quarter") return startOfQuarter(date);
  return startOfMonth(date);
}

function periodLabel(date: Date, granularity: ReportGranularity) {
  if (granularity === "day") return format(date, "MMM d");
  if (granularity === "week") return `Week of ${format(date, "MMM d")}`;
  if (granularity === "quarter") return `Q${Math.floor(date.getMonth() / 3) + 1} ${format(date, "yy")}`;
  return format(date, "MMM yy");
}

function categoryTotals(
  transactions: Transaction[],
  type: "income" | "expense",
  categories: Category[],
): ReportCategoryTotal[] {
  return buildFinancialCategoryBreakdown(
    transactions,
    type,
    categories,
    "root",
  ).map((row) => ({
    key: row.key,
    category: row.label,
    categoryId: row.categoryId,
    status: row.status,
    amount: row.amount,
    share: row.share,
  }));
}

function summarizeReportTransactions(
  financialTransactions: Transaction[],
  range: FinancialDateRange,
): ReportSummary {
  let income = 0;
  let expenses = 0;
  let largestExpense: Transaction | null = null;
  let largestIncome: Transaction | null = null;
  for (const transaction of financialTransactions) {
    const amount = financialTransactionAmount(transaction);
    if (transaction.type === "income") {
      income += amount;
      if (!largestIncome || amount > financialTransactionAmount(largestIncome)) {
        largestIncome = transaction;
      }
    } else if (transaction.type === "expense") {
      expenses += amount;
      if (!largestExpense || amount > financialTransactionAmount(largestExpense)) {
        largestExpense = transaction;
      }
    }
  }
  const transactionCount = new Set(
    financialTransactions.map(sourceTransactionId),
  ).size;
  const net = income - expenses;
  const monthCount = Math.max(
    1,
    (range.to.getFullYear() - range.from.getFullYear()) * 12 +
      range.to.getMonth() -
      range.from.getMonth() +
      1,
  );
  return {
    income,
    expenses,
    net,
    savingsRate: income > 0 ? (net / income) * 100 : 0,
    transactionCount,
    averageTransaction:
      transactionCount > 0 ? (income + expenses) / transactionCount : 0,
    averageMonthlyNet: net / monthCount,
    largestExpense,
    largestIncome,
  };
}

export function computeReportAnalytics(
  transactions: Transaction[],
  range: FinancialDateRange,
  filters: ReportFilterConfiguration,
  categories: Category[],
  accounts: Account[],
  granularity: ReportGranularity,
  defaultAccountId?: string | null,
): ReportAnalytics {
  const filtered = filterReportTransactions(
    transactions,
    range,
    filters,
    categories,
    defaultAccountId,
  );
  const financialTransactions = filtered.filter(
    (transaction) =>
      transaction.type === "income" || transaction.type === "expense",
  );
  const periodMap = new Map<string, ReportPeriodPoint>();
  for (const transaction of financialTransactions) {
    const date = parseTransactionDate(transaction.date);
    if (!date) continue;
    const boundary = periodBoundary(date, granularity);
    const key = boundary.toISOString();
    const point = periodMap.get(key) ?? {
      key,
      name: periodLabel(boundary, granularity),
      income: 0,
      expense: 0,
      net: 0,
    };
    const amount = financialTransactionAmount(transaction);
    if (transaction.type === "income") point.income += amount;
    else point.expense += amount;
    point.net = point.income - point.expense;
    periodMap.set(key, point);
  }

  const transferRows = new Map<string, ReportTransferAccountRow>();
  let transfersIn = 0;
  let transfersOut = 0;
  const transferGroups = new Map<string, number>();
  for (const transaction of filtered) {
    if (transaction.type !== "transfer") continue;
    const amount = financialTransactionAmount(transaction);
    const accountId = transaction.accountId ?? defaultAccountId ?? "";
    const accountName =
      accounts.find((account) => account.id === accountId)?.name ??
      "Primary Account";
    const row = transferRows.get(accountId) ?? {
      accountId,
      accountName,
      transfersIn: 0,
      transfersOut: 0,
      net: 0,
    };
    if (transaction.transferDirection === "in") {
      transfersIn += amount;
      row.transfersIn += amount;
    } else {
      transfersOut += amount;
      row.transfersOut += amount;
    }
    row.net = row.transfersIn - row.transfersOut;
    transferRows.set(accountId, row);
    const transferKey = transaction.transferId ?? transaction.id;
    transferGroups.set(
      transferKey,
      Math.max(transferGroups.get(transferKey) ?? 0, amount),
    );
  }

  return {
    transactions: filtered,
    financialTransactions,
    summary: summarizeReportTransactions(financialTransactions, range),
    periods: [...periodMap.values()].sort((a, b) => a.key.localeCompare(b.key)),
    incomeCategories: categoryTotals(financialTransactions, "income", categories),
    expenseCategories: categoryTotals(financialTransactions, "expense", categories),
    transfers: {
      transfersIn,
      transfersOut,
      totalMoved: [...transferGroups.values()].reduce(
        (sum, amount) => sum + amount,
        0,
      ),
      net: transfersIn - transfersOut,
      count: transferGroups.size,
      byAccount: [...transferRows.values()].sort(
        (a, b) => b.transfersIn + b.transfersOut - a.transfersIn - a.transfersOut,
      ),
    },
  };
}

/** Adds the periods with no activity, so a chart's time axis is evenly spaced. */
export function fillReportPeriods(
  periods: ReportPeriodPoint[],
  range: FinancialDateRange,
  granularity: ReportGranularity,
): ReportPeriodPoint[] {
  const byKey = new Map(periods.map((point) => [point.key, point]));
  for (const day of eachDayOfInterval({ start: startOfDay(range.from), end: startOfDay(range.to) })) {
    const boundary = periodBoundary(day, granularity);
    const key = boundary.toISOString();
    if (!byKey.has(key)) byKey.set(key, { key, name: periodLabel(boundary, granularity), income: 0, expense: 0, net: 0 });
  }
  return [...byKey.values()].sort((left, right) => left.key.localeCompare(right.key));
}

export function buildReportComparisonRange(
  primary: FinancialDateRange,
  mode: ReportComparisonMode,
  custom?: FinancialDateRange,
): FinancialDateRange | null {
  if (mode === "none") return null;
  if (mode === "custom") return custom ?? null;
  if (mode === "previous-month") {
    const date = subMonths(primary.from, 1);
    return { from: startOfMonth(date), to: endOfMonth(date) };
  }
  if (mode === "previous-quarter") {
    const date = subQuarters(primary.from, 1);
    return { from: startOfQuarter(date), to: endOfQuarter(date) };
  }
  if (mode === "previous-year") {
    return { from: subYears(primary.from, 1), to: subYears(primary.to, 1) };
  }
  const days = differenceInCalendarDays(primary.to, primary.from) + 1;
  const to = subDays(startOfDay(primary.from), 1);
  return { from: subDays(to, days - 1), to: endOfDay(to) };
}

function percentChange(current: number, comparison: number): number | null {
  if (comparison === 0) return current === 0 ? 0 : null;
  return ((current - comparison) / Math.abs(comparison)) * 100;
}

export function computeCategoryMovement(
  current: ReportCategoryTotal[],
  comparison: ReportCategoryTotal[],
): ReportCategoryMovement[] {
  const currentMap = new Map(current.map((item) => [item.key ?? item.category, item]));
  const comparisonMap = new Map(
    comparison.map((item) => [item.key ?? item.category, item]),
  );
  return [...new Set([...currentMap.keys(), ...comparisonMap.keys()])]
    .map((key) => {
      const currentItem = currentMap.get(key);
      const comparisonItem = comparisonMap.get(key);
      const currentAmount = currentItem?.amount ?? 0;
      const comparisonAmount = comparisonItem?.amount ?? 0;
      return {
        category: currentItem?.category ?? comparisonItem?.category ?? key,
        current: currentAmount,
        comparison: comparisonAmount,
        change: currentAmount - comparisonAmount,
        percentChange: percentChange(currentAmount, comparisonAmount),
      };
    })
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
}

/** Account effect of a report line, which may be a refund typed as an expense. */
function reportLineBalanceDelta(transaction: Transaction): number {
  const delta = transactionBalanceDelta(transaction);
  return isRefundReportingLine(transaction) ? -delta : delta;
}

export function computeReportBalances(
  allTransactions: Transaction[],
  accounts: Account[],
  range: FinancialDateRange,
  selectedAccountIds: string[],
  reportTransactions?: Transaction[],
): ReportBalanceSummary {
  const selected =
    selectedAccountIds.length > 0
      ? accounts.filter((account) => selectedAccountIds.includes(account.id))
      : accounts;
  const startingBalance = selected.reduce(
    (sum, account) =>
      sum + calculateAccountBalanceBefore(account, allTransactions, startOfDay(range.from)),
    0,
  );
  const scopedTransactions = reportTransactions ?? allTransactions;
  const includedAccountIds = new Set(selected.map((account) => account.id));
  const defaultAccountId = accounts.find((account) => account.isDefault)?.id;
  const scopedDeltasByAccount = new Map<string, number>();
  for (const transaction of scopedTransactions) {
    const date = parseTransactionDate(transaction.date);
    if (!date || !dateWithinRange(date, range)) continue;
    const accountId = transaction.accountId ?? defaultAccountId;
    if (!accountId || !includedAccountIds.has(accountId)) continue;
    scopedDeltasByAccount.set(
      accountId,
      (scopedDeltasByAccount.get(accountId) ?? 0) +
        reportLineBalanceDelta(transaction),
    );
  }
  const accountsSummary = selected.map((account) => {
    const start = calculateAccountBalanceBefore(
      account,
      allTransactions,
      startOfDay(range.from),
    );
    const end = reportTransactions
      ? start + (scopedDeltasByAccount.get(account.id) ?? 0)
      : calculateAccountBalanceAsOf(account, allTransactions, range.to);
    return {
      accountId: account.id,
      accountName: account.name,
      startingBalance: start,
      endingBalance: end,
      change: end - start,
    };
  });
  const endingBalance = accountsSummary.reduce(
    (sum, accountSummary) => sum + accountSummary.endingBalance,
    0,
  );
  const deltasByDay = new Map<string, number>();
  for (const transaction of scopedTransactions) {
    const date = parseTransactionDate(transaction.date);
    if (!date || !dateWithinRange(date, range)) continue;
    const accountId = transaction.accountId ?? defaultAccountId;
    if (!accountId || !includedAccountIds.has(accountId)) continue;
    const key = format(date, "yyyy-MM-dd");
    deltasByDay.set(
      key,
      (deltasByDay.get(key) ?? 0) + reportLineBalanceDelta(transaction),
    );
  }
  let running = startingBalance;
  const daily = eachDayOfInterval({
    start: startOfDay(range.from),
    end: startOfDay(range.to),
  }).map((date) => {
    const key = format(date, "yyyy-MM-dd");
    running += deltasByDay.get(key) ?? 0;
    return { date: key, balance: running };
  });
  const values = daily.map((point) => point.balance);
  return {
    startingBalance,
    endingBalance,
    change: endingBalance - startingBalance,
    lowestBalance: values.length ? Math.min(...values) : endingBalance,
    highestBalance: values.length ? Math.max(...values) : endingBalance,
    averageDailyBalance: values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : endingBalance,
    accounts: accountsSummary,
    daily,
  };
}

function overlapRange(
  left: FinancialDateRange,
  right: FinancialDateRange,
): FinancialDateRange | null {
  const from = max([startOfDay(left.from), startOfDay(right.from)]);
  const to = min([endOfDay(left.to), endOfDay(right.to)]);
  return isAfter(from, to) ? null : { from, to };
}

function proratedBudgetAmount(budget: Budget, range: FinancialDateRange) {
  const yearRange = {
    from: startOfYear(new Date(budget.year, 0, 1)),
    to: endOfYear(new Date(budget.year, 0, 1)),
  };
  const overlap = overlapRange(range, yearRange);
  if (!overlap) return 0;
  let amount = 0;
  let cursor = startOfMonth(overlap.from);
  while (!isAfter(cursor, overlap.to)) {
    const monthOverlap = overlapRange(overlap, {
      from: startOfMonth(cursor),
      to: endOfMonth(cursor),
    });
    if (monthOverlap) {
      if (budget.period === "monthly" && budget.month !== undefined && cursor.getMonth() + 1 !== budget.month) {
        cursor = startOfMonth(addDays(endOfMonth(cursor), 1));
        continue;
      }
      const monthlyMinor = budgetMonthlyMinor(budget, cursor.getMonth() + 1);
      amount += minorToMajor(monthlyMinor) *
        ((differenceInCalendarDays(monthOverlap.to, monthOverlap.from) + 1) /
          getDaysInMonth(cursor));
    }
    cursor = startOfMonth(addDays(endOfMonth(cursor), 1));
  }
  // A complete calendar year must reconcile exactly to the authoritative
  // annual cents, rather than to twelve independently rounded fractions.
  if (budget.period === "yearly"
    && overlap.from.getTime() === yearRange.from.getTime()
    && overlap.to.getTime() === yearRange.to.getTime()) {
    return minorToMajor(budgetAnnualMinor(budget));
  }
  return amount;
}

export function computeReportBudgets(
  budgets: Budget[],
  categories: Category[],
  reportTransactions: Transaction[],
  range: FinancialDateRange,
  filters?: Pick<
    ReportFilterConfiguration,
    "includedCategoryKeys" | "excludedCategoryKeys" | "transactionTypes"
  >,
): ReportBudgetSummary {
  const expenseTransactions = reportTransactions.filter(
    (transaction) => transaction.type === "expense",
  );
  const elapsedDays = Math.max(1, differenceInCalendarDays(min([new Date(), range.to]), range.from) + 1);
  const totalDays = Math.max(1, differenceInCalendarDays(range.to, range.from) + 1);
  const includedCategoryKeys = new Set(filters?.includedCategoryKeys ?? []);
  const excludedCategoryKeys = new Set(filters?.excludedCategoryKeys ?? []);
  const expensesIncluded = filters?.transactionTypes.includes("expense") ?? true;
  const isFullCalendarYear = range.from.getFullYear() === range.to.getFullYear()
    && range.from.getMonth() === 0
    && range.from.getDate() === 1
    && range.to.getMonth() === 11
    && range.to.getDate() === 31;
  const isSingleCalendarMonth = range.from.getFullYear() === range.to.getFullYear()
    && range.from.getMonth() === range.to.getMonth();
  const resolvedBudgets = isFullCalendarYear
    ? aggregateBudgetsForView(budgets.filter((budget) => budget.year === range.from.getFullYear()), "yearly", 1).map((allocation) => allocation.budget)
    : isSingleCalendarMonth
      ? aggregateBudgetsForView(budgets.filter((budget) => budget.year === range.from.getFullYear()), "monthly", range.from.getMonth() + 1).map((allocation) => allocation.budget)
      : budgets;
  const applicableBudgets = resolvedBudgets
    .map((budget) => {
      if (!expensesIncluded) return null;
      const budgetAmount = proratedBudgetAmount(budget, range);
      if (budgetAmount <= 0) return null;
      const categoryResult = findCategoryWithPathById(
        budget.categoryId,
        categories,
      );
      const categoryPathKeys = categoryResult
        ? categoryResult.path.map((category) => `expense:${category.id}`)
        : [`expense:${budget.categoryId}`];
      const categorySubtreeKeys = categoryResult
        ? getCategorySubtreeIdsAndNames(categoryResult.category).ids.map(
            (categoryId) => `expense:${categoryId}`,
          )
        : categoryPathKeys;
      if (
        categoryPathKeys.some((categoryKey) =>
          excludedCategoryKeys.has(categoryKey),
        )
      ) {
        return null;
      }
      if (
        includedCategoryKeys.size > 0 &&
        !categoryPathKeys.some((categoryKey) =>
          includedCategoryKeys.has(categoryKey),
        ) &&
        !categorySubtreeKeys.some((categoryKey) =>
          includedCategoryKeys.has(categoryKey),
        )
      ) {
        return null;
      }
      const subtree = categoryResult
        ? getCategorySubtreeIdsAndNames(categoryResult.category)
        : { ids: [budget.categoryId], names: [] };
      const categoryName = categoryResult
        ? categoryResult.path.map((category) => category.name).join(" > ")
        : "Unknown category";
      return {
        budget,
        categoryName,
        budgetAmount,
        categoryDepth: categoryResult?.path.length ?? 0,
        subtreeIds: new Set(subtree.ids),
        subtreeNames: new Set(
          subtree.names.map((name) =>
            normalizeCategoryName(name).toLocaleLowerCase(),
          ),
        ),
      };
    })
    .filter((budget): budget is NonNullable<typeof budget> => budget !== null);

  const actualByBudgetId = new Map<string, number>();
  let unbudgetedActual = 0;
  for (const transaction of expenseTransactions) {
    const matchingBudget = applicableBudgets
      .filter((budget) => {
        const transactionDate = ledgerDateToDate(transactionLedgerDate(transaction));
        if (budget.budget.period === "monthly" && budget.budget.month !== undefined
          && transactionDate.getMonth() + 1 !== budget.budget.month) return false;
        return transaction.categoryId
          ? budget.subtreeIds.has(transaction.categoryId)
          : budget.subtreeNames.has(
              normalizeCategoryName(transaction.category).toLocaleLowerCase(),
            );
      })
      .sort((a, b) => b.categoryDepth - a.categoryDepth)[0];
    const amount = financialTransactionAmount(transaction);
    if (!matchingBudget) {
      unbudgetedActual += amount;
      continue;
    }
    actualByBudgetId.set(
      matchingBudget.budget.id,
      (actualByBudgetId.get(matchingBudget.budget.id) ?? 0) + amount,
    );
  }

  const rows: ReportBudgetRow[] = applicableBudgets
    .map(({ budget, budgetAmount, categoryName, subtreeIds, subtreeNames }) => {
      const actual = actualByBudgetId.get(budget.id) ?? 0;
      const subtreeActual = expenseTransactions.reduce((sum, transaction) => {
        const matches = transaction.categoryId
          ? subtreeIds.has(transaction.categoryId)
          : subtreeNames.has(
              normalizeCategoryName(transaction.category).toLocaleLowerCase(),
            );
        return matches ? sum + financialTransactionAmount(transaction) : sum;
      }, 0);
      return {
        budgetId: budget.id,
        categoryName,
        budget: budgetAmount,
        actual,
        subtreeActual,
        remaining: budgetAmount - actual,
        percentUsed: budgetAmount > 0 ? (actual / budgetAmount) * 100 : 0,
        projected:
          elapsedDays < totalDays
            ? (actual / elapsedDays) * totalDays
            : actual,
      };
    });
  if (unbudgetedActual > 0) {
    rows.push({
      budgetId: "report-unbudgeted-expenses",
      categoryName: "Unbudgeted expenses",
      budget: 0,
      actual: unbudgetedActual,
      remaining: -unbudgetedActual,
      percentUsed: 100,
      projected:
        elapsedDays < totalDays
          ? (unbudgetedActual / elapsedDays) * totalDays
          : unbudgetedActual,
      isUnbudgeted: true,
    });
  }
  rows.sort((a, b) => b.percentUsed - a.percentUsed);
  const hierarchyBudgetCategories = new Set(applicableBudgets.map(({ budget }) => budget.categoryId));
  const hierarchyBudgets = budgets.filter((budget) => hierarchyBudgetCategories.has(budget.categoryId));
  let hierarchicalBudgetMinor = 0;
  let monthCursor = startOfMonth(range.from);
  while (!isAfter(monthCursor, range.to)) {
    const monthStart = max([startOfMonth(monthCursor), startOfDay(range.from)]);
    const monthEnd = min([endOfMonth(monthCursor), endOfDay(range.to)]);
    if (!isAfter(monthStart, monthEnd)) {
      const monthlyRollup = calculateHierarchicalBudgetRollup({
        budgets: hierarchyBudgets,
        categories,
        year: monthCursor.getFullYear(),
        basis: "monthly",
        month: monthCursor.getMonth() + 1,
      });
      const daysInRange = differenceInCalendarDays(monthEnd, monthStart) + 1;
      hierarchicalBudgetMinor += Math.round(
        monthlyRollup.consolidatedAllocationMinor * (daysInRange / getDaysInMonth(monthCursor)),
      );
    }
    monthCursor = startOfMonth(addDays(endOfMonth(monthCursor), 1));
  }
  const budget = minorToMajor(hierarchicalBudgetMinor);
  const actual = expenseTransactions.reduce(
    (sum, transaction) => sum + financialTransactionAmount(transaction),
    0,
  );
  return {
    budget,
    actual,
    remaining: budget - actual,
    percentUsed: budget > 0 ? (actual / budget) * 100 : 0,
    rows,
  };
}

export function buildReportInsights(
  current: ReportAnalytics,
  comparison: ReportAnalytics | null,
  expenseMovement: ReportCategoryMovement[],
  budgets: ReportBudgetSummary,
): string[] {
  const insights: string[] = [];
  if (comparison) {
    const netChange = current.summary.net - comparison.summary.net;
    insights.push(
      `Net cash flow was ${Math.abs(netChange).toLocaleString("en-US", { style: "currency", currency: "USD" })} ${netChange >= 0 ? "more" : "less"} than in the comparison period.`,
    );
    const expenseChange = percentChange(
      current.summary.expenses,
      comparison.summary.expenses,
    );
    if (expenseChange !== null) {
      insights.push(
        Math.abs(expenseChange) < 0.05
          ? "Expenses were about the same."
          : `Expenses ${expenseChange <= 0 ? "fell" : "rose"} ${Math.abs(expenseChange).toFixed(1)}%.`,
      );
    }
    const mover = expenseMovement[0];
    if (mover) {
      insights.push(
        `The biggest change in spending was ${mover.category}, ${mover.change >= 0 ? "up" : "down"} ${Math.abs(mover.change).toLocaleString("en-US", { style: "currency", currency: "USD" })}.`,
      );
    }
  }
  if (current.summary.income > 0) {
    insights.push(
      current.summary.net >= 0
        ? `After expenses, ${current.summary.savingsRate.toFixed(1)}% of income was left.`
        : "Expenses were more than income.",
    );
  }
  const overBudget = budgets.rows.filter((row) => !row.isUnbudgeted && row.actual > row.budget);
  if (overBudget.length > 0) {
    insights.push(
      `${overBudget.length} ${overBudget.length === 1 ? "budget is" : "budgets are"} over for this period.`,
    );
  }
  return insights.slice(0, 5);
}
