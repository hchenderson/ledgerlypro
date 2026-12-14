import "server-only";

import { Timestamp } from "firebase-admin/firestore";

import { calculateBudgetDetails } from "@/lib/budget-analytics";
import {
  findCategoryWithPathById,
  getCategorySubtreeIdsAndNames,
  normalizeCategoryName,
} from "@/lib/category-tree";
import {
  financialReportingTransactions,
} from "@/lib/financial-summary";
import { adminDb } from "@/lib/firebaseAdmin";
import { signedMoneyMinor } from "@/lib/money";
import {
  DEFAULT_REPORTING_TIME_ZONE,
  isValidReportingTimeZone,
  ledgerDateToDate,
  todayLedgerDate,
  transactionLedgerDate,
} from "@/lib/ledger-date";
import type {
  BudgetPortalBudgetSummary,
  BudgetPortalFreshness,
  BudgetPortalSummaryResponse,
} from "@/lib/budget-portal-types";
import type { Budget, Category, PlaidItem, Transaction } from "@/types";
import { budgetMonthlyMinor, type BudgetViewBasis } from "@/lib/budget-calculations";
import { calculateHierarchicalBudgetRollup } from "@/lib/hierarchical-budget";
import { latestTransactionDateForCategoryScope } from "@/lib/financial-freshness";
import {
  reportingPeriodForSelection,
  type ReportingPeriod,
  type ReportingPeriodPreset,
} from "@/lib/reporting-period";

function asIso(value: unknown): string | null {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return value;
  return null;
}

export function calculatePortalBudgetSummaries({
  budgets,
  transactions,
  categories,
  assignedBudgetIds,
  reportingTimeZone,
  now = new Date(),
  viewBasis,
  selectedMonth,
  period,
}: {
  budgets: Budget[];
  transactions: Transaction[];
  categories: Category[];
  assignedBudgetIds: string[];
  reportingTimeZone: string;
  now?: Date;
  viewBasis?: BudgetViewBasis;
  selectedMonth?: number;
  period?: ReportingPeriod;
}): { budgets: BudgetPortalBudgetSummary[]; unavailableAssignments: number } {
  const assigned = new Set(assignedBudgetIds);
  const available = budgets.filter((budget) => assigned.has(budget.id));
  const today = todayLedgerDate(now, reportingTimeZone);
  const [, todayMonth] = today.split("-").map(Number);
  const month = selectedMonth ?? todayMonth;
  const reportingLines = financialReportingTransactions(transactions);
  const selectedPeriod = period ?? reportingPeriodForSelection({ preset: "current-month", referenceDate: today });
  const summaries = available.map((budget) => {
    const budgetMonth = budget.month ?? month;
    const detail = calculateBudgetDetails({
      activeBudgets: [budget],
      transactions,
      categories,
      forDate: ledgerDateToDate(`${budget.year}-${String(budgetMonth).padStart(2, "0")}-01`),
    }, budget.year)[0];
    const categoryResult = findCategoryWithPathById(budget.categoryId, categories);
    const subtree = categoryResult
      ? getCategorySubtreeIdsAndNames(categoryResult.category)
      : { ids: [budget.categoryId], names: [] };
    const monthResults = selectedPeriod.months.map((selected) => {
      const basis = viewBasis === "yearly" && selectedPeriod.months.length === 1 ? "yearly" : "monthly";
      const hierarchy = calculateHierarchicalBudgetRollup({
        budgets: available.filter((item) => item.year === selected.year),
        categories,
        transactions,
        year: selected.year,
        basis,
        month: selected.month,
      });
      return {
        selected,
        hierarchyNode: hierarchy.nodes.find((node) => node.categoryId === budget.categoryId),
      };
    });
    const hierarchyNode = monthResults.find((result) => result.hierarchyNode)?.hierarchyNode;
    const yearlyResult = viewBasis === "yearly" && selectedPeriod.months.length === 12
      ? calculateHierarchicalBudgetRollup({ budgets: available.filter((item) => item.year === selectedPeriod.months[0].year), categories, transactions, year: selectedPeriod.months[0].year, basis: "yearly" }).nodes.find((node) => node.categoryId === budget.categoryId)
      : undefined;
    const totalResults = yearlyResult ? [{ hierarchyNode: yearlyResult }] : monthResults;
    const grouped = new Map<string, { categoryId: string | null; name: string; spendingMinor: number }>();
    for (const transaction of reportingLines) {
      if (transaction.type !== "expense") continue;
      const transactionDate = transactionLedgerDate(transaction, reportingTimeZone);
      if (transactionDate < selectedPeriod.from || transactionDate > selectedPeriod.to) continue;
      const matches = transaction.categoryId
        ? subtree.ids.includes(transaction.categoryId)
        : subtree.names.includes(normalizeCategoryName(transaction.category));
      if (!matches) continue;
      const key = transaction.categoryId ?? `name:${normalizeCategoryName(transaction.category)}`;
      const name = transaction.category || "Uncategorized";
      const current = grouped.get(key) ?? { categoryId: transaction.categoryId ?? null, name, spendingMinor: 0 };
      const transactionMinor = signedMoneyMinor(transaction);
      current.spendingMinor += transaction.refundOfTransactionId && transaction.refundStatus === "confirmed"
        ? -transactionMinor
        : transactionMinor;
      grouped.set(key, current);
    }
    const legacyBudgetedMinor = selectedPeriod.months.length === 1
      ? (budget.amountMinor ?? Math.round(budget.amount * 100))
      : selectedPeriod.months.reduce((sum, selected) => sum + budgetMonthlyMinor(budget, selected.month), 0);
    const budgetedMinor = viewBasis
      ? totalResults.reduce((sum, result) => sum + (result.hierarchyNode?.effectiveAllocationMinor ?? 0), 0)
      : legacyBudgetedMinor;
    const spendingMinor = totalResults.reduce((sum, result) => sum + (result.hierarchyNode?.totalSpendingMinor ?? 0), 0);
    const remainingMinor = budgetedMinor - spendingMinor;
    const overlapsOtherAssignedBudget = available.some((other) => {
      if (other.id === budget.id) return false;
      const otherResult = findCategoryWithPathById(other.categoryId, categories);
      if (!otherResult) return false;
      const otherSubtree = getCategorySubtreeIdsAndNames(otherResult.category);
      return subtree.ids.includes(other.categoryId) || otherSubtree.ids.includes(budget.categoryId);
    });
    return {
      id: budget.id,
      name: hierarchyNode?.path.join(" > ") ?? detail?.categoryName ?? categoryResult?.path.map((item) => item.name).join(" > ") ?? "Unavailable budget",
      period: viewBasis ?? budget.period,
      ...((viewBasis ?? budget.period) === "monthly" && selectedPeriod.months.length === 1 ? { month: selectedPeriod.months[0].month - 1 } : {}),
      periodLabel: selectedPeriod.label,
      budgetedMinor,
      spendingMinor,
      remainingMinor,
      percentageUsed: budgetedMinor > 0 ? (spendingMinor / budgetedMinor) * 100 : null,
      overBudget: remainingMinor < 0,
      categoryBreakdown: [...grouped.values()].sort((a, b) => b.spendingMinor - a.spendingMinor),
      overlapsOtherAssignedBudget,
      monthBreakdown: selectedPeriod.months.map((selected, index) => {
        const result = monthResults[index]?.hierarchyNode;
        return { month: selected.key, budgetedMinor: result?.effectiveAllocationMinor ?? 0, spendingMinor: result?.totalSpendingMinor ?? 0, remainingMinor: (result?.effectiveAllocationMinor ?? 0) - (result?.totalSpendingMinor ?? 0) };
      }),
      ...(hierarchyNode ? {
        rollupKind: hierarchyNode.rollupKind,
        unallocatedMinor: totalResults.reduce((sum, result) => sum + (result.hierarchyNode?.unallocatedMinor ?? 0), 0),
        overallocatedMinor: totalResults.reduce((sum, result) => sum + (result.hierarchyNode?.overallocatedMinor ?? 0), 0),
      } : {}),
    } satisfies BudgetPortalBudgetSummary;
  });
  return {
    budgets: summaries,
    unavailableAssignments: assignedBudgetIds.length - summaries.length,
  };
}

function freshnessFor(
  items: PlaidItem[],
  reviewedThrough: string | null,
  latestTransactionDate: string | null,
  now: Date,
): BudgetPortalFreshness {
  const active = items.filter((item) => item.status !== "disconnected");
  const syncDates = active.map((item) => item.lastSuccessfulSync).filter((value): value is string => Boolean(value)).sort();
  const latest = syncDates.at(-1) ?? null;
  const anyFailed = active.some((item) => ["needs-attention", "delayed"].includes(item.status));
  const missing = active.some((item) => !item.lastSuccessfulSync);
  let bankCoverage: BudgetPortalFreshness["bankCoverage"] = "unknown";
  if (active.length > 0 && anyFailed) bankCoverage = "failed";
  else if (active.length > 0 && missing) bankCoverage = "partial";
  else if (latest) bankCoverage = now.getTime() - new Date(latest).getTime() > 48 * 60 * 60 * 1_000 ? "stale" : "current";
  return {
    summaryUpdatedAt: now.toISOString(),
    latestTransactionDate,
    bankActivitySyncedAt: latest,
    bankCoverage,
    reviewedThrough,
    reviewedThroughScope: "ledger",
  };
}

export async function buildBudgetPortalSummary({
  ownerUid,
  budgetIds,
  displayName,
  now = new Date(),
  viewBasis,
  selectedMonth,
  periodSelection,
}: {
  ownerUid: string;
  budgetIds: string[];
  displayName: string | null;
  now?: Date;
  viewBasis?: BudgetViewBasis;
  selectedMonth?: number;
  periodSelection?: { preset: ReportingPeriodPreset; startMonth?: string; endMonth?: string };
}): Promise<BudgetPortalSummaryResponse> {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  const user = adminDb.collection("users").doc(ownerUid);
  const [budgetsSnapshot, transactionsSnapshot, categoriesSnapshot, settingsSnapshot, plaidSnapshot, portalSettingsSnapshot] = await Promise.all([
    user.collection("budgets").get(),
    user.collection("transactions").get(),
    user.collection("categories").get(),
    user.collection("settings").doc("main").get(),
    user.collection("plaidItems").get(),
    adminDb.collection("budgetPortalSettings").doc(ownerUid).get(),
  ]);
  const settings = settingsSnapshot.data();
  const configuredTimeZone = typeof settings?.reportingTimeZone === "string" ? settings.reportingTimeZone : "";
  const reportingTimeZone = isValidReportingTimeZone(configuredTimeZone)
    ? configuredTimeZone
    : DEFAULT_REPORTING_TIME_ZONE;
  const selectedPeriod = reportingPeriodForSelection({
    preset: periodSelection?.preset ?? "current-month",
    referenceDate: todayLedgerDate(now, reportingTimeZone),
    startMonth: periodSelection?.startMonth,
    endMonth: periodSelection?.endMonth,
  });
  const calculation = calculatePortalBudgetSummaries({
    budgets: budgetsSnapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as Budget),
    transactions: transactionsSnapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as Transaction),
    categories: categoriesSnapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as Category),
    assignedBudgetIds: budgetIds,
    reportingTimeZone,
    now,
    viewBasis,
    selectedMonth,
    period: selectedPeriod,
  });
  const portalSettings = portalSettingsSnapshot.data();
  const reviewedThrough = typeof portalSettings?.reviewedThrough === "string" ? portalSettings.reviewedThrough : null;
  const accessibleCategoryIds = new Set<string>();
  for (const budget of budgetsSnapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as Budget)) {
    if (!budgetIds.includes(budget.id)) continue;
    const category = findCategoryWithPathById(budget.categoryId, categoriesSnapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as Category));
    if (category) for (const id of getCategorySubtreeIdsAndNames(category.category).ids) accessibleCategoryIds.add(id);
  }
  const transactionRows = transactionsSnapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as Transaction);
  return {
    viewer: { displayName },
    ...(viewBasis ? { viewBasis } : {}),
    period: selectedPeriod,
    ...calculation,
    freshness: freshnessFor(
      plaidSnapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as PlaidItem),
      reviewedThrough,
      latestTransactionDateForCategoryScope(transactionRows, [...accessibleCategoryIds], selectedPeriod),
      now,
    ),
    notice: calculation.budgets.some((budget) => budget.overlapsOtherAssignedBudget)
      ? "Some budget cards overlap by category. Each card is accurate on its own; do not add overlapping cards together."
      : null,
  };
}

export function portalTimestampIso(value: unknown) {
  return asIso(value);
}
