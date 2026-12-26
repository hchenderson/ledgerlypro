"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo } from "react";
import { endOfYear, format } from "date-fns";

import { EnvelopeSnapshot } from "@/components/dashboard/envelope-snapshot";
import { GoalProgress } from "@/components/dashboard/goal-progress";
import { InstructionsGuide } from "@/components/dashboard/instructions-guide";
import { RecurringCommitmentsList } from "@/components/dashboard/recurring-commitments-list";
import {
  AttentionSection,
  BudgetSection,
  CashSection,
  LatestTransactions,
  MonthSection,
  Section,
} from "@/components/home/home-sections";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useBudgets } from "@/hooks/use-budgets";
import { useCategories } from "@/hooks/use-categories";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useForwardForecast } from "@/hooks/use-forward-forecast";
import { useGoals } from "@/hooks/use-goals";
import { usePlaid } from "@/hooks/use-plaid";
import { useAllTransactions, useTransactionData } from "@/hooks/use-transactions";
import { isRecurringExpectationTransaction } from "@/lib/accounts";
import { buildBudgetTableRows } from "@/lib/budget-table";
import { isTransactionFinalized } from "@/lib/categorization";
import { computeDashboardAnalytics } from "@/lib/dashboard-analytics";
import type { DashboardCardId } from "@/lib/dashboard-preferences";
import { formatFinancialFreshness, latestTransactionLedgerDate } from "@/lib/financial-freshness";
import { formatWholeMoney } from "@/lib/format-money";
import { buildProcessedGoals } from "@/lib/goal-progress";
import {
  buildAttentionItems,
  buildCashPosition,
  buildFullMonths,
  buildMonthComparison,
  findUnbudgetedSpending,
} from "@/lib/home-summary";
import { transactionLedgerDate } from "@/lib/ledger-date";

const CashFlowChart = dynamic(
  () => import("@/components/home/cash-flow-chart").then((module) => module.CashFlowChart),
  { ssr: false, loading: () => <Skeleton className="h-72 w-full" /> },
);

function HomeSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading Home">
      <Skeleton className="h-10 w-full" />
      <div className="grid gap-10 lg:grid-cols-2">
        <Skeleton className="h-56" />
        <Skeleton className="h-56" />
      </div>
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

const BAND = "border-t border-rule pt-6";
const PAIR = "grid min-w-0 gap-x-14 gap-y-8 lg:grid-cols-2";

export default function DashboardPage() {
  const { goals: rawGoals, loading: goalsLoading } = useGoals();
  const { budgets, getBudgetDetails, loading: budgetsLoading } = useBudgets();
  const { categories, loading: categoriesLoading } = useCategories();
  const {
    accounts,
    selectedAccountIds,
    allAccountsSelected,
    filterTransactions,
    loading: accountsLoading,
  } = useAccounts();
  const { getSummaries: getEnvelopeSummaries, loading: envelopesLoading } = useEnvelopes();
  const { transactions, loading: transactionsLoading } = useTransactionData();
  const { transactions: allTransactions, loading: allLoading } = useAllTransactions({
    respectAccountFilter: false,
  });
  const { items: bankConnections } = usePlaid();
  const {
    showInstructions,
    loading: authLoading,
    activeYear,
    dashboardPreferences,
    uiLayout,
    budgetViewBasis,
  } = useAuth();
  const forecast = useForwardForecast(90);
  const isLoading =
    goalsLoading ||
    budgetsLoading ||
    categoriesLoading ||
    accountsLoading ||
    envelopesLoading ||
    transactionsLoading ||
    allLoading ||
    authLoading;

  const today = format(new Date(), "yyyy-MM-dd");
  // A past year is shown as it stood on its last day.
  const asOf = today.startsWith(`${activeYear}-`) ? today : `${activeYear}-12-31`;
  const filters = useMemo(
    () => ({
      includedCategoryKeys: dashboardPreferences.includedCategoryKeys,
      excludedCategoryKeys: dashboardPreferences.excludedCategoryKeys,
    }),
    [dashboardPreferences.excludedCategoryKeys, dashboardPreferences.includedCategoryKeys],
  );
  const scoped = useMemo(() => filterTransactions(allTransactions), [allTransactions, filterTransactions]);

  const cash = useMemo(
    () => buildCashPosition(accounts, allTransactions, allAccountsSelected ? [] : selectedAccountIds, asOf),
    [accounts, allAccountsSelected, allTransactions, asOf, selectedAccountIds],
  );
  const latestDate = useMemo(
    () => latestTransactionLedgerDate(transactions, { to: asOf }),
    [asOf, transactions],
  );
  const month = useMemo(
    () => (latestDate ? buildMonthComparison(scoped, latestDate, today, categories, filters) : null),
    [categories, filters, latestDate, scoped, today],
  );
  const year = useMemo(() => {
    const [asOfYear, asOfMonth, asOfDay] = asOf.split("-").map(Number);
    const date = new Date(asOfYear, asOfMonth - 1, asOfDay);
    return computeDashboardAnalytics(transactions, 0, date, date, categories, filters);
  }, [asOf, categories, filters, transactions]);
  const months = useMemo(
    () => buildFullMonths(scoped, asOf === today ? today : `${activeYear + 1}-01-01`, categories, filters),
    [activeYear, asOf, categories, filters, scoped, today],
  );

  const goals = useMemo(
    () =>
      buildProcessedGoals(
        rawGoals,
        categories,
        scoped,
        isLoading,
        new Map(getEnvelopeSummaries().map((summary) => [summary.envelope.id, summary.available])),
      ),
    [categories, getEnvelopeSummaries, isLoading, rawGoals, scoped],
  );

  const yearBudgets = useMemo(() => budgets.filter((budget) => budget.year === activeYear), [activeYear, budgets]);
  const budgetRows = useMemo(
    () =>
      buildBudgetTableRows(
        getBudgetDetails({
          activeBudgets: yearBudgets,
          transactions,
          categories,
          forDate: endOfYear(new Date(activeYear, 0, 1)),
          viewBasis: "yearly",
        }),
      ),
    [activeYear, categories, getBudgetDetails, transactions, yearBudgets],
  );
  const favorites = useMemo(
    () =>
      buildBudgetTableRows(
        getBudgetDetails({
          activeBudgets: yearBudgets,
          transactions,
          categories,
          forDate: new Date(activeYear, Number(asOf.slice(5, 7)) - 1, 1),
          viewBasis: budgetViewBasis,
        }),
      ).filter((row) => row.isFavorite),
    [activeYear, asOf, budgetViewBasis, categories, getBudgetDetails, transactions, yearBudgets],
  );
  const unbudgeted = useMemo(
    () => findUnbudgetedSpending(transactions, categories, budgetRows),
    [budgetRows, categories, transactions],
  );
  const attention = useMemo(
    () => buildAttentionItems({ transactions: allTransactions, budgetRows, unbudgeted, year: activeYear }),
    [activeYear, allTransactions, budgetRows, unbudgeted],
  );
  const latest = useMemo(
    () =>
      transactions
        .filter(
          (transaction) =>
            isTransactionFinalized(transaction) &&
            !isRecurringExpectationTransaction(transaction) &&
            transactionLedgerDate(transaction) <= asOf,
        )
        .slice(0, 8),
    [asOf, transactions],
  );

  if (isLoading && allTransactions.length === 0) return <HomeSkeleton />;

  const isVisible = (...cards: DashboardCardId[]) =>
    cards.some((card) => dashboardPreferences.visibleCards.includes(card));
  const showMonth = isVisible(
    "current-month-income",
    "current-month-expenses",
    "previous-month-income",
    "previous-month-expenses",
  );
  const showYear = isVisible("total-income", "total-expenses", "total-savings");
  const showCash = isVisible("balance");
  const filterCount = filters.includedCategoryKeys.length + filters.excludedCategoryKeys.length;
  const connected = bankConnections.filter((item) => item.status !== "disconnected");
  const troubled = connected.filter((item) =>
    ["needs-attention", "permission-expiring", "delayed"].includes(item.status),
  );
  const checked = connected
    .map((item) => item.lastSuccessfulSync)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  const attentionItems = troubled.length
    ? [
        {
          id: "bank",
          title: `${troubled.length} bank connection${troubled.length === 1 ? " needs" : "s need"} attention`,
          detail: "New transactions may be missing until it is fixed",
          amount: null,
          href: "/accounts",
        },
        ...attention,
      ]
    : attention;
  const rootBudgets = budgetRows
    .filter((row) => (row.depth ?? 0) === 0 && row.effectiveAllocationMinor > 0)
    .sort((left, right) => left.leafName.localeCompare(right.leafName, "en", { numeric: true }));

  return (
    <div className="min-w-0 space-y-7" data-layout={uiLayout}>
      <PageHeader
        title="Home"
        meta={
          <>
            {isVisible("last-updated") ? (
              <span>{formatFinancialFreshness(latestDate, `No posted activity in ${activeYear}`)}</span>
            ) : null}
            {connected.length > 0 ? (
              <span>
                {checked
                  ? `Bank feed checked ${new Date(checked).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" })}`
                  : "Bank feed not checked yet"}
              </span>
            ) : null}
          </>
        }
      />

      {allTransactions.length === 0 || showInstructions ? <InstructionsGuide /> : null}

      {filterCount > 0 ? (
        <p className="text-[0.9375rem]">
          Income and expense figures use {filterCount} category filter{filterCount === 1 ? "" : "s"}. Account balances and budgets do not.{" "}
          <Link href="/settings#home" className="text-link">Change filters</Link>
        </p>
      ) : null}

      {showCash || showMonth || showYear || isVisible("savings-rate") ? (
        <div className={PAIR}>
          {showCash ? <CashSection cash={cash} scope={allAccountsSelected ? null : "Selected accounts"} /> : null}
          {showMonth || showYear || isVisible("savings-rate") ? (
            <MonthSection
              month={showMonth ? month : null}
              year={activeYear}
              yearTotals={
                showYear || !showMonth || !month
                  ? { income: year.totalIncome, expenses: year.totalExpenses, net: year.totalIncome - year.totalExpenses }
                  : null
              }
              savingsRate={isVisible("savings-rate") && year.totalIncome > 0 ? year.savingsRate : null}
            />
          ) : null}
        </div>
      ) : null}

      <div className={BAND}><AttentionSection items={attentionItems} /></div>

      <div className={`${BAND} ${PAIR}`}>
        {isVisible("overview-chart") ? (
          <Section title="Income and expenses" aside={asOf === today ? "Last 12 full months" : String(activeYear)}>
            <CashFlowChart months={months} />
          </Section>
        ) : null}
        <BudgetSection title={`${activeYear} budget`} rows={rootBudgets} unbudgeted={unbudgeted} showTotal />
      </div>

      {isVisible("recent-transactions") ? (
        <div className={BAND}><LatestTransactions transactions={latest} /></div>
      ) : null}

      {isVisible("forward-analytics") ? (
        <div className={`${BAND} ${PAIR}`}>
          <div
            data-testid="dashboard-outlook"
            data-projected-income={forecast.totals.income}
            data-projected-expenses={forecast.totals.expenses}
            data-projected-net={forecast.totals.net}
            data-projected-ending-balance={forecast.projectedEndingBalance}
          >
            <Section
              title="Next 90 days, projected"
              aside={<Link href="/projections" className="text-link text-foreground">Open forecast</Link>}
            >
              {forecast.error ? (
                <p role="alert" className="mb-2 text-[0.9375rem] text-destructive">
                  Some data did not load, so this projection may be incomplete.
                </p>
              ) : null}
              <table className="w-full text-[length:var(--table-text)]">
                <tbody>
                  {([
                    ["Income", forecast.totals.income],
                    ["Expenses", forecast.totals.expenses],
                    ["Net", forecast.totals.net],
                    ["Projected balance at the end", forecast.projectedEndingBalance],
                  ] as const).map(([label, value], index) => (
                    <tr key={label} className={index === 3 ? "border-t border-foreground font-semibold" : "border-b last:border-b-0"}>
                      <th scope="row" className={`py-[var(--row-y)] text-left ${index === 3 ? "font-semibold" : "font-normal"}`}>{label}</th>
                      <td className="py-[var(--row-y)] text-right">{forecast.loading ? "…" : formatWholeMoney(value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[0.9375rem] text-muted-foreground">
                An estimate from your schedules and recent history, starting {format(forecast.contract.start, "MMMM d, yyyy")}.
              </p>
            </Section>
          </div>
          <Section title="Scheduled in the next 30 days" aside={<Link href="/recurring" className="text-link text-foreground">Open recurring</Link>}>
            {forecast.loading ? (
              <Skeleton className="h-32" />
            ) : (
              <RecurringCommitmentsList recurringFuture={forecast.recurringFuture} start={forecast.contract.start} />
            )}
          </Section>
        </div>
      ) : null}

      {(isVisible("savings-goals") && goals.length > 0) || (isVisible("favorite-budgets") && favorites.length > 0) ? (
        <div className={`${BAND} ${PAIR}`}>
          {isVisible("favorite-budgets") && favorites.length > 0 ? (
            <BudgetSection title={`Favorite budgets, ${budgetViewBasis === "yearly" ? "year" : "this month"}`} rows={favorites} />
          ) : null}
          {isVisible("savings-goals") && goals.length > 0 ? (
            <Section title="Goals" aside={<Link href="/goals" className="text-link text-foreground">Open goals</Link>}>
              <GoalProgress goals={goals} />
            </Section>
          ) : null}
        </div>
      ) : null}

      {isVisible("envelope-snapshot") ? <EnvelopeSnapshot /> : null}
    </div>
  );
}
