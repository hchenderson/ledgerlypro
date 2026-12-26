import {
  calculateAccountBalanceAsOf,
  transactionBalanceDelta,
} from "@/lib/accounts";
import type { BudgetTableRow } from "@/lib/budget-table";
import { isTransactionReviewable } from "@/lib/categorization";
import {
  computeDashboardAnalytics,
  type DashboardCategoryFilters,
} from "@/lib/dashboard-analytics";
import { financialCategoryPathKeys } from "@/lib/financial-category";
import {
  financialReportingTransactions,
  financialTransactionAmount,
} from "@/lib/financial-summary";
import { formatWholeMoney } from "@/lib/format-money";
import { transactionLedgerDate } from "@/lib/ledger-date";
import { minorToMajor } from "@/lib/money";
import { allocationsAreComplete } from "@/lib/transaction-allocations";
import type { Account, Category, Transaction } from "@/types";

const pad = (value: number) => String(value).padStart(2, "0");
const dayKey = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;
const daysInMonth = (year: number, month: number) => new Date(year, month, 0).getDate();
const monthName = (year: number, month: number, style: "long" | "short") =>
  new Date(year, month - 1, 1).toLocaleString("en-US", { month: style });

function safeLedgerDate(transaction: Transaction): string | null {
  try {
    return transactionLedgerDate(transaction);
  } catch {
    return null;
  }
}

function between(transactions: Transaction[], from: string, to: string) {
  return transactions.filter((transaction) => {
    const date = safeLedgerDate(transaction);
    return date !== null && date >= from && date <= to;
  });
}

export interface CashPosition {
  accounts: Array<{ id: string; name: string; balance: number; isLiability: boolean }>;
  /** Money in checking, savings, cash and other asset accounts. */
  cashOnHand: number;
  /** Cash on hand less what is owed on credit cards. */
  afterCards: number;
  hasLiabilities: boolean;
  /** Entries whose account no longer exists, shown so the total still adds up. */
  unassigned: number;
}

/** Uses the same balance calculation as the Accounts page, so the two agree. */
export function buildCashPosition(
  accounts: Account[],
  transactions: Transaction[],
  selectedAccountIds: string[],
  asOf: string,
): CashPosition {
  const all = selectedAccountIds.length === 0;
  const rows = accounts
    .filter((account) => all || selectedAccountIds.includes(account.id))
    .map((account) => ({
      account,
      balance: calculateAccountBalanceAsOf(account, transactions, asOf),
    }))
    .filter(({ account, balance }) => !account.isArchived || Math.abs(balance) >= 0.005);

  // Cash first, largest balance first; what is owed comes last.
  rows.sort(
    (left, right) =>
      Number(left.account.classification === "liability") -
        Number(right.account.classification === "liability") || right.balance - left.balance,
  );

  const known = new Set(accounts.map((account) => account.id));
  const hasDefault = accounts.some((account) => account.isDefault);
  const unassigned = all
    ? transactions
        .filter((transaction) => {
          const date = safeLedgerDate(transaction);
          if (!date || date > asOf) return false;
          return transaction.accountId ? !known.has(transaction.accountId) : !hasDefault;
        })
        .reduce((total, transaction) => total + transactionBalanceDelta(transaction), 0)
    : 0;

  const sum = (values: number[]) =>
    minorToMajor(values.reduce((total, value) => total + Math.round(value * 100), 0));
  const assets = rows.filter(({ account }) => account.classification !== "liability");
  return {
    accounts: rows.map(({ account, balance }) => ({
      id: account.id,
      name: account.name,
      balance,
      isLiability: account.classification === "liability",
    })),
    cashOnHand: sum([...assets.map(({ balance }) => balance), unassigned]),
    afterCards: sum([...rows.map(({ balance }) => balance), unassigned]),
    hasLiabilities: assets.length < rows.length,
    unassigned: sum([unassigned]),
  };
}

export interface PeriodTotals {
  income: number;
  expenses: number;
  net: number;
}

function periodTotals(
  transactions: Transaction[],
  from: string,
  to: string,
  categories: Category[],
  filters: DashboardCategoryFilters,
): PeriodTotals {
  const [year, month, day] = to.split("-").map(Number);
  const end = new Date(year, month - 1, day);
  const { totalIncome, totalExpenses } = computeDashboardAnalytics(
    between(transactions, from, to),
    0,
    end,
    end,
    categories,
    filters,
  );
  return { income: totalIncome, expenses: totalExpenses, net: totalIncome - totalExpenses };
}

export interface MonthComparison {
  title: string;
  currentLabel: string;
  previousLabel: string;
  current: PeriodTotals;
  previous: PeriodTotals;
  note: string | null;
}

/**
 * Compares the latest month that has activity with the same days of the month
 * before it. A month that has ended is compared whole.
 */
export function buildMonthComparison(
  transactions: Transaction[],
  latestDate: string,
  today: string,
  categories: Category[],
  filters: DashboardCategoryFilters,
): MonthComparison {
  const [year, month, latestDay] = latestDate.split("-").map(Number);
  const isOpen =
    today.slice(0, 7) === latestDate.slice(0, 7) && latestDay < daysInMonth(year, month);
  const lastDay = isOpen ? latestDay : daysInMonth(year, month);
  const previousYear = month === 1 ? year - 1 : year;
  const previousMonth = month === 1 ? 12 : month - 1;
  const previousDays = daysInMonth(previousYear, previousMonth);
  const previousDay = isOpen ? Math.min(lastDay, previousDays) : previousDays;
  const label = (labelYear: number, labelMonth: number, day: number) => {
    const name = monthName(labelYear, labelMonth, "short");
    if (!isOpen) return `${name} ${labelYear}`;
    return day === 1 ? `${name} 1` : `${name} 1 to ${day}`;
  };

  return {
    title: isOpen ? "This month so far" : `${monthName(year, month, "long")} ${year}`,
    currentLabel: label(year, month, lastDay),
    previousLabel: label(previousYear, previousMonth, previousDay),
    current: periodTotals(transactions, dayKey(year, month, 1), dayKey(year, month, lastDay), categories, filters),
    previous: periodTotals(
      transactions,
      dayKey(previousYear, previousMonth, 1),
      dayKey(previousYear, previousMonth, previousDay),
      categories,
      filters,
    ),
    note: isOpen
      ? `Compared with the same days last month, because ${monthName(year, month, "long")} is still open.`
      : null,
  };
}

export interface MonthPoint extends PeriodTotals {
  key: string;
  label: string;
  fullLabel: string;
}

/** The twelve complete months before the month that contains `today`. */
export function buildFullMonths(
  transactions: Transaction[],
  today: string,
  categories: Category[],
  filters: DashboardCategoryFilters,
): MonthPoint[] {
  const [year, month] = today.split("-").map(Number);
  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(year, month - 1 - 12 + index, 1);
    const pointYear = date.getFullYear();
    const pointMonth = date.getMonth() + 1;
    return {
      key: `${pointYear}-${pad(pointMonth)}`,
      label: monthName(pointYear, pointMonth, "short"),
      fullLabel: `${monthName(pointYear, pointMonth, "long")} ${pointYear}`,
      ...periodTotals(
        transactions,
        dayKey(pointYear, pointMonth, 1),
        dayKey(pointYear, pointMonth, daysInMonth(pointYear, pointMonth)),
        categories,
        filters,
      ),
    };
  });
}

export interface UnbudgetedSpending {
  categoryId: string;
  name: string;
  amount: number;
}

/** Top-level expense categories with spending this year and no budget under them. */
export function findUnbudgetedSpending(
  yearTransactions: Transaction[],
  categories: Category[],
  rows: BudgetTableRow[],
): UnbudgetedSpending[] {
  const budgeted = new Set(
    rows.filter((row) => row.effectiveAllocationMinor > 0).map((row) => row.categoryId),
  );
  const totals = new Map<string, number>();
  for (const transaction of financialReportingTransactions(yearTransactions)) {
    if (transaction.type !== "expense") continue;
    const rootId = financialCategoryPathKeys(transaction, categories)[0]?.split(":")[1];
    if (!rootId || rootId === "uncategorized" || budgeted.has(rootId)) continue;
    totals.set(
      rootId,
      (totals.get(rootId) ?? 0) + Math.round(financialTransactionAmount(transaction) * 100),
    );
  }
  return [...totals.entries()]
    .filter(([, minor]) => minor > 0)
    .map(([categoryId, minor]) => ({
      categoryId,
      name: categories.find((category) => category.id === categoryId)?.name ?? "Unknown category",
      amount: minorToMajor(minor),
    }))
    .sort((left, right) => right.amount - left.amount);
}

export interface AttentionItem {
  id: string;
  title: string;
  detail: string;
  amount: number | null;
  href: string;
}

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

function shortDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return `${monthName(year, month, "short")} ${day}, ${year}`;
}

/** Everything open, never a truncated list, so the count on the page is true. */
export function buildAttentionItems({
  transactions,
  budgetRows,
  unbudgeted,
  year,
}: {
  transactions: Transaction[];
  budgetRows: BudgetTableRow[];
  unbudgeted: UnbudgetedSpending[];
  year: number;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  const total = (list: Transaction[]) =>
    minorToMajor(list.reduce((sum, transaction) => sum + Math.round(transaction.amount * 100), 0));
  const live = transactions.filter(
    (transaction) => transaction.postingStatus !== "removed" && !transaction.providerRemovedAt,
  );

  const uncategorized = live.filter(isTransactionReviewable);
  if (uncategorized.length > 0) {
    const oldest = uncategorized
      .map(safeLedgerDate)
      .filter((date): date is string => date !== null)
      .sort()[0];
    items.push({
      id: "category",
      title: `${plural(uncategorized.length, "transaction needs", "transactions need")} a category`,
      detail: oldest ? `Oldest ${shortDate(oldest)}` : "",
      amount: total(uncategorized),
      href: "/transactions/review",
    });
  }

  const splits = live.filter(
    (transaction) =>
      transaction.allocations?.length &&
      !allocationsAreComplete(transaction.amount, transaction.allocations),
  );
  if (splits.length > 0) {
    items.push({
      id: "splits",
      title: `${plural(splits.length, "split does", "splits do")} not add up`,
      detail: "The parts differ from the transaction amount",
      amount: total(splits),
      href: "/transactions",
    });
  }
  const refunds = live.filter((transaction) => transaction.refundStatus === "exception");
  if (refunds.length > 0) {
    items.push({
      id: "refunds",
      title: `${plural(refunds.length, "refund needs", "refunds need")} a match`,
      detail: "",
      amount: total(refunds),
      href: "/transactions",
    });
  }
  const recurring = live.filter(
    (transaction) => transaction.recurringReconciliationStatus === "exception",
  );
  if (recurring.length > 0) {
    items.push({
      id: "recurring",
      title: `${plural(recurring.length, "recurring payment needs", "recurring payments need")} checking`,
      detail: "The bank entry differs from the schedule",
      amount: total(recurring),
      href: "/recurring",
    });
  }

  for (const row of budgetRows) {
    // A calculated parent is over only because a line under it is, and that
    // line is already listed.
    if (row.isCalculated || row.effectiveAllocationMinor <= 0 || row.remainingMinor >= 0) continue;
    items.push({
      id: `over-${row.categoryId}`,
      title: `${row.leafName} is over its ${year} budget`,
      detail: `${formatWholeMoney(row.spent)} spent of ${formatWholeMoney(minorToMajor(row.effectiveAllocationMinor))}`,
      amount: minorToMajor(-row.remainingMinor),
      href: "/budgets",
    });
  }
  for (const category of unbudgeted) {
    items.push({
      id: `unbudgeted-${category.categoryId}`,
      title: `${category.name} has spending but no budget`,
      detail: `Spent in ${year}`,
      amount: category.amount,
      href: "/budgets",
    });
  }
  for (const row of budgetRows) {
    if (!row.overallocatedMinor || row.overallocatedMinor <= 0) continue;
    items.push({
      id: `lines-${row.categoryId}`,
      title: `${row.leafName} lines add up to more than its limit`,
      detail: `Limit ${formatWholeMoney(minorToMajor(row.explicitAllocationMinor ?? 0))}, lines ${formatWholeMoney(minorToMajor(row.calculatedChildAllocationMinor ?? 0))}`,
      amount: minorToMajor(row.overallocatedMinor),
      href: "/budgets",
    });
  }

  const pending = live.filter((transaction) => transaction.postingStatus === "pending");
  if (pending.length > 0) {
    items.push({
      id: "pending",
      title: `${plural(pending.length, "transaction is", "transactions are")} still pending at the bank`,
      detail: "Not yet in balances or reports",
      amount: total(pending),
      href: "/transactions",
    });
  }
  return items;
}
