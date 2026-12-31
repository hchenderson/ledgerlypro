import { eachMonthOfInterval, endOfYear, format, startOfYear } from "date-fns";

import { transferBalanceDelta } from "@/lib/accounts";
import { buildFinancialCategoryBreakdown } from "@/lib/financial-category-breakdown";
import { isTransactionFinalized } from "@/lib/categorization";
import { financialTransactionAmount, parseTransactionDate, type FinancialDateRange } from "@/lib/financial-summary";
import { filterReportTransactions, type ReportFilterConfiguration } from "@/lib/report-analytics";
import type { Category, Transaction } from "@/types";

export interface EOYMonthlyPoint {
  monthIndex: number;
  label: string;
  income: number;
  expenses: number;
  net: number;
  transferNet: number;
  /** Posted activity only. Pending entries never move a balance. */
  balanceChange: number;
}

export interface EOYCategorySummary {
  key: string;
  categoryId: string | null;
  name: string;
  total: number;
  percentageOfTotal: number;
  status: "resolved" | "uncategorized" | "unresolved";
}

export interface EOYReportData {
  year: number;
  totalIncome: number;
  totalExpenses: number;
  net: number;
  monthly: EOYMonthlyPoint[];
  categories: EOYCategorySummary[];
  mainCategories: EOYCategorySummary[];
  calculationVersion: 5;
  scopeLabel: string;
}

/** The whole year, every account and posted activity only, unless the reader narrows it. */
export function computeEOYReport(
  allTransactions: Transaction[],
  categories: Category[],
  year: number,
  options: {
    range?: FinancialDateRange;
    filters?: Partial<ReportFilterConfiguration>;
    defaultAccountId?: string | null;
  } = {},
): EOYReportData {
  const range = options.range ?? {
    from: startOfYear(new Date(year, 0, 1)),
    to: endOfYear(new Date(year, 11, 31)),
  };
  const yearTransactions = filterReportTransactions(
    allTransactions,
    range,
    {
      accountIds: [],
      transactionTypes: ["income", "expense"],
      includedCategoryKeys: [],
      excludedCategoryKeys: [],
      includePending: false,
      includeTransfers: true,
      ...options.filters,
    },
    categories,
    options.defaultAccountId,
  );
  const oneYear = range.from.getFullYear() === range.to.getFullYear();
  const monthly: EOYMonthlyPoint[] = eachMonthOfInterval({ start: range.from, end: range.to }).map((month) => ({
    monthIndex: month.getMonth(),
    label: format(month, oneYear ? "MMM" : "MMM yyyy"),
    income: 0,
    expenses: 0,
    net: 0,
    transferNet: 0,
    balanceChange: 0,
  }));
  const firstMonth = range.from.getFullYear() * 12 + range.from.getMonth();

  for (const transaction of yearTransactions) {
    const date = parseTransactionDate(transaction.date);
    if (!date) continue;
    const point = monthly[date.getFullYear() * 12 + date.getMonth() - firstMonth];
    const amount = financialTransactionAmount(transaction);
    const posted = isTransactionFinalized(transaction);
    if (transaction.type === "income") {
      point.income += amount;
      if (posted) point.balanceChange += amount;
    } else if (transaction.type === "expense") {
      point.expenses += amount;
      if (posted) point.balanceChange -= amount;
    } else if (transaction.type === "transfer") {
      const delta = transferBalanceDelta(transaction);
      point.transferNet += delta;
      point.balanceChange += delta;
    }
  }
  for (const point of monthly) point.net = point.income - point.expenses;
  const totalIncome = monthly.reduce((sum, point) => sum + point.income, 0);
  const totalExpenses = monthly.reduce((sum, point) => sum + point.expenses, 0);
  const financialTransactions = yearTransactions.filter(
    (transaction) => transaction.type === "income" || transaction.type === "expense",
  );
  const toSummary = (
    row: ReturnType<typeof buildFinancialCategoryBreakdown>[number],
  ): EOYCategorySummary => ({
    key: row.key,
    categoryId: row.categoryId,
    name: row.label,
    total: row.amount,
    percentageOfTotal: row.share,
    status: row.status,
  });

  return {
    year,
    totalIncome,
    totalExpenses,
    net: totalIncome - totalExpenses,
    monthly,
    categories: buildFinancialCategoryBreakdown(
      financialTransactions,
      "expense",
      categories,
      "category",
    ).map(toSummary),
    mainCategories: buildFinancialCategoryBreakdown(
      financialTransactions,
      "expense",
      categories,
      "root",
    ).map(toSummary),
    calculationVersion: 5,
    scopeLabel: "Caller-selected accounts · finalized activity · transfers excluded from income and expense",
  };
}
