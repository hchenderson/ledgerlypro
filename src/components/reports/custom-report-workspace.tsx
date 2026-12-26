"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import {
  addMonths,
  differenceInCalendarMonths,
  endOfMonth,
  endOfYear,
  format,
  isSameDay,
  parseISO,
  startOfMonth,
  startOfYear,
  subDays,
  subMonths,
} from "date-fns";
import type { DateRange } from "react-day-picker";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";

import { CategoryMultiSelect } from "@/components/category-selector";
import { CategoryDonut, PeriodChart } from "@/components/reports/financial-visualization";
import {
  ReportDocument,
  ReportSection,
  ReportTable,
  ShareCell,
  moneyChange,
} from "@/components/reports/report-document";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SearchableMultiSelect } from "@/components/ui/searchable-multi-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useBudgets } from "@/hooks/use-budgets";
import { useCategories } from "@/hooks/use-categories";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useGoals } from "@/hooks/use-goals";
import {
  type ReportViewConfiguration,
  useReportViews,
} from "@/hooks/use-report-views";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions } from "@/hooks/use-transactions";
import { buildFinancialCategoryOptions } from "@/lib/financial-category";
import { formatFinancialFreshness, latestTransactionLedgerDate } from "@/lib/financial-freshness";
import { transactionAmount } from "@/lib/financial-summary";
import { formatMoney } from "@/lib/format-money";
import { buildProcessedGoals } from "@/lib/goal-progress";
import {
  DEFAULT_REPORT_METRICS,
  DEFAULT_REPORT_SECTIONS,
  DEFAULT_VISIBLE_REPORT_SECTIONS,
  buildHierarchicalReportBudgetRows,
  buildReportComparisonRange,
  buildReportInsights,
  computeCategoryMovement,
  computeReportAnalytics,
  computeReportBalances,
  computeReportBudgets,
  fillReportPeriods,
  type ReportAnalytics,
  type ReportCategoryMovement,
  type ReportComparisonMode,
  type ReportGranularity,
  type ReportMetricId,
  type ReportSectionId,
} from "@/lib/report-analytics";
import type { ReportPdfData } from "@/lib/report-pdf";
import {
  DEFAULT_REPORT_VISUALIZATIONS,
  normalizeReportVisualizations,
  type ReportVisualizationType,
  type ReportVisualizations,
} from "@/lib/report-visualization";
import type { LedgerlyLayout } from "@/lib/ui-layout";
import { cn } from "@/lib/utils";

const AccountBalanceChart = dynamic(
  () =>
    import("@/components/accounts/account-balance-chart").then(
      (module) => module.AccountBalanceChart,
    ),
  { ssr: false, loading: () => <Skeleton className="h-[300px] w-full" /> },
);

const ExportReportDialog = dynamic(
  () =>
    import("@/components/reports/export-report-dialog").then(
      (module) => module.ExportReportDialog,
    ),
  { ssr: false },
);

const SECTION_LABELS: Record<ReportSectionId, string> = {
  summary: "Financial summary",
  "cash-flow": "Income and expenses over time",
  "category-breakdown": "Income and expenses by category",
  "category-movement": "Largest changes",
  insights: "What changed",
  budgets: "Budget and actual",
  balances: "Account balances",
  transfers: "Transfers",
  goals: "Goals",
  envelopes: "Envelopes",
  transactions: "Transactions",
};

const METRIC_LABELS: Record<ReportMetricId, string> = {
  income: "Income",
  expenses: "Expenses",
  net: "Net cash flow",
  "savings-rate": "Savings rate",
  "transaction-count": "Transaction count",
  "average-transaction": "Average transaction",
  "average-monthly-net": "Average monthly net",
  "largest-expense": "Largest expense",
  "largest-income": "Largest income",
  "ending-balance": "Ending balance",
  "budget-variance": "Budget remaining",
};

const ALL_METRICS = Object.keys(METRIC_LABELS) as ReportMetricId[];

const PRESETS = [
  ["this-month", "This month"],
  ["last-month", "Last month"],
  ["this-year", "Full year"],
  ["year-to-date", "Year to date"],
  ["first-half", "First half (Jan–Jun)"],
  ["second-half", "Second half (Jul–Dec)"],
  ["last-30", "Last 30 days"],
  ["last-90", "Last 90 days"],
  ["q1", "Quarter 1"],
  ["q2", "Quarter 2"],
  ["q3", "Quarter 3"],
  ["q4", "Quarter 4"],
] as const;

function defaultRange(period: "monthly" | "yearly", year: number): DateRange {
  const today = new Date();
  const base = new Date(year, today.getMonth(), 1);
  return period === "monthly"
    ? { from: startOfMonth(base), to: endOfMonth(base) }
    : { from: startOfYear(base), to: endOfYear(base) };
}

function safeRange(range: DateRange | undefined, fallback: DateRange) {
  return {
    from: range?.from ?? fallback.from!,
    to: range?.to ?? range?.from ?? fallback.to!,
  };
}

function rangeLabel(range: { from: Date; to: Date }) {
  return `${format(range.from, "MMM d, yyyy")}–${format(range.to, "MMM d, yyyy")}`;
}

function getPresetRange(value: string, activeYear: number) {
  const now = new Date();
  const base = new Date(activeYear, now.getMonth(), now.getDate());
  if (value === "this-month") return { from: startOfMonth(base), to: endOfMonth(base) };
  if (value === "last-month") {
    const date = subMonths(base, 1);
    return { from: startOfMonth(date), to: endOfMonth(date) };
  }
  if (value === "this-year") return { from: startOfYear(base), to: endOfYear(base) };
  if (value === "year-to-date") return { from: startOfYear(base), to: base };
  if (value === "first-half") return { from: new Date(activeYear, 0, 1), to: new Date(activeYear, 5, 30) };
  if (value === "second-half") return { from: new Date(activeYear, 6, 1), to: new Date(activeYear, 11, 31) };
  if (value === "last-30") return { from: subDays(base, 29), to: base };
  if (value === "last-90") return { from: subDays(base, 89), to: base };
  const quarter = /^q([1-4])$/.exec(value);
  if (quarter) {
    const startMonth = (Number(quarter[1]) - 1) * 3;
    return {
      from: new Date(activeYear, startMonth, 1),
      to: new Date(activeYear, startMonth + 3, 0),
    };
  }
  return null;
}

/** The preset the current dates match, so the control always says what is shown. */
function matchingPreset(range: { from: Date; to: Date }, activeYear: number) {
  return PRESETS.find(([value]) => {
    const preset = getPresetRange(value, activeYear);
    return preset && isSameDay(preset.from, range.from) && isSameDay(preset.to, range.to);
  })?.[0];
}

/** One, three or six whole months, which is what the arrows can step by. */
function wholeMonths(range: { from: Date; to: Date }) {
  if (!isSameDay(range.from, startOfMonth(range.from)) || !isSameDay(range.to, endOfMonth(range.to))) return 0;
  const months = differenceInCalendarMonths(range.to, range.from) + 1;
  return [1, 3, 6].includes(months) ? months : 0;
}

function metricValue(
  metric: ReportMetricId,
  analytics: ReportAnalytics,
  endingBalance: number,
  budgetRemaining: number,
) {
  const summary = analytics.summary;
  if (metric === "income") return formatMoney(summary.income);
  if (metric === "expenses") return formatMoney(summary.expenses);
  if (metric === "net") return formatMoney(summary.net);
  if (metric === "savings-rate") return `${summary.savingsRate.toFixed(1)}%`;
  if (metric === "transaction-count") return summary.transactionCount.toLocaleString();
  if (metric === "average-transaction") return formatMoney(summary.averageTransaction);
  if (metric === "average-monthly-net") return formatMoney(summary.averageMonthlyNet);
  if (metric === "largest-expense") return summary.largestExpense ? formatMoney(Math.abs(summary.largestExpense.amount)) : "None";
  if (metric === "largest-income") return summary.largestIncome ? formatMoney(Math.abs(summary.largestIncome.amount)) : "None";
  if (metric === "ending-balance") return formatMoney(endingBalance);
  return formatMoney(budgetRemaining);
}

/** The comparison figure and the change, for the figures that have one. */
function metricComparison(metric: ReportMetricId, current: ReportAnalytics, prior: ReportAnalytics): [string, string] {
  const now = current.summary;
  const before = prior.summary;
  const money = (value: number, previous: number): [string, string] => [formatMoney(previous), moneyChange(value - previous)];
  if (metric === "income") return money(now.income, before.income);
  if (metric === "expenses") return money(now.expenses, before.expenses);
  if (metric === "net") return money(now.net, before.net);
  if (metric === "average-transaction") return money(now.averageTransaction, before.averageTransaction);
  if (metric === "average-monthly-net") return money(now.averageMonthlyNet, before.averageMonthlyNet);
  if (metric === "savings-rate") {
    const points = now.savingsRate - before.savingsRate;
    return [`${before.savingsRate.toFixed(1)}%`, `${points > 0.04 ? "+" : points < -0.04 ? "−" : ""}${Math.abs(points).toFixed(1)} pts`];
  }
  if (metric === "transaction-count") {
    const change = now.transactionCount - before.transactionCount;
    return [before.transactionCount.toLocaleString(), `${change > 0 ? "+" : change < 0 ? "−" : ""}${Math.abs(change).toLocaleString()}`];
  }
  return ["", ""];
}

type CategoryLine = { category: string; amount: number; share: number; comparison: number };

/** Every category with activity in either period, largest first. */
function categoryLines(
  current: ReportAnalytics["incomeCategories"],
  movement: ReportCategoryMovement[],
): CategoryLine[] {
  const shares = new Map(current.map((item) => [item.category, item.share]));
  return movement
    .map((item) => ({
      category: item.category,
      amount: item.current,
      share: shares.get(item.category) ?? 0,
      comparison: item.comparison,
    }))
    .sort((left, right) => right.amount - left.amount || right.comparison - left.comparison);
}

function withTotal(lines: CategoryLine[]) {
  if (lines.length === 0) return [];
  return [
    ...lines,
    {
      category: "Total",
      amount: lines.reduce((sum, line) => sum + line.amount, 0),
      share: null,
      comparison: lines.reduce((sum, line) => sum + line.comparison, 0),
    },
  ];
}

function budgetDifference(budget: number, actual: number) {
  const difference = actual - budget;
  if (Math.abs(difference) < 0.005) return "On budget";
  return `${formatMoney(Math.abs(difference))} ${difference > 0 ? "over" : "under"}`;
}

export function CustomReportWorkspace({
  period,
  layout,
}: {
  period: "monthly" | "yearly";
  layout: LedgerlyLayout;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { activeYear, setActiveYear } = useAuth();
  const { categories, loading: categoriesLoading } = useCategories();
  const {
    accounts,
    activeAccounts,
    primaryAccountId,
    selectedAccountIds: globalAccountIds,
    setSelectedAccountIds,
    loading: accountsLoading,
    getAccountName,
  } = useAccounts();
  const { budgets, loading: budgetsLoading } = useBudgets();
  const { goals, loading: goalsLoading } = useGoals();
  const {
    activeEnvelopes,
    getSummaries: getEnvelopeSummaries,
    loading: envelopesLoading,
  } = useEnvelopes();
  const {
    transactions: allTransactions,
    loading: transactionsLoading,
    error: transactionsError,
  } = useAllTransactions({ respectAccountFilter: false });
  const { views, loading: viewsLoading, saveView, deleteView } = useReportViews();

  const fallbackRange = useMemo(
    () => defaultRange(period, activeYear),
    [activeYear, period],
  );
  const [transactionLimit, setTransactionLimit] = useState(100);
  const [dateRange, setDateRange] = useState<DateRange | undefined>(fallbackRange);
  const [comparisonMode, setComparisonMode] = useState<ReportComparisonMode>(
    period === "yearly" ? "previous-year" : "previous-month",
  );
  const [customComparisonRange, setCustomComparisonRange] = useState<DateRange>();
  const [accountIds, setAccountIds] = useState<string[]>(globalAccountIds);
  const [transactionTypes, setTransactionTypes] = useState<
    ("income" | "expense")[]
  >(["income", "expense"]);
  const [includedCategoryKeys, setIncludedCategoryKeys] = useState<string[]>([]);
  const [excludedCategoryKeys, setExcludedCategoryKeys] = useState<string[]>([]);
  const [includePending, setIncludePending] = useState(false);
  const [includeTransfers, setIncludeTransfers] = useState(true);
  const [granularity, setGranularity] = useState<ReportGranularity>(
    period === "monthly" ? "day" : "month",
  );
  const [visibleSections, setVisibleSections] = useState<ReportSectionId[]>(
    DEFAULT_VISIBLE_REPORT_SECTIONS,
  );
  const [sectionOrder, setSectionOrder] = useState<ReportSectionId[]>(
    DEFAULT_REPORT_SECTIONS,
  );
  const [visibleMetrics, setVisibleMetrics] = useState<ReportMetricId[]>(
    DEFAULT_REPORT_METRICS,
  );
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [deleteViewOpen, setDeleteViewOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [viewName, setViewName] = useState("");
  const [selectedViewId, setSelectedViewId] = useState<string>();
  const [savingView, setSavingView] = useState(false);
  const [draggedSection, setDraggedSection] = useState<ReportSectionId | null>(null);
  const [budgetSort, setBudgetSort] = useState<"adverse" | "percent-used">("adverse");
  const [expandedBudgetIds, setExpandedBudgetIds] = useState<Set<string>>(new Set());
  const [visualizations, setVisualizations] = useState<ReportVisualizations>(DEFAULT_REPORT_VISUALIZATIONS);
  const skipDefaultReset = useRef(false);

  useEffect(() => {
    if (skipDefaultReset.current) {
      skipDefaultReset.current = false;
      return;
    }
    setDateRange(fallbackRange);
    setGranularity(period === "monthly" ? "day" : "month");
  }, [fallbackRange, period]);

  const primaryRange = useMemo(
    () => safeRange(dateRange, fallbackRange),
    [dateRange, fallbackRange],
  );
  const customComparison = useMemo(
    () =>
      customComparisonRange?.from
        ? {
            from: customComparisonRange.from,
            to: customComparisonRange.to ?? customComparisonRange.from,
          }
        : undefined,
    [customComparisonRange],
  );
  const comparisonRange = useMemo(
    () =>
      buildReportComparisonRange(
        primaryRange,
        comparisonMode,
        customComparison,
      ),
    [comparisonMode, customComparison, primaryRange],
  );
  const filters = useMemo(
    () => ({
      accountIds,
      transactionTypes,
      includedCategoryKeys,
      excludedCategoryKeys,
      includePending,
      includeTransfers,
    }),
    [
      accountIds,
      excludedCategoryKeys,
      includePending,
      includeTransfers,
      includedCategoryKeys,
      transactionTypes,
    ],
  );
  const currentAnalytics = useMemo(
    () =>
      computeReportAnalytics(
        allTransactions,
        primaryRange,
        filters,
        categories,
        accounts,
        granularity,
        primaryAccountId,
      ),
    [
      accounts,
      allTransactions,
      categories,
      filters,
      granularity,
      primaryAccountId,
      primaryRange,
    ],
  );
  const comparisonAnalytics = useMemo(
    () =>
      comparisonRange
        ? computeReportAnalytics(
            allTransactions,
            comparisonRange,
            filters,
            categories,
            accounts,
            granularity,
            primaryAccountId,
          )
        : null,
    [
      accounts,
      allTransactions,
      categories,
      comparisonRange,
      filters,
      granularity,
      primaryAccountId,
    ],
  );
  const balances = useMemo(
    () =>
      computeReportBalances(
        allTransactions,
        accounts,
        primaryRange,
        accountIds,
        currentAnalytics.transactions,
      ),
    [
      accountIds,
      accounts,
      allTransactions,
      currentAnalytics.transactions,
      primaryRange,
    ],
  );
  const budgetSummary = useMemo(
    () =>
      computeReportBudgets(
        budgets,
        categories,
        currentAnalytics.transactions,
        primaryRange,
        filters,
      ),
    [budgets, categories, currentAnalytics.transactions, filters, primaryRange],
  );
  const sortedBudgetRows = useMemo(
    () =>
      [...budgetSummary.rows].sort((left, right) => {
        if (budgetSort === "percent-used") {
          return right.percentUsed - left.percentUsed;
        }
        const leftVariance = left.actual - left.budget;
        const rightVariance = right.actual - right.budget;
        return rightVariance - leftVariance || right.actual - left.actual;
      }),
    [budgetSort, budgetSummary.rows],
  );
  const hierarchicalBudgetRows = useMemo(
    () => buildHierarchicalReportBudgetRows(sortedBudgetRows),
    [sortedBudgetRows],
  );
  const visibleBudgetRows = useMemo(
    () =>
      hierarchicalBudgetRows.filter((row) => {
        let parent = row.parentKey;
        while (parent) {
          if (!expandedBudgetIds.has(parent)) return false;
          parent = parent.split(" > ").slice(0, -1).join(" > ") || undefined;
        }
        return true;
      }),
    [expandedBudgetIds, hierarchicalBudgetRows],
  );
  const expenseMovement = useMemo(
    () =>
      computeCategoryMovement(
        currentAnalytics.expenseCategories,
        comparisonAnalytics?.expenseCategories ?? [],
      ),
    [currentAnalytics.expenseCategories, comparisonAnalytics?.expenseCategories],
  );
  const incomeMovement = useMemo(
    () =>
      computeCategoryMovement(
        currentAnalytics.incomeCategories,
        comparisonAnalytics?.incomeCategories ?? [],
      ),
    [currentAnalytics.incomeCategories, comparisonAnalytics?.incomeCategories],
  );
  const insights = useMemo(
    () =>
      buildReportInsights(
        currentAnalytics,
        comparisonAnalytics,
        expenseMovement,
        budgetSummary,
      ),
    [budgetSummary, comparisonAnalytics, currentAnalytics, expenseMovement],
  );
  const envelopeSummaries = useMemo(
    () => getEnvelopeSummaries(primaryRange),
    [getEnvelopeSummaries, primaryRange],
  );
  const processedGoals = useMemo(
    () =>
      buildProcessedGoals(
        goals,
        categories,
        allTransactions,
        false,
        new Map(
          envelopeSummaries.map((summary) => [
            summary.envelope.id,
            summary.available,
          ]),
        ),
      ),
    [allTransactions, categories, envelopeSummaries, goals],
  );

  const categoryOptions = useMemo(
    () => buildFinancialCategoryOptions(categories),
    [categories],
  );
  const accountOptions = activeAccounts.map((account) => ({
    value: account.id,
    label: account.name,
  }));
  const reportDomId = `custom-${period}-report`;
  const categoryFiltersActive =
    includedCategoryKeys.length > 0 || excludedCategoryKeys.length > 0;
  const loading =
    transactionsLoading ||
    categoriesLoading ||
    accountsLoading ||
    budgetsLoading ||
    goalsLoading ||
    envelopesLoading;
  const selectedView = views.find((view) => view.id === selectedViewId);
  const reportFreshness = useMemo(
    () => latestTransactionLedgerDate(currentAnalytics.transactions),
    [currentAnalytics.transactions],
  );
  const configuration = useMemo<ReportViewConfiguration>(
    () => ({
      reportPeriod: period,
      from: primaryRange.from.toISOString(),
      to: primaryRange.to.toISOString(),
      comparisonMode,
      comparisonFrom: customComparison?.from.toISOString(),
      comparisonTo: customComparison?.to.toISOString(),
      accountIds,
      transactionTypes,
      includedCategoryKeys,
      excludedCategoryKeys,
      includePending,
      includeTransfers,
      granularity,
      visibleSections,
      sectionOrder,
      visibleMetrics,
      visualizations,
    }),
    [
      accountIds,
      comparisonMode,
      customComparison,
      excludedCategoryKeys,
      granularity,
      includePending,
      includeTransfers,
      includedCategoryKeys,
      transactionTypes,
      period,
      primaryRange.from,
      primaryRange.to,
      sectionOrder,
      visibleMetrics,
      visibleSections,
      visualizations,
    ],
  );

  const pdfReport = useMemo<Omit<ReportPdfData, "transactions" | "accountName">>(
    () => {
      const activeSections = new Set(visibleSections);
      const tables: ReportPdfData["tables"] = [];
      if (activeSections.has("category-breakdown")) {
        for (const [title, items, movement] of [
          ["Income", currentAnalytics.incomeCategories, incomeMovement],
          ["Expenses", currentAnalytics.expenseCategories, expenseMovement],
        ] as const) {
          tables.push({
            title,
            columns: comparisonAnalytics
              ? ["Category", "Amount", "Share", "Compared with", "Change"]
              : ["Category", "Amount", "Share"],
            rows: withTotal(categoryLines(items, movement)).map((line) => [
              line.category,
              formatMoney(line.amount),
              line.share === null ? "" : `${line.share.toFixed(1)}%`,
              ...(comparisonAnalytics ? [formatMoney(line.comparison), moneyChange(line.amount - line.comparison)] : []),
            ]),
            totalRow: true,
            summaryOnly: true,
          });
        }
      }
      if (activeSections.has("category-movement") && comparisonAnalytics) {
        tables.push({
          title: "Largest changes in expenses",
          description: `Compared with ${comparisonRange ? rangeLabel(comparisonRange) : "the selected comparison period"}.`,
          columns: ["Category", "Current", "Comparison", "Change"],
          rows: expenseMovement.map((item) => [
            item.category,
            formatMoney(item.current),
            formatMoney(item.comparison),
            moneyChange(item.change),
          ]),
        });
      }
      if (activeSections.has("budgets")) {
        tables.push({
          title: "Budget and actual",
          description: "Budgets are prorated to the dates of this report.",
          columns: ["Category", "Budget", "Actual", "Remaining", "Projected"],
          rows: budgetSummary.rows.length === 0 ? [] : [
            ...hierarchicalBudgetRows.map((row) => [
              row.path,
              row.isUnbudgeted ? "" : formatMoney(row.budget),
              formatMoney(row.actual),
              row.isUnbudgeted ? "" : formatMoney(row.remaining),
              formatMoney(row.projected),
            ]),
            ["Total", formatMoney(budgetSummary.budget), formatMoney(budgetSummary.actual), formatMoney(budgetSummary.remaining), ""],
          ],
          totalRow: true,
          summaryOnly: true,
        });
      }
      if (activeSections.has("balances")) {
        tables.push({
          title: "Account balances",
          columns: ["Account", "Starting", "Ending", "Change"],
          rows: balances.accounts.length === 0 ? [] : [
            ...balances.accounts.map((row) => [
              row.accountName,
              formatMoney(row.startingBalance),
              formatMoney(row.endingBalance),
              moneyChange(row.change),
            ]),
            ["Total", formatMoney(balances.startingBalance), formatMoney(balances.endingBalance), moneyChange(balances.change)],
          ],
          totalRow: true,
          summaryOnly: true,
        });
      }
      if (activeSections.has("transfers") && includeTransfers) {
        tables.push({
          title: "Transfers",
          description: `${currentAnalytics.transfers.count} internal transfer${currentAnalytics.transfers.count === 1 ? "" : "s"}. Transfers are not income or expenses.`,
          columns: ["Account", "Transfers in", "Transfers out", "Net"],
          rows: currentAnalytics.transfers.byAccount.map((row) => [
            row.accountName,
            formatMoney(row.transfersIn),
            formatMoney(row.transfersOut),
            formatMoney(row.net),
          ]),
        });
      }
      if (activeSections.has("goals")) {
        tables.push({
          title: "Goals",
          columns: ["Goal", "Saved", "Target", "Progress"],
          rows: processedGoals.map((goal) => {
            const saved = goal.autoTrackingActive ? goal.autoSavedAmount : goal.savedAmount;
            return [
              goal.name,
              formatMoney(saved),
              formatMoney(goal.targetAmount),
              `${(goal.targetAmount > 0 ? (saved / goal.targetAmount) * 100 : 0).toFixed(1)}%`,
            ];
          }),
        });
      }
      if (activeSections.has("envelopes")) {
        tables.push({
          title: "Envelopes",
          columns: ["Envelope", "Funded", "Spent", "Released", "Available", "Status"],
          rows: envelopeSummaries.map((summary) => [
            summary.envelope.name,
            formatMoney(summary.funded),
            formatMoney(summary.spent),
            formatMoney(summary.released),
            formatMoney(summary.available),
            summary.status === "healthy" ? "On track" : summary.status,
          ]),
        });
      }
      return {
        title: selectedView?.name ?? `${period === "monthly" ? "Monthly" : "Yearly"} financial report`,
        dateRange: rangeLabel(primaryRange),
        generatedAt: format(new Date(), "MMMM d, yyyy 'at' h:mm a"),
        metadata: [
          {
            label: "Accounts",
            value:
              accountIds.length === 0
                ? "All accounts"
                : accountIds.map((id) => getAccountName(id)).join(", "),
          },
          {
            label: "Categories",
            value:
              includedCategoryKeys.length > 0
                ? `${includedCategoryKeys.length} included`
                : excludedCategoryKeys.length > 0
                  ? `${excludedCategoryKeys.length} excluded`
                  : "All categories",
          },
          {
            label: "Status",
            value: includePending ? "Posted and pending" : "Posted only",
          },
          { label: "Data", value: formatFinancialFreshness(reportFreshness) },
          {
            label: "Comparison",
            value: comparisonRange ? rangeLabel(comparisonRange) : "None",
          },
        ],
        metrics: visibleMetrics.map((metric) => ({
          label:
            metric === "ending-balance" && categoryFiltersActive
              ? "Filtered ending balance"
              : METRIC_LABELS[metric],
          value: metricValue(
            metric,
            currentAnalytics,
            balances.endingBalance,
            budgetSummary.remaining,
          ),
        })),
        insights: activeSections.has("insights") ? insights : [],
        tables,
        chartElementIds: [
          ...(activeSections.has("cash-flow")
            ? [`${reportDomId}-cash-flow-chart`]
            : []),
          ...(activeSections.has("balances")
            ? [`${reportDomId}-balance-chart`]
            : []),
        ],
      };
    },
    [
      accountIds,
      balances,
      budgetSummary,
      hierarchicalBudgetRows,
      reportFreshness,
      categoryFiltersActive,
      comparisonAnalytics,
      comparisonRange,
      currentAnalytics,
      envelopeSummaries,
      excludedCategoryKeys.length,
      expenseMovement,
      incomeMovement,
      getAccountName,
      includePending,
      includeTransfers,
      includedCategoryKeys.length,
      insights,
      period,
      primaryRange,
      processedGoals,
      reportDomId,
      selectedView?.name,
      visibleMetrics,
      visibleSections,
    ],
  );

  useEffect(() => {
    const key = `ledgerly-report-draft:${period}`;
    try {
      window.localStorage.setItem(key, JSON.stringify(configuration));
    } catch {
      // Firestore saved views remain available when browser storage is blocked.
    }
  }, [configuration, period]);

  const applyConfiguration = useCallback(
    (next: ReportViewConfiguration) => {
      const from = parseISO(next.from);
      const to = parseISO(next.to);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return;
      // Only a change of year resets the dates; without one there is nothing to skip.
      skipDefaultReset.current = from.getFullYear() !== activeYear;
      setActiveYear(from.getFullYear());
      setDateRange({ from, to });
      setComparisonMode(next.comparisonMode);
      setCustomComparisonRange(
        next.comparisonFrom
          ? {
              from: parseISO(next.comparisonFrom),
              to: next.comparisonTo
                ? parseISO(next.comparisonTo)
                : parseISO(next.comparisonFrom),
            }
          : undefined,
      );
      setAccountIds(next.accountIds ?? []);
      setTransactionTypes(
        next.transactionTypes?.length
          ? next.transactionTypes
          : ["income", "expense"],
      );
      setIncludedCategoryKeys(next.includedCategoryKeys ?? []);
      setExcludedCategoryKeys(next.excludedCategoryKeys ?? []);
      setIncludePending(Boolean(next.includePending));
      setIncludeTransfers(next.includeTransfers !== false);
      setGranularity(next.granularity ?? (period === "monthly" ? "day" : "month"));
      setVisibleSections(next.visibleSections?.length ? next.visibleSections : DEFAULT_VISIBLE_REPORT_SECTIONS);
      const savedSectionOrder = next.sectionOrder?.length
        ? next.sectionOrder
        : DEFAULT_REPORT_SECTIONS;
      setSectionOrder([
        ...savedSectionOrder,
        ...DEFAULT_REPORT_SECTIONS.filter(
          (section) => !savedSectionOrder.includes(section),
        ),
      ]);
      setVisibleMetrics(next.visibleMetrics?.length ? next.visibleMetrics : DEFAULT_REPORT_METRICS);
      setVisualizations(normalizeReportVisualizations(next.visualizations));
    },
    [activeYear, period, setActiveYear],
  );

  const saveCurrentView = async (existingId?: string) => {
    if (!viewName.trim() && !selectedView?.name) return;
    setSavingView(true);
    try {
      const name = viewName.trim() || selectedView!.name;
      const id = await saveView(name, configuration, existingId);
      setSelectedViewId(id);
      setSaveDialogOpen(false);
      setViewName("");
      toast({ title: existingId ? "Report view updated" : "Report view saved", description: `“${name}” is available on any device.` });
    } catch (error) {
      console.error("Could not save report view", error);
      toast({
        variant: "destructive",
        title: "Could not save report view",
        description: "Your view was not saved. Please try again.",
      });
    } finally {
      setSavingView(false);
    }
  };

  const removeSelectedView = async () => {
    if (!selectedView) return;
    await deleteView(selectedView.id);
    setSelectedViewId(undefined);
    toast({ title: "Report view deleted" });
  };

  const moveSection = (section: ReportSectionId, direction: -1 | 1) => {
    setSectionOrder((current) => {
      const index = current.indexOf(section);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const dropSection = (event: DragEvent<HTMLLIElement>, target: ReportSectionId) => {
    event.preventDefault();
    if (!draggedSection || draggedSection === target) return;
    setSectionOrder((current) => {
      const next = current.filter((section) => section !== draggedSection);
      next.splice(next.indexOf(target), 0, draggedSection);
      return next;
    });
    setDraggedSection(null);
  };

  const openInCompare = () => {
    setSelectedAccountIds(accountIds);
    const startMonth = primaryRange.from.getMonth();
    const endMonth = primaryRange.to.getMonth();
    let preset = "custom";
    if (startMonth === 0 && endMonth === 11) preset = "full";
    else if (startMonth === 0 && endMonth === 5) preset = "h1";
    else if (startMonth === 6 && endMonth === 11) preset = "h2";
    else if (endMonth - startMonth === 2 && startMonth % 3 === 0) {
      preset = `q${startMonth / 3 + 1}`;
    } else {
      preset = "custom-dates";
    }
    const typeExclusions = includedCategoryKeys.length > 0
      ? []
      : categoryOptions
          .map((option) => option.value)
          .filter((value) => {
            const type = value.split(":", 1)[0];
            return !transactionTypes.includes(type as "income" | "expense");
          });
    window.localStorage.setItem(
      "ledgerly-report-compare-handoff",
      JSON.stringify({
        activeYear: primaryRange.from.getFullYear(),
        rangePreset: preset,
        startMonth,
        endMonth,
        customStartDate: format(primaryRange.from, "yyyy-MM-dd"),
        customEndDate: format(primaryRange.to, "yyyy-MM-dd"),
        includedCategoryKeys,
        excludedCategoryKeys: [
          ...new Set([
            ...excludedCategoryKeys,
            ...typeExclusions,
          ]),
        ],
      }),
    );
    router.push("/compare");
  };

  const sectionId = (section: ReportSectionId) => `${reportDomId}-${section}`;
  const comparisonLabel = comparisonRange ? rangeLabel(comparisonRange) : "";
  const hasActivity = currentAnalytics.financialTransactions.length > 0;

  const renderSummary = () => {
    const metricLabel = (metric: ReportMetricId) => {
      if (metric === "ending-balance" && categoryFiltersActive) return "Filtered ending balance";
      const largest =
        metric === "largest-expense"
          ? currentAnalytics.summary.largestExpense
          : metric === "largest-income"
            ? currentAnalytics.summary.largestIncome
            : null;
      return largest ? `${METRIC_LABELS[metric]}, ${largest.description}` : METRIC_LABELS[metric];
    };
    return (
      <ReportSection
        key="summary"
        id={sectionId("summary")}
        title={SECTION_LABELS.summary}
        data-testid="report-financial-summary"
        data-total-income={currentAnalytics.summary.income}
        data-total-expenses={currentAnalytics.summary.expenses}
        data-net-income={currentAnalytics.summary.net}
        data-transaction-count={currentAnalytics.summary.transactionCount}
      >
        <ReportTable
          label="Financial summary"
          columns={[
            { label: "Figure" },
            { label: "This period", numeric: true },
            ...(comparisonAnalytics
              ? [
                  { label: "Compared with", numeric: true, wide: true },
                  { label: "Change", numeric: true },
                ]
              : []),
          ]}
          rows={visibleMetrics.map((metric) => ({
            key: metric,
            total: metric === "net",
            cells: [
              metricLabel(metric),
              metricValue(metric, currentAnalytics, balances.endingBalance, budgetSummary.remaining),
              ...(comparisonAnalytics ? metricComparison(metric, currentAnalytics, comparisonAnalytics) : []),
            ],
          }))}
        />
      </ReportSection>
    );
  };

  const renderInsights = () =>
    insights.length > 0 ? (
      <ReportSection key="insights" id={sectionId("insights")} title={SECTION_LABELS.insights}>
        <p className="max-w-prose font-document text-[1.0625rem] leading-relaxed">{insights.join(" ")}</p>
      </ReportSection>
    ) : null;

  const statement = (
    kind: "income" | "expense",
    items: ReportAnalytics["incomeCategories"],
    movement: ReportCategoryMovement[],
  ) => {
    const lines = categoryLines(items, movement);
    if (lines.length === 0) return null;
    const title = kind === "income" ? "Income" : "Expenses";
    const type = visualizations[kind === "income" ? "income-breakdown" : "expense-breakdown"].type;
    const total = lines.reduce((sum, line) => sum + line.amount, 0);
    const comparisonTotal = lines.reduce((sum, line) => sum + line.comparison, 0);
    return (
      <div key={kind} className="mt-5 first:mt-0">
        <h4 className="font-semibold">{title}</h4>
        {type === "donut" ? <CategoryDonut data={items.map((item) => ({ name: item.category, amount: item.amount }))} ariaLabel={`${title} by category`} /> : null}
        <ReportTable
          label={`${title} by category`}
          columns={[
            { label: "Category" },
            { label: "Share", numeric: true, wide: true },
            { label: "Amount", numeric: true },
            ...(comparisonAnalytics
              ? [
                  { label: "Compared with", numeric: true, wide: true },
                  { label: "Change", numeric: true },
                ]
              : []),
          ]}
          rows={[
            ...lines.map((line) => ({
              key: line.category,
              cells: [
                line.category,
                <ShareCell key="share" share={line.share} bar={type !== "table" && type !== "donut"} />,
                formatMoney(line.amount),
                ...(comparisonAnalytics ? [formatMoney(line.comparison), moneyChange(line.amount - line.comparison)] : []),
              ],
            })),
            {
              key: "total",
              total: true,
              cells: [
                `Total ${title.toLowerCase()}`,
                "",
                formatMoney(total),
                ...(comparisonAnalytics ? [formatMoney(comparisonTotal), moneyChange(total - comparisonTotal)] : []),
              ],
            },
          ]}
        />
      </div>
    );
  };

  const renderCategoryBreakdown = () => {
    const income = statement("income", currentAnalytics.incomeCategories, incomeMovement);
    const expenses = statement("expense", currentAnalytics.expenseCategories, expenseMovement);
    if (!income && !expenses) return null;
    return (
      <ReportSection key="category-breakdown" id={sectionId("category-breakdown")} title={SECTION_LABELS["category-breakdown"]}>
        {income}
        {expenses}
      </ReportSection>
    );
  };

  const renderCashFlow = () => {
    if (!hasActivity) return null;
    const type = visualizations["cash-flow"].type;
    const figures = (
      <ReportTable
        label="Income and expenses over time"
        columns={[
          { label: "Period" },
          { label: "Income", numeric: true },
          { label: "Expenses", numeric: true },
          { label: "Net", numeric: true, wide: true },
        ]}
        rows={currentAnalytics.periods.map((point) => ({
          key: point.key,
          cells: [point.name, formatMoney(point.income), formatMoney(point.expense), formatMoney(point.net)],
        }))}
      />
    );
    return (
      <ReportSection key="cash-flow" id={sectionId("cash-flow")} title={SECTION_LABELS["cash-flow"]}>
        {type === "table" ? (
          figures
        ) : (
          <>
            <div id={`${reportDomId}-cash-flow-chart`} data-pdf-title={SECTION_LABELS["cash-flow"]}>
              <PeriodChart
                data={fillReportPeriods(currentAnalytics.periods, primaryRange, granularity).map((point) => ({ name: point.name, income: point.income, expense: point.expense }))}
                series={[
                  { key: "income", label: "Income", color: "hsl(var(--chart-1))" },
                  { key: "expense", label: "Expenses", color: "hsl(var(--chart-2))" },
                ]}
                type={type === "donut" ? "columns" : type}
                ariaLabel="Income and expenses for each period. The figures are in the table below."
              />
            </div>
            <details className="mt-2">
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm text-link md:min-h-8 print:hidden">Show the figures</summary>
              {figures}
            </details>
          </>
        )}
      </ReportSection>
    );
  };

  const renderCategoryMovement = () => {
    if (!comparisonAnalytics) return null;
    const changes = [
      ...expenseMovement.map((row) => ({ ...row, kind: "Expense" })),
      ...incomeMovement.map((row) => ({ ...row, kind: "Income" })),
    ]
      .filter((row) => Math.abs(row.change) >= 0.005)
      .sort((left, right) => Math.abs(right.change) - Math.abs(left.change))
      .slice(0, 12);
    if (changes.length === 0) return null;
    return (
      <ReportSection key="category-movement" id={sectionId("category-movement")} title={SECTION_LABELS["category-movement"]}>
        <ReportTable
          label="Largest changes"
          columns={[
            { label: "Category" },
            { label: "Type", wide: true },
            { label: "This period", numeric: true, wide: true },
            { label: "Compared with", numeric: true, wide: true },
            { label: "Change", numeric: true },
          ]}
          rows={changes.map((row) => ({
            key: `${row.kind}-${row.category}`,
            cells: [
              row.category,
              row.kind,
              formatMoney(row.current),
              formatMoney(row.comparison),
              `${moneyChange(row.change)}${row.percentChange === null ? "" : ` (${Math.abs(row.percentChange).toFixed(0)}%)`}`,
            ],
          }))}
        />
      </ReportSection>
    );
  };

  const budgetParents = hierarchicalBudgetRows.filter((row) => row.hasChildren).map((row) => row.path);
  const allBudgetLinesOpen = budgetParents.length > 0 && budgetParents.every((key) => expandedBudgetIds.has(key));
  const toggleBudgetRow = (key: string) =>
    setExpandedBudgetIds((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const renderBudgets = () => {
    const attributes = {
      "data-testid": "report-budget-variance",
      "data-budget-total": budgetSummary.budget,
      "data-actual-total": budgetSummary.actual,
      "data-variance-total": budgetSummary.actual - budgetSummary.budget,
    };
    if (budgetSummary.rows.length === 0) return null;
    return (
      <ReportSection
        key="budgets"
        id={sectionId("budgets")}
        title={SECTION_LABELS.budgets}
        note="Budgets are prorated to the dates of this report. Each expense counts once."
        actions={
          <>
            {budgetParents.length > 0 ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setExpandedBudgetIds(allBudgetLinesOpen ? new Set() : new Set(budgetParents))}
              >
                {allBudgetLinesOpen ? "Hide lines" : "Show all lines"}
              </Button>
            ) : null}
            <Select value={budgetSort} onValueChange={(value) => setBudgetSort(value as "adverse" | "percent-used")}>
              <SelectTrigger className="h-9 w-auto gap-2" aria-label="Order of budgets"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="adverse">Most over budget first</SelectItem>
                <SelectItem value="percent-used">Highest percent used first</SelectItem>
              </SelectContent>
            </Select>
          </>
        }
        {...attributes}
      >
        <ReportTable
          label="Budget and actual"
          columns={[
            { label: "Category" },
            { label: "Budget", numeric: true, wide: true },
            { label: "Actual", numeric: true },
            { label: "Used", numeric: true, wide: true },
            { label: "Difference", numeric: true },
            { label: "Projected", numeric: true, wide: true },
          ]}
          rows={[
            ...visibleBudgetRows.map((row) => {
              const key = row.path;
              const open = expandedBudgetIds.has(key);
              return {
                key: row.budgetId,
                depth: row.depth,
                cells: [
                  row.hasChildren ? (
                    <button
                      key="name"
                      type="button"
                      aria-expanded={open}
                      onClick={() => toggleBudgetRow(key)}
                      className="-my-1 inline-flex items-baseline gap-1.5 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <ChevronRight aria-hidden="true" className={cn("h-3.5 w-3.5 shrink-0 self-center print:hidden", open && "rotate-90")} />
                      {row.categoryName}
                    </button>
                  ) : (
                    <span key="name" className="pl-5 print:pl-0">{row.categoryName}</span>
                  ),
                  row.isUnbudgeted ? "No budget" : formatMoney(row.budget),
                  formatMoney(row.actual),
                  row.isUnbudgeted ? "" : `${row.percentUsed.toFixed(0)}%`,
                  row.isUnbudgeted ? "" : (
                    <span key="difference" className={cn(row.actual - row.budget > 0.004 && "text-destructive")}>
                      {budgetDifference(row.budget, row.actual)}
                    </span>
                  ),
                  formatMoney(row.projected),
                ],
              };
            }),
            {
              key: "total",
              total: true,
              cells: [
                "Total",
                formatMoney(budgetSummary.budget),
                formatMoney(budgetSummary.actual),
                `${budgetSummary.percentUsed.toFixed(0)}%`,
                budgetDifference(budgetSummary.budget, budgetSummary.actual),
                "",
              ],
            },
          ]}
        />
      </ReportSection>
    );
  };

  const renderBalances = () => {
    if (balances.accounts.length === 0) return null;
    return (
      <ReportSection
        key="balances"
        id={sectionId("balances")}
        title={categoryFiltersActive ? "Filtered account balances" : SECTION_LABELS.balances}
        note={categoryFiltersActive ? "Opening balances plus only the activity these filters allow, so these are not bank balances." : undefined}
      >
        <ReportTable
          label="Account balances"
          columns={[
            { label: "Account" },
            { label: "Starting", numeric: true, wide: true },
            { label: "Change", numeric: true },
            { label: "Ending", numeric: true },
          ]}
          rows={[
            ...balances.accounts.map((row) => ({
              key: row.accountId,
              cells: [row.accountName, formatMoney(row.startingBalance), moneyChange(row.change), formatMoney(row.endingBalance)],
            })),
            {
              key: "total",
              total: true,
              cells: ["Total", formatMoney(balances.startingBalance), moneyChange(balances.change), formatMoney(balances.endingBalance)],
            },
          ]}
        />
        <p className="mt-2 text-sm text-muted-foreground">
          Lowest {formatMoney(balances.lowestBalance)}, highest {formatMoney(balances.highestBalance)}, daily average {formatMoney(balances.averageDailyBalance)}.
        </p>
        {balances.daily.length > 1 ? (
          <div id={`${reportDomId}-balance-chart`} data-pdf-title="Total balance by day" className="report-chart mt-4">
            <AccountBalanceChart
              data={balances.daily.map((point) => ({ ...point, label: format(parseISO(point.date), "MMM d") }))}
              accountName={accountIds.length === 1 ? getAccountName(accountIds[0]) : "Selected accounts"}
              activeYear={primaryRange.to.getFullYear()}
              isLiability={false}
            />
          </div>
        ) : null}
      </ReportSection>
    );
  };

  const renderTransfers = () => {
    const { transfers } = currentAnalytics;
    if (!includeTransfers || transfers.count === 0) return null;
    return (
      <ReportSection key="transfers" id={sectionId("transfers")} title={SECTION_LABELS.transfers} note="Money moved between your own accounts. It is not income or an expense.">
        <ReportTable
          label="Transfers"
          columns={[
            { label: "Account" },
            { label: "In", numeric: true },
            { label: "Out", numeric: true },
            { label: "Net", numeric: true, wide: true },
          ]}
          rows={[
            ...transfers.byAccount.map((row) => ({
              key: row.accountId,
              cells: [row.accountName, formatMoney(row.transfersIn), formatMoney(row.transfersOut), moneyChange(row.net)],
            })),
            {
              key: "total",
              total: true,
              cells: ["Total", formatMoney(transfers.transfersIn), formatMoney(transfers.transfersOut), moneyChange(transfers.net)],
            },
          ]}
        />
      </ReportSection>
    );
  };

  const renderGoals = () => {
    if (processedGoals.length === 0) return null;
    const included = new Set(currentAnalytics.financialTransactions.map((transaction) => transaction.id));
    return (
      <ReportSection key="goals" id={sectionId("goals")} title={SECTION_LABELS.goals} note="Saved so far is today's figure, not the figure at the end of this period.">
        <ReportTable
          label="Goals"
          columns={[
            { label: "Goal" },
            { label: "This period", numeric: true, wide: true },
            { label: "Saved so far", numeric: true },
            { label: "Target", numeric: true, wide: true },
            { label: "Progress", numeric: true },
          ]}
          rows={processedGoals.map((goal) => {
            const saved = goal.autoTrackingActive ? goal.autoSavedAmount : goal.savedAmount;
            const contributed = goal.contributingTransactions
              .filter((transaction) => included.has(transaction.id))
              .reduce((sum, transaction) => sum + transactionAmount(transaction), 0);
            return {
              key: goal.id,
              cells: [
                goal.name,
                formatMoney(contributed),
                formatMoney(saved),
                formatMoney(goal.targetAmount),
                `${(goal.targetAmount > 0 ? (saved / goal.targetAmount) * 100 : 0).toFixed(0)}%`,
              ],
            };
          })}
        />
      </ReportSection>
    );
  };

  const renderEnvelopes = () => {
    if (activeEnvelopes.length === 0) return null;
    return (
      <ReportSection key="envelopes" id={sectionId("envelopes")} title={SECTION_LABELS.envelopes}>
        <ReportTable
          label="Envelopes"
          columns={[
            { label: "Envelope" },
            { label: "Funded", numeric: true, wide: true },
            { label: "Spent", numeric: true },
            { label: "Released", numeric: true, wide: true },
            { label: "Available", numeric: true },
            { label: "Status", wide: true },
          ]}
          rows={envelopeSummaries.map((summary) => ({
            key: summary.envelope.id,
            cells: [
              summary.envelope.name,
              formatMoney(summary.funded),
              formatMoney(summary.spent),
              formatMoney(summary.released),
              <span key="available" className={cn(summary.available < 0 && "text-destructive")}>{formatMoney(summary.available)}</span>,
              summary.status === "healthy" ? "On track" : summary.status === "underfunded" ? "Underfunded" : "Overspent",
            ],
          }))}
        />
      </ReportSection>
    );
  };

  const renderTransactions = () => {
    const { transactions } = currentAnalytics;
    if (transactions.length === 0) return null;
    const shown = transactions.slice(0, transactionLimit);
    return (
      <ReportSection key="transactions" id={sectionId("transactions")} title={SECTION_LABELS.transactions}>
        <ReportTable
          label="Transactions"
          columns={[
            { label: "Date", wide: true },
            { label: "Description" },
            { label: "Account", wide: true },
            { label: "Category", wide: true },
            { label: "Amount", numeric: true },
          ]}
          rows={shown.map((transaction) => {
            const date = format(parseISO(transaction.date), "MMM d, yyyy");
            const amount = Math.abs(transaction.amount);
            const out = transaction.type === "expense" || transaction.transferDirection === "out";
            return {
              key: transaction.id,
              cells: [
                <span key="date" className="whitespace-nowrap">{date}</span>,
                <span key="description">
                  {transaction.description}
                  <span className="block text-sm text-muted-foreground sm:hidden print:hidden">{date}, {transaction.type === "transfer" ? "Transfer" : transaction.category}</span>
                </span>,
                getAccountName(transaction.accountId),
                transaction.type === "transfer" ? "Transfer" : transaction.category,
                formatMoney(out ? -amount : amount),
              ],
            };
          })}
        />
        {transactions.length > shown.length ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span>First {shown.length} of {transactions.length} transactions.</span>
            <Button type="button" variant="outline" size="sm" className="print:hidden" onClick={() => setTransactionLimit(transactions.length)}>Show all</Button>
          </div>
        ) : null}
      </ReportSection>
    );
  };

  const sectionRenderers: Record<ReportSectionId, () => ReactNode> = {
    summary: renderSummary,
    "cash-flow": renderCashFlow,
    "category-breakdown": renderCategoryBreakdown,
    "category-movement": renderCategoryMovement,
    insights: renderInsights,
    budgets: renderBudgets,
    balances: renderBalances,
    transfers: renderTransfers,
    goals: renderGoals,
    envelopes: renderEnvelopes,
    transactions: renderTransactions,
  };

  if (loading) return <div role="status" aria-label="Loading the report" className="space-y-5"><Skeleton className="h-10" /><Skeleton className="h-96 max-w-[58rem]" /></div>;
  if (transactionsError) return <Alert variant="destructive"><AlertTitle>Report data is unavailable</AlertTitle><AlertDescription>{transactionsError.message}</AlertDescription></Alert>;

  const chosenSections = sectionOrder.filter((section) => visibleSections.includes(section));
  const renderedSections = chosenSections.map((section) => ({ section, content: sectionRenderers[section]() }));
  const emptySections = renderedSections.filter((item) => !item.content).map((item) => SECTION_LABELS[item.section].toLowerCase());
  const months = wholeMonths(primaryRange);
  const stepRange = (direction: -1 | 1) => {
    const from = addMonths(primaryRange.from, direction * months);
    return { from, to: endOfMonth(addMonths(from, months - 1)) };
  };
  const canStep = (direction: -1 | 1) => {
    const next = stepRange(direction);
    return next.from.getFullYear() === activeYear && next.to.getFullYear() === activeYear;
  };
  const filterCount =
    (transactionTypes.length === 2 ? 0 : 1) +
    (includedCategoryKeys.length > 0 ? 1 : 0) +
    (excludedCategoryKeys.length > 0 ? 1 : 0) +
    (includePending ? 1 : 0) +
    (includeTransfers ? 0 : 1);
  const categoryNames = (keys: string[]) =>
    keys.length > 3
      ? `${keys.length} categories`
      : keys.map((key) => categoryOptions.find((option) => option.value === key)?.label.replace(/^(Income|Expense)\s*[·•]\s*/i, "") ?? key).join(", ");
  const scope = [
    accountIds.length === 0 ? "All accounts" : accountIds.map((id) => getAccountName(id)).join(", "),
    transactionTypes.length === 2 ? "" : transactionTypes[0] === "income" ? "income only" : "expenses only",
    includedCategoryKeys.length > 0 ? `only ${categoryNames(includedCategoryKeys)}` : "",
    excludedCategoryKeys.length > 0 ? `without ${categoryNames(excludedCategoryKeys)}` : "",
    includePending ? "posted and pending" : "posted only",
  ].filter(Boolean).join(", ");
  const savedViews = views.filter((view) => view.configuration.reportPeriod === period);
  const chartType = (id: keyof ReportVisualizations, options: [ReportVisualizationType, string][]) => (
    <Select
      value={options.some(([value]) => value === visualizations[id].type) ? visualizations[id].type : "columns"}
      onValueChange={(value) => setVisualizations((current) => ({ ...current, [id]: { ...current[id], type: value as ReportVisualizationType } }))}
    >
      <SelectTrigger id={`${reportDomId}-chart-${id}`}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
    </Select>
  );
  const breakdownCharts: [ReportVisualizationType, string][] = [["columns", "Bars beside each share"], ["donut", "Donut above the table"], ["table", "Table only"]];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="flex w-full items-center gap-1 sm:w-auto">
          {months ? (
            <Button variant="outline" size="icon" aria-label="Earlier period" disabled={!canStep(-1)} onClick={() => setDateRange(stepRange(-1))}><ChevronLeft className="h-4 w-4" /></Button>
          ) : null}
          <Select
            value={matchingPreset(primaryRange, activeYear) ?? "custom"}
            onValueChange={(value) => {
              const next = getPresetRange(value, activeYear);
              if (next) setDateRange(next);
            }}
          >
            <SelectTrigger aria-label="Period" className="w-full min-w-0 sm:w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              {PRESETS.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              <SelectItem value="custom">Other dates</SelectItem>
            </SelectContent>
          </Select>
          {months ? (
            <Button variant="outline" size="icon" aria-label="Later period" disabled={!canStep(1)} onClick={() => setDateRange(stepRange(1))}><ChevronRight className="h-4 w-4" /></Button>
          ) : null}
        </div>
        <Popover>
          <PopoverTrigger asChild><Button variant="outline" className="font-normal">Dates</Button></PopoverTrigger>
          <PopoverContent align="start" className="w-auto p-0"><Calendar mode="range" defaultMonth={primaryRange.from} selected={dateRange} onSelect={setDateRange} numberOfMonths={1} /></PopoverContent>
        </Popover>
        <Select value={comparisonMode} onValueChange={(value) => setComparisonMode(value as ReportComparisonMode)}>
          <SelectTrigger aria-label="Compare with" className="min-w-0 flex-1 basis-[65%] sm:w-52 sm:flex-none"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No comparison</SelectItem>
            <SelectItem value="previous-period">Against the days before</SelectItem>
            <SelectItem value="previous-month">Against the month before</SelectItem>
            <SelectItem value="previous-quarter">Against the quarter before</SelectItem>
            <SelectItem value="previous-year">Against last year</SelectItem>
            <SelectItem value="custom">Against other dates</SelectItem>
          </SelectContent>
        </Select>
        {comparisonMode === "custom" ? (
          <Popover>
            <PopoverTrigger asChild><Button variant="outline" className="font-normal">{customComparison ? rangeLabel(customComparison) : "Choose comparison dates"}</Button></PopoverTrigger>
            <PopoverContent align="start" className="w-auto p-0"><Calendar mode="range" selected={customComparisonRange} onSelect={setCustomComparisonRange} numberOfMonths={1} /></PopoverContent>
          </Popover>
        ) : null}
        <div className="hidden w-40 sm:block">
          <SearchableMultiSelect options={accountOptions} selected={accountIds} onChange={setAccountIds} placeholder="All accounts" searchPlaceholder="Search accounts…" className="md:min-h-10" />
        </div>
        <Popover>
          <PopoverTrigger asChild><Button variant="outline" className="font-normal">{filterCount > 0 ? `Filters (${filterCount})` : "Filters"}</Button></PopoverTrigger>
          <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${reportDomId}-types`}>Show</Label>
              <Select value={transactionTypes.length === 2 ? "both" : transactionTypes[0]} onValueChange={(value) => setTransactionTypes(value === "both" ? ["income", "expense"] : [value as "income" | "expense"])}>
                <SelectTrigger id={`${reportDomId}-types`}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="both">Income and expenses</SelectItem><SelectItem value="income">Income only</SelectItem><SelectItem value="expense">Expenses only</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:hidden">
              <Label>Accounts</Label>
              <SearchableMultiSelect options={accountOptions} selected={accountIds} onChange={setAccountIds} placeholder="All accounts" searchPlaceholder="Search accounts…" />
            </div>
            <div className="space-y-1.5">
              <Label>Only these categories</Label>
              <CategoryMultiSelect options={categoryOptions} selected={includedCategoryKeys} onChange={(next) => { setIncludedCategoryKeys(next); setExcludedCategoryKeys((current) => current.filter((key) => !next.includes(key))); }} placeholder="All categories" searchPlaceholder="Search categories…" />
            </div>
            <div className="space-y-1.5">
              <Label>Leave out these categories</Label>
              <CategoryMultiSelect options={categoryOptions} selected={excludedCategoryKeys} onChange={(next) => { setExcludedCategoryKeys(next); setIncludedCategoryKeys((current) => current.filter((key) => !next.includes(key))); }} placeholder="None" searchPlaceholder="Search categories…" />
            </div>
            <Label className="flex min-h-11 items-center gap-3 font-normal md:min-h-8"><Checkbox checked={includePending} onCheckedChange={(checked) => setIncludePending(Boolean(checked))} /> Count pending bank entries</Label>
            <Label className="flex min-h-11 items-center gap-3 font-normal md:min-h-8"><Checkbox checked={includeTransfers} onCheckedChange={(checked) => setIncludeTransfers(Boolean(checked))} /> List transfers</Label>
            {filterCount > 0 ? (
              <Button variant="outline" size="sm" onClick={() => { setTransactionTypes(["income", "expense"]); setIncludedCategoryKeys([]); setExcludedCategoryKeys([]); setIncludePending(false); setIncludeTransfers(true); }}>Clear filters</Button>
            ) : null}
          </PopoverContent>
        </Popover>
        <div className="contents sm:flex sm:flex-wrap sm:gap-2 xl:ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="max-w-56 font-normal"><span className="truncate">{selectedView?.name ?? "Options"}</span><ChevronDown className="ml-2 h-4 w-4 shrink-0" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onSelect={() => setCustomizeOpen(true)}>Choose sections and charts…</DropdownMenuItem>
              <DropdownMenuItem onSelect={openInCompare}>Open these dates in Compare</DropdownMenuItem>
              <DropdownMenuSeparator />
              {savedViews.length > 0 ? (
                <DropdownMenuRadioGroup
                  value={selectedViewId ?? ""}
                  onValueChange={(value) => {
                    const view = views.find((candidate) => candidate.id === value);
                    if (!view) return;
                    setSelectedViewId(value);
                    applyConfiguration(view.configuration);
                  }}
                >
                  {savedViews.map((view) => <DropdownMenuRadioItem key={view.id} value={view.id}>{view.name}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              ) : null}
              <DropdownMenuItem disabled={viewsLoading} onSelect={() => { setViewName(""); setSaveDialogOpen(true); }}>Save this report as a view…</DropdownMenuItem>
              {selectedView ? (
                <>
                  <DropdownMenuItem onSelect={() => void saveCurrentView(selectedView.id)}>Update “{selectedView.name}”</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setSelectedViewId(undefined)}>Stop using “{selectedView.name}”</DropdownMenuItem>
                  <DropdownMenuItem className="text-destructive" onSelect={() => setDeleteViewOpen(true)}>Delete “{selectedView.name}”…</DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" className="font-normal" onClick={() => window.print()}>Print</Button>
          <ExportReportDialog transactions={currentAnalytics.transactions} dateRange={primaryRange} chartId={reportDomId} chartTitle={selectedView?.name ?? `${period} financial report`} pdfReport={pdfReport} />
        </div>
      </div>

      <ReportDocument
        id={reportDomId}
        layout={layout}
        title={selectedView?.name ?? `${period === "monthly" ? "Monthly" : "Yearly"} financial report`}
        facts={[
          rangeLabel(primaryRange),
          `${scope}. ${formatFinancialFreshness(reportFreshness)}.`,
          ...(comparisonRange ? [`Compared with ${comparisonLabel}.`] : []),
        ]}
        contents={renderedSections.filter((item) => item.content).map((item) => ({ id: sectionId(item.section), label: SECTION_LABELS[item.section] }))}
      >
        {renderedSections.map((item) => item.content)}
        {emptySections.length > 0 ? (
          <p className="mt-9 border-t pt-3 text-sm text-muted-foreground print:hidden">Nothing to show for this period: {emptySections.join(", ")}.</p>
        ) : null}
      </ReportDocument>

      <Dialog open={customizeOpen} onOpenChange={setCustomizeOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Sections and charts</DialogTitle>
            <DialogDescription>Changes show in the report right away. Save a view to keep them.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-8 md:grid-cols-2">
            <div>
              <h3 className="mb-1 font-semibold">Sections</h3>
              <ul className="border-t">
                {sectionOrder.map((section, index) => (
                  <li
                    key={section}
                    draggable
                    onDragStart={() => setDraggedSection(section)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => dropSection(event, section)}
                    onDragEnd={() => setDraggedSection(null)}
                    className={cn("flex items-center border-b", draggedSection === section && "opacity-50")}
                  >
                    <Label className="flex min-h-11 min-w-0 flex-1 items-center gap-3 font-normal md:min-h-9">
                      <Checkbox checked={visibleSections.includes(section)} onCheckedChange={(checked) => setVisibleSections((current) => (checked ? [...new Set([...current, section])] : current.filter((item) => item !== section)))} />
                      <span className="min-w-0">{SECTION_LABELS[section]}</span>
                    </Label>
                    <Button variant="ghost" size="icon" className="h-11 w-11 md:h-9 md:w-9" aria-label={`Move ${SECTION_LABELS[section]} up`} disabled={index === 0} onClick={() => moveSection(section, -1)}><ChevronUp className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" className="h-11 w-11 md:h-9 md:w-9" aria-label={`Move ${SECTION_LABELS[section]} down`} disabled={index === sectionOrder.length - 1} onClick={() => moveSection(section, 1)}><ChevronDown className="h-4 w-4" /></Button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="space-y-6">
              <div>
                <h3 className="mb-1 font-semibold">Figures in the summary</h3>
                <div className="border-t">
                  {ALL_METRICS.map((metric) => (
                    <Label key={metric} className="flex min-h-11 items-center gap-3 border-b font-normal md:min-h-9">
                      <Checkbox checked={visibleMetrics.includes(metric)} onCheckedChange={(checked) => setVisibleMetrics((current) => (checked ? [...current, metric] : current.filter((item) => item !== metric)))} />
                      {METRIC_LABELS[metric]}
                    </Label>
                  ))}
                </div>
              </div>
              <div className="space-y-3">
                <h3 className="font-semibold">Charts</h3>
                <div className="space-y-1.5"><Label htmlFor={`${reportDomId}-chart-cash-flow`}>Over time</Label>{chartType("cash-flow", [["columns", "Columns"], ["line", "Lines"], ["area", "Areas"], ["table", "Table only"]])}</div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${reportDomId}-group`}>One point for each</Label>
                  <Select value={granularity} onValueChange={(value) => setGranularity(value as ReportGranularity)}>
                    <SelectTrigger id={`${reportDomId}-group`}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="day">Day</SelectItem><SelectItem value="week">Week</SelectItem><SelectItem value="month">Month</SelectItem><SelectItem value="quarter">Quarter</SelectItem></SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5"><Label htmlFor={`${reportDomId}-chart-income-breakdown`}>Income by category</Label>{chartType("income-breakdown", breakdownCharts)}</div>
                <div className="space-y-1.5"><Label htmlFor={`${reportDomId}-chart-expense-breakdown`}>Expenses by category</Label>{chartType("expense-breakdown", breakdownCharts)}</div>
              </div>
            </div>
          </div>
          <DialogFooter><Button onClick={() => setCustomizeOpen(false)}>Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Save this report as a view</DialogTitle><DialogDescription>Keeps the dates, filters, comparison, sections and charts, on every device you sign in to.</DialogDescription></DialogHeader>
          <div className="space-y-2 py-2"><Label htmlFor={`${period}-view-name`}>Name</Label><Input id={`${period}-view-name`} value={viewName} onChange={(event) => setViewName(event.target.value)} autoFocus /></div>
          <DialogFooter><Button variant="outline" onClick={() => setSaveDialogOpen(false)}>Cancel</Button><Button disabled={!viewName.trim() || savingView} onClick={() => void saveCurrentView()}>{savingView ? "Saving…" : "Save view"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteViewOpen} onOpenChange={setDeleteViewOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Delete “{selectedView?.name}”?</DialogTitle><DialogDescription>Only the saved view is deleted. Your transactions and budgets stay as they are.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setDeleteViewOpen(false)}>Cancel</Button><Button variant="destructive" onClick={() => { setDeleteViewOpen(false); void removeSelectedView(); }}>Delete view</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
