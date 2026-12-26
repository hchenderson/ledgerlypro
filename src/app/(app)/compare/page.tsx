"use client";

import { useEffect, useMemo, useState } from "react";
import { format as formatDate } from "date-fns";

import { CategoryMultiSelect } from "@/components/category-selector";
import { ComparisonTrendChart, type ComparisonMetric } from "@/components/comparison/comparison-trend-chart";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { useCategories } from "@/hooks/use-categories";
import { useComparison } from "@/hooks/use-comparison";
import { useTransactionsForYears } from "@/hooks/use-transactions";
import {
  buildComparisonDateRanges,
  computeYearComparison,
  type ComparisonRangePreset,
} from "@/lib/comparison-analytics";
import { buildFinancialCategoryOptions } from "@/lib/financial-category";
import { formatFinancialFreshness, latestTransactionLedgerDate } from "@/lib/financial-freshness";
import { formatMoneyChange, formatWholeMoney } from "@/lib/format-money";
import { cn } from "@/lib/utils";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const PERIODS: Array<[ComparisonRangePreset, string]> = [
  ["ytd", "Year to date"],
  ["full", "Full year"],
  ["h1", "First half"],
  ["h2", "Second half"],
  ["q1", "Quarter 1"],
  ["q2", "Quarter 2"],
  ["q3", "Quarter 3"],
  ["q4", "Quarter 4"],
  ["custom", "Chosen months"],
  ["custom-dates", "Chosen dates"],
];
const METRICS = [["net", "Net"], ["income", "Income"], ["expenses", "Spending"]] as const;
const CATEGORY_LIMIT = 10;

/** Blank when there is nothing to divide by, so a new category never reads as a percentage. */
function percentText(percent: number | null) {
  if (percent === null) return "New";
  const rounded = Math.round(percent);
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${Math.abs(rounded)}%`;
}

export default function ComparePage() {
  const { activeYear, firstYear, setActiveYear } = useAuth();
  const {
    categories,
    loading: collectionsLoading,
  } = useCategories();
  const { comparisonYear, setComparisonYear } = useComparison();
  const [rangePreset, setRangePreset] = useState<ComparisonRangePreset>("ytd");
  const [startMonth, setStartMonth] = useState(0);
  const [endMonth, setEndMonth] = useState(11);
  const [customStartDate, setCustomStartDate] = useState(
    `${activeYear}-01-01`,
  );
  const [customEndDate, setCustomEndDate] = useState(
    `${activeYear}-12-31`,
  );
  const [metric, setMetric] = useState<ComparisonMetric>("net");
  const [categoryType, setCategoryType] = useState<"expense" | "income">("expense");
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [cumulative, setCumulative] = useState(false);
  const [includedCategoryKeys, setIncludedCategoryKeys] = useState<string[]>([]);
  const [excludedCategoryKeys, setExcludedCategoryKeys] = useState<string[]>([]);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    const withYear = (value: string, fallback: string) => {
      const suffix = /^\d{4}-(\d{2}-\d{2})$/.exec(value)?.[1];
      return suffix ? `${activeYear}-${suffix}` : fallback;
    };
    setCustomStartDate((current) =>
      withYear(current, `${activeYear}-01-01`),
    );
    setCustomEndDate((current) =>
      withYear(current, `${activeYear}-12-31`),
    );
  }, [activeYear]);

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    const oldestSuggestedYear = Math.min(firstYear, activeYear - 5);
    for (let year = activeYear - 1; year >= oldestSuggestedYear; year -= 1) {
      years.add(year);
    }
    return [...years].filter((year) => year !== activeYear).sort((a, b) => b - a);
  }, [activeYear, firstYear]);

  const selectedComparisonYear =
    comparisonYear && comparisonYear !== activeYear
      ? comparisonYear
      : (availableYears[0] ?? activeYear - 1);
  const {
    transactions: allTransactions,
    loading: transactionsLoading,
    error: transactionsError,
  } = useTransactionsForYears([activeYear, selectedComparisonYear]);
  const loading = collectionsLoading || transactionsLoading;

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("ledgerly-comparison-preferences");
      if (saved) {
        const preferences = JSON.parse(saved) as {
          rangePreset?: ComparisonRangePreset;
          startMonth?: number;
          endMonth?: number;
          metric?: ComparisonMetric;
          cumulative?: boolean;
          includedCategoryKeys?: string[];
          excludedCategoryKeys?: string[];
          customStartDate?: string;
          customEndDate?: string;
        };
        if (preferences.rangePreset) setRangePreset(preferences.rangePreset);
        if (Number.isInteger(preferences.startMonth)) setStartMonth(preferences.startMonth!);
        if (Number.isInteger(preferences.endMonth)) setEndMonth(preferences.endMonth!);
        if (preferences.metric) setMetric(preferences.metric);
        if (typeof preferences.cumulative === "boolean") setCumulative(preferences.cumulative);
        if (Array.isArray(preferences.includedCategoryKeys)) {
          setIncludedCategoryKeys(
            preferences.includedCategoryKeys.filter(
              (value): value is string => typeof value === "string",
            ),
          );
        }
        if (Array.isArray(preferences.excludedCategoryKeys)) {
          setExcludedCategoryKeys(
            preferences.excludedCategoryKeys.filter(
              (value): value is string => typeof value === "string",
            ),
          );
        }
        if (preferences.customStartDate) setCustomStartDate(preferences.customStartDate);
        if (preferences.customEndDate) setCustomEndDate(preferences.customEndDate);
      }
      const handoff = window.localStorage.getItem(
        "ledgerly-report-compare-handoff",
      );
      if (handoff) {
        const next = JSON.parse(handoff) as {
          activeYear?: number;
          rangePreset?: ComparisonRangePreset;
          startMonth?: number;
          endMonth?: number;
          includedCategoryKeys?: string[];
          excludedCategoryKeys?: string[];
          customStartDate?: string;
          customEndDate?: string;
        };
        if (Number.isInteger(next.activeYear)) {
          setActiveYear(next.activeYear!);
        }
        if (next.rangePreset) setRangePreset(next.rangePreset);
        if (Number.isInteger(next.startMonth)) setStartMonth(next.startMonth!);
        if (Number.isInteger(next.endMonth)) setEndMonth(next.endMonth!);
        if (Array.isArray(next.includedCategoryKeys)) {
          setIncludedCategoryKeys(
            next.includedCategoryKeys.filter(
              (value): value is string => typeof value === "string",
            ),
          );
        }
        if (Array.isArray(next.excludedCategoryKeys)) {
          setExcludedCategoryKeys(
            next.excludedCategoryKeys.filter(
              (value): value is string => typeof value === "string",
            ),
          );
        }
        if (next.customStartDate) setCustomStartDate(next.customStartDate);
        if (next.customEndDate) setCustomEndDate(next.customEndDate);
        window.localStorage.removeItem(
          "ledgerly-report-compare-handoff",
        );
      }
    } catch {
      // Ignore stale or malformed browser preferences and use safe defaults.
    } finally {
      setPreferencesLoaded(true);
    }
  }, [setActiveYear]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    window.localStorage.setItem(
      "ledgerly-comparison-preferences",
      JSON.stringify({ rangePreset, startMonth, endMonth, metric, cumulative, includedCategoryKeys, excludedCategoryKeys, customStartDate, customEndDate })
    );
  }, [cumulative, customEndDate, customStartDate, endMonth, excludedCategoryKeys, includedCategoryKeys, metric, preferencesLoaded, rangePreset, startMonth]);

  const categoryOptions = useMemo(
    () => buildFinancialCategoryOptions(categories),
    [categories],
  );

  const ranges = useMemo(
    () =>
      buildComparisonDateRanges({
        preset: rangePreset,
        primaryYear: activeYear,
        comparisonYear: selectedComparisonYear,
        startMonth,
        endMonth,
        primaryStartDate: new Date(`${customStartDate}T12:00:00`),
        primaryEndDate: new Date(`${customEndDate}T12:00:00`),
      }),
    [activeYear, customEndDate, customStartDate, endMonth, rangePreset, selectedComparisonYear, startMonth]
  );

  const analytics = useMemo(
    () =>
      computeYearComparison(
        allTransactions,
        activeYear,
        selectedComparisonYear,
        ranges,
        categories,
        excludedCategoryKeys,
        includedCategoryKeys,
      ),
    [activeYear, allTransactions, categories, excludedCategoryKeys, includedCategoryKeys, ranges, selectedComparisonYear]
  );

  const largestExpenseMover = useMemo(
    () => [...analytics.expenseCategories].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0],
    [analytics.expenseCategories]
  );

  const span = (range: { from: Date; to: Date }) => `${formatDate(range.from, "MMM d")} to ${formatDate(range.to, "MMM d, yyyy")}`;
  const { primary, comparison, deltas } = analytics;
  const hasAnyData = primary.transactionCount + comparison.transactionCount > 0;
  const filterCount = includedCategoryKeys.length + excludedCategoryKeys.length;
  const categoryRows = categoryType === "expense" ? analytics.expenseCategories : analytics.incomeCategories;
  const visibleCategories = showAllCategories ? categoryRows : categoryRows.slice(0, CATEGORY_LIMIT);

  const reset = () => {
    setRangePreset("ytd");
    setStartMonth(0);
    setEndMonth(11);
    setMetric("net");
    setCumulative(false);
    setCustomStartDate(`${activeYear}-01-01`);
    setCustomEndDate(`${activeYear}-12-31`);
    setIncludedCategoryKeys([]);
    setExcludedCategoryKeys([]);
    setComparisonYear(undefined);
  };

  if (loading) return <div className="space-y-6"><Skeleton className="h-10 w-72" /><Skeleton className="h-96" /></div>;
  if (transactionsError) return <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">The comparison could not load. Refresh to try again.</p>;

  const statement: Array<{ label: string; now: string; before: string; change: string; percent: string; tone?: "good" | "bad"; strong?: boolean }> = [
    { label: "Income", now: formatWholeMoney(primary.income), before: formatWholeMoney(comparison.income), change: formatMoneyChange(deltas.income.value), percent: percentText(deltas.income.percent) },
    { label: "Spending", now: formatWholeMoney(primary.expenses), before: formatWholeMoney(comparison.expenses), change: formatMoneyChange(deltas.expenses.value), percent: percentText(deltas.expenses.percent) },
    { label: "Net", now: formatWholeMoney(primary.net), before: formatWholeMoney(comparison.net), change: formatMoneyChange(deltas.net.value), percent: "", tone: deltas.net.value < 0 ? "bad" : "good", strong: true },
    { label: "Net per month", now: formatWholeMoney(primary.averageMonthlyNet), before: formatWholeMoney(comparison.averageMonthlyNet), change: formatMoneyChange(primary.averageMonthlyNet - comparison.averageMonthlyNet), percent: "" },
    { label: "Savings rate", now: `${primary.savingsRate.toFixed(1)}%`, before: `${comparison.savingsRate.toFixed(1)}%`, change: `${deltas.savingsRate.value < 0 ? "−" : "+"}${Math.abs(deltas.savingsRate.value).toFixed(1)} points`, percent: "" },
    { label: "Transactions", now: primary.transactionCount.toLocaleString("en-US"), before: comparison.transactionCount.toLocaleString("en-US"), change: `${deltas.transactionCount.value > 0 ? "+" : deltas.transactionCount.value < 0 ? "−" : ""}${Math.abs(deltas.transactionCount.value).toLocaleString("en-US")}`, percent: "" },
  ];
  const headCell = "py-2 pl-3 text-right text-sm font-medium text-muted-foreground";
  const cell = "whitespace-nowrap py-[var(--row-y)] pl-3 text-right tabular-nums";

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${activeYear} compared with ${selectedComparisonYear}`}
        meta={<span>{formatFinancialFreshness(latestTransactionLedgerDate(allTransactions))}</span>}
      />

      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <NativeSelect aria-label="Compare with" className="sm:w-auto" value={String(selectedComparisonYear)} onChange={(event) => setComparisonYear(Number(event.target.value))}>
            {[...new Set([selectedComparisonYear, ...availableYears])].sort((a, b) => b - a).map((year) => <option key={year} value={year}>With {year}</option>)}
          </NativeSelect>
          <NativeSelect aria-label="Period" className="sm:w-auto" value={rangePreset} onChange={(event) => setRangePreset(event.target.value as ComparisonRangePreset)}>
            {PERIODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </NativeSelect>
          {rangePreset === "custom" ? (
            <>
              <NativeSelect aria-label="First month" className="sm:w-auto" value={startMonth} onChange={(event) => setStartMonth(Number(event.target.value))}>{MONTHS.map((month, index) => <option key={month} value={index}>{month}</option>)}</NativeSelect>
              <NativeSelect aria-label="Last month" className="sm:w-auto" value={endMonth} onChange={(event) => setEndMonth(Number(event.target.value))}>{MONTHS.map((month, index) => <option key={month} value={index}>{month}</option>)}</NativeSelect>
            </>
          ) : null}
          {rangePreset === "custom-dates" ? (
            <>
              <Input aria-label="First date" type="date" className="sm:w-40" value={customStartDate} onChange={(event) => { if (event.target.value) setCustomStartDate(event.target.value); }} />
              <Input aria-label="Last date" type="date" className="sm:w-40" value={customEndDate} onChange={(event) => { if (event.target.value) setCustomEndDate(event.target.value); }} />
            </>
          ) : null}
          <Button variant="outline" onClick={() => setFiltersOpen(true)}>Categories{filterCount ? ` (${filterCount})` : ""}</Button>
          <Button variant="ghost" onClick={reset}>Reset</Button>
        </div>
        <p className="text-sm text-muted-foreground">{span(ranges.primary)}, against {span(ranges.comparison)}.</p>
        {filterCount > 0 ? (
          <p className="border-l-2 border-warning pl-3">
            {includedCategoryKeys.length ? `Only ${includedCategoryKeys.length} chosen categor${includedCategoryKeys.length === 1 ? "y is" : "ies are"} counted` : `${excludedCategoryKeys.length} categor${excludedCategoryKeys.length === 1 ? "y is" : "ies are"} left out`}
            {includedCategoryKeys.length && excludedCategoryKeys.length ? `, and ${excludedCategoryKeys.length} left out` : ""}, so these are not full totals.{" "}
            <button type="button" className="text-link" onClick={() => { setIncludedCategoryKeys([]); setExcludedCategoryKeys([]); }}>Count everything</button>
          </p>
        ) : null}
      </div>

      {!hasAnyData ? <p className="border-y border-rule py-8 text-muted-foreground">No transactions in either period. Choose another year or period.</p> : (
        <>
          <div className="grid gap-x-10 gap-y-6 xl:grid-cols-2">
            <section aria-labelledby="compare-totals" className="min-w-0">
              <h2 id="compare-totals" className="mb-1 font-semibold">Totals</h2>
              <table className="w-full text-[length:var(--table-text)]">
                <thead>
                  <tr className="border-b border-rule">
                    <th scope="col"><span className="sr-only">Measure</span></th>
                    <th scope="col" className={headCell}>{activeYear}</th>
                    <th scope="col" className={headCell}>{selectedComparisonYear}</th>
                    <th scope="col" className={headCell}>Change</th>
                    <th scope="col" className={cn(headCell, "hidden sm:table-cell")}><span className="sr-only">Percent change</span></th>
                  </tr>
                </thead>
                <tbody>
                  {statement.map((row) => (
                    <tr key={row.label} className={cn("border-b", row.strong && "border-t border-t-foreground font-semibold")}>
                      <th scope="row" className={cn("py-[var(--row-y)] text-left", row.strong ? "font-semibold" : "font-normal")}>{row.label}</th>
                      <td className={cell}>{row.now}</td>
                      <td className={cell}>{row.before}</td>
                      <td className={cn(cell, row.tone === "bad" && "text-destructive", row.tone === "good" && "text-positive")}>{row.change}</td>
                      <td className={cn(cell, "hidden text-muted-foreground sm:table-cell")}>{row.percent}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-sm">
                {activeYear} had the better net in {analytics.monthsWon} of {analytics.monthsCompared} month{analytics.monthsCompared === 1 ? "" : "s"}.
                {largestExpenseMover && largestExpenseMover.delta !== 0 ? ` The biggest change in spending was ${largestExpenseMover.category}, ${largestExpenseMover.delta > 0 ? "up" : "down"} ${formatWholeMoney(Math.abs(largestExpenseMover.delta))}.` : ""}
                {primary.largestExpense ? ` The largest single expense in ${activeYear} was ${primary.largestExpense.description}, ${formatWholeMoney(primary.largestExpense.amount)}.` : ""}
              </p>
            </section>

            <section aria-labelledby="compare-trend" className="min-w-0">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 id="compare-trend" className="font-semibold">By month</h2>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex min-h-9 items-center gap-2 text-sm"><Checkbox checked={cumulative} onCheckedChange={(checked) => setCumulative(checked === true)} /> Running total</label>
                  <Segmented label="Show" value={metric} options={METRICS} onChange={setMetric} />
                </div>
              </div>
              <ComparisonTrendChart data={analytics.monthly} primaryYear={activeYear} comparisonYear={selectedComparisonYear} metric={metric} cumulative={cumulative} />
            </section>
          </div>

          <section aria-labelledby="compare-categories">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <h2 id="compare-categories" className="font-semibold">By category</h2>
              <Segmented label="Category type" value={categoryType} options={[["expense", "Spending"], ["income", "Income"]] as const} onChange={(next) => { setCategoryType(next); setShowAllCategories(false); }} />
            </div>
            {categoryRows.length === 0 ? <p className="border-y border-rule py-8 text-muted-foreground">No {categoryType === "expense" ? "spending" : "income"} in either period.</p> : (
              <table className="w-full text-[length:var(--table-text)]">
                <thead>
                  <tr className="border-b border-rule">
                    <th scope="col" className="py-2 text-left text-sm font-medium text-muted-foreground">Category</th>
                    <th scope="col" className={headCell}>{activeYear}</th>
                    <th scope="col" className={headCell}>{selectedComparisonYear}</th>
                    <th scope="col" className={headCell}>Change</th>
                    <th scope="col" className={cn(headCell, "hidden md:table-cell")}><span className="sr-only">Percent change</span></th>
                    <th scope="col" className={cn(headCell, "hidden md:table-cell")}>Share of {activeYear}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleCategories.map((row) => {
                    const worse = categoryType === "expense" ? row.delta > 0 : row.delta < 0;
                    return (
                      <tr key={row.key} className="border-b">
                        <th scope="row" className="py-[var(--row-y)] text-left font-normal">{row.category}</th>
                        <td className={cell}>{formatWholeMoney(row.primary)}</td>
                        <td className={cell}>{formatWholeMoney(row.comparison)}</td>
                        <td className={cn(cell, worse && Math.round(row.delta) !== 0 && "text-destructive")}>{formatMoneyChange(row.delta)}</td>
                        <td className={cn(cell, "hidden text-muted-foreground md:table-cell")}>{percentText(row.percentChange)}</td>
                        <td className={cn(cell, "hidden text-muted-foreground md:table-cell")}>{Math.round(row.primaryShare)}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {categoryRows.length > CATEGORY_LIMIT ? <Button variant="outline" size="sm" className="mt-3" onClick={() => setShowAllCategories((shown) => !shown)}>{showAllCategories ? "Show fewer" : `Show all ${categoryRows.length}`}</Button> : null}
          </section>
        </>
      )}

      <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Categories to compare</DialogTitle>
            <DialogDescription>Applies to both years and is remembered on this device.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label>Count only</Label>
            <CategoryMultiSelect
              options={categoryOptions}
              selected={includedCategoryKeys}
              onChange={(next) => { setIncludedCategoryKeys(next); setExcludedCategoryKeys((current) => current.filter((key) => !next.includes(key))); }}
              placeholder="All categories"
              maxDisplayItems={4}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Leave out</Label>
            <CategoryMultiSelect
              options={categoryOptions}
              selected={excludedCategoryKeys}
              onChange={(next) => { setExcludedCategoryKeys(next); setIncludedCategoryKeys((current) => current.filter((key) => !next.includes(key))); }}
              placeholder="Nothing"
              maxDisplayItems={4}
            />
          </div>
          <DialogFooter><Button onClick={() => setFiltersOpen(false)}>Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
