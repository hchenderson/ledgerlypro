"use client";

import React, { useEffect, useMemo, useState } from "react";
import { endOfYear, format, startOfDay, startOfYear } from "date-fns";
import type { DateRange } from "react-day-picker";

import { DownloadPdfButton } from "@/components/reports/download-pdf-button";
import { PeriodChart } from "@/components/reports/financial-visualization";
import { ReportDocument, ReportSection, ReportTable, ShareCell, moneyChange } from "@/components/reports/report-document";
import { ReportFilterControls, describeReportScope, rangeLabel, safeRange } from "@/components/reports/report-filter-controls";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { calculateAccountBalanceBefore } from "@/lib/accounts";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { computeEOYReport } from "@/lib/eoy";
import { buildFinancialCategoryOptions } from "@/lib/financial-category";
import { formatFinancialFreshness, latestTransactionLedgerDate } from "@/lib/financial-freshness";
import { formatMoney } from "@/lib/format-money";
import { transactionDateToDate } from "@/lib/ledger-date";
import { buildReportComparisonRange, type ReportComparisonMode, type ReportFilterConfiguration } from "@/lib/report-analytics";
import type { Category, Goal, Transaction } from "@/types";

interface EOYReportProps {
  /** Every account. The report does its own account filtering. */
  allTransactions: Transaction[];
  categories: Category[];
  goals: Goal[];
  initialYear?: number;
}

const NO_FILTERS: Omit<ReportFilterConfiguration, "accountIds"> = {
  transactionTypes: ["income", "expense"],
  includedCategoryKeys: [],
  excludedCategoryKeys: [],
  includePending: false,
  includeTransfers: true,
};

const fullYear = (year: number) => ({ from: new Date(year, 0, 1), to: endOfYear(new Date(year, 0, 1)) });

export const EOYReport: React.FC<EOYReportProps> = ({
  allTransactions,
  categories,
  goals,
  initialYear,
}) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const { accounts, activeAccounts, getAccountName, primaryAccountId, selectedAccountIds } = useAccounts();
  const now = new Date();
  const [year, setYear] = useState(initialYear ?? now.getFullYear());
  const [dateRange, setDateRange] = useState<DateRange | undefined>(() => fullYear(year));
  const [comparisonMode, setComparisonMode] = useState<ReportComparisonMode>("none");
  const [customComparisonRange, setCustomComparisonRange] = useState<DateRange>();
  const [filters, setFilters] = useState<ReportFilterConfiguration>({ ...NO_FILTERS, accountIds: selectedAccountIds });
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiSummary, setAiSummary] = useState<{ text: string; scope: string } | null>(null);

  const showYear = (next: number) => {
    setYear(next);
    setDateRange(fullYear(next));
  };
  const changeDates = (next: DateRange | undefined) => {
    setDateRange(next);
    if (next?.from) setYear(next.from.getFullYear());
  };

  useEffect(() => {
    if (initialYear) {
      setYear(initialYear);
      setDateRange(fullYear(initialYear));
    }
  }, [initialYear]);

  // The accounts chosen at the top of the app are where this report starts.
  // Compared by value: the list is rebuilt whenever any account changes.
  const appAccountIds = selectedAccountIds.join("|");
  useEffect(() => {
    setFilters((current) => ({ ...current, accountIds: appAccountIds ? appAccountIds.split("|") : [] }));
  }, [appAccountIds]);

  const range = useMemo(() => safeRange(dateRange, fullYear(year)), [dateRange, year]);
  const comparisonRange = useMemo(
    () =>
      buildReportComparisonRange(
        range,
        comparisonMode,
        customComparisonRange?.from
          ? { from: customComparisonRange.from, to: customComparisonRange.to ?? customComparisonRange.from }
          : undefined,
      ),
    [comparisonMode, customComparisonRange, range],
  );
  const categoryOptions = useMemo(() => buildFinancialCategoryOptions(categories), [categories]);

  const data = useMemo(
    () => computeEOYReport(allTransactions, categories, year, { range, filters, defaultAccountId: primaryAccountId }),
    [allTransactions, categories, filters, primaryAccountId, range, year]
  );
  const comparison = useMemo(
    () =>
      comparisonRange
        ? computeEOYReport(allTransactions, categories, comparisonRange.from.getFullYear(), {
            range: comparisonRange,
            filters,
            defaultAccountId: primaryAccountId,
          })
        : null,
    [allTransactions, categories, comparisonRange, filters, primaryAccountId],
  );

  const openingBalanceForReportYear = useMemo(() => {
    const included = filters.accountIds.length === 0
      ? accounts
      : accounts.filter((account) => filters.accountIds.includes(account.id));
    const from = format(range.from, "yyyy-MM-dd");
    return included.reduce(
      (total, account) => total + calculateAccountBalanceBefore(account, allTransactions, from),
      0,
    );
  }, [accounts, allTransactions, filters.accountIds, range.from]);

  const monthlyChartData = useMemo(() => {
    let runningBalance = openingBalanceForReportYear;
  
    return data.monthly.map((m) => {
      const income = Number(m.income);
      const expenses = Number(m.expenses);
      const net = income - expenses;
  
      runningBalance += m.balanceChange;
  
      return {
        month: m.label,
        income,
        expenses,
        net,
        runningBalance,
      };
    });
  }, [data, openingBalanceForReportYear]);

  const totalGoals = goals.length;
  const completedGoals = goals.filter(
    (g) => g.savedAmount >= g.targetAmount
  ).length;

  const isFullYear =
    startOfDay(range.from).getTime() === startOfYear(range.from).getTime() &&
    startOfDay(range.to).getTime() === startOfDay(endOfYear(range.from)).getTime();
  // Some of the money is left out, so a running balance is not what the bank shows.
  const activityFiltered =
    filters.transactionTypes.length < 2 ||
    filters.includedCategoryKeys.length > 0 ||
    filters.excludedCategoryKeys.length > 0;
  // The written summary speaks of the year as a whole, so it is only offered for one.
  const canSummarize = isFullYear && !activityFiltered && !filters.includePending;
  const summaryScope = `${year}|${filters.accountIds.join(",")}`;
  const summaryText = canSummarize && aiSummary?.scope === summaryScope ? aiSummary.text : null;

  const handleGenerateSummary = async () => {
    try {
      if (!user) throw new Error('You must be signed in.');
      setIsGenerating(true);
      setAiSummary(null);
      const res = await authenticatedFetch(user, "/api/eoy-summary", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          year: data.year,
          totalIncome: data.totalIncome,
          totalExpenses: data.totalExpenses,
          net: data.net,
          topCategories: data.categories,
        }),
      });

      if (!res.ok) throw new Error("Failed to generate summary");
      const json = await res.json();
      setAiSummary({ text: json.summary, scope: summaryScope });
    } catch (err) {
      console.error(err);
      toast({ variant: "destructive", title: "The summary was not written", description: "Try again in a minute." });
    } finally {
      setIsGenerating(false);
    }
  };

  const possibleYears = useMemo(() => {
    if (!allTransactions.length) return [year];
    const years = allTransactions.map((t) => transactionDateToDate(t).getFullYear());
    const unique = Array.from(new Set(years));
    unique.sort((a, b) => a - b);
    return unique;
  }, [allTransactions, year]);

  const freshness = useMemo(
    () => formatFinancialFreshness(latestTransactionLedgerDate(allTransactions, {
      from: format(range.from, "yyyy-MM-dd"),
      to: format(range.to, "yyyy-MM-dd"),
    })),
    [allTransactions, range],
  );
  const endYear = range.to.getFullYear();
  const title = `End-of-Year Report – ${endYear === year ? year : `${year}–${endYear}`}`;
  const dates = isFullYear ? `Jan 1, ${year}–Dec 31, ${year}` : rangeLabel(range);
  const scope = describeReportScope(filters, getAccountName, categoryOptions);
  const closingBalance = monthlyChartData.at(-1)?.runningBalance ?? openingBalanceForReportYear;
  const span = isFullYear ? "year" : "period";
  const closingLabel = range.to < startOfDay(now) ? `Balance at the end of the ${span}` : "Latest balance";
  const balanceColumn = activityFiltered ? "Filtered balance" : "Balance";
  const balanceNote = activityFiltered
    ? "Filtered balances start from the real balance and add only the activity these filters allow, so they are not bank balances."
    : "";
  /** The comparison and the change, blank for figures that have none. */
  const against = (value: number, before: number | null) =>
    comparison ? (before === null ? ["", ""] : [formatMoney(before), moneyChange(value - before)]) : [];
  const figures: string[][] = [
    ["Income", formatMoney(data.totalIncome), ...against(data.totalIncome, comparison?.totalIncome ?? null)],
    ["Expenses", formatMoney(data.totalExpenses), ...against(data.totalExpenses, comparison?.totalExpenses ?? null)],
    ["Net", formatMoney(data.net), ...against(data.net, comparison?.net ?? null)],
    [`Balance at the start of the ${span}`, formatMoney(openingBalanceForReportYear), ...against(0, null)],
    [activityFiltered ? `Filtered balance at the end of the ${span}` : closingLabel, formatMoney(closingBalance), ...against(0, null)],
  ];
  const monthRows = monthlyChartData.map((month) => [
    month.month,
    formatMoney(month.income),
    formatMoney(month.expenses),
    formatMoney(month.net),
    formatMoney(month.runningBalance),
  ]);
  const monthTotals = ["Total", formatMoney(data.totalIncome), formatMoney(data.totalExpenses), formatMoney(data.net), ""];
  const categoryRows = useMemo(() => {
    const before = new Map(comparison?.categories.map((row) => [row.key, row]));
    const current = new Set(data.categories.map((row) => row.key));
    return [
      ...data.categories.map((row) => ({ ...row, before: before.get(row.key)?.total ?? 0 })),
      ...(comparison?.categories ?? [])
        .filter((row) => !current.has(row.key))
        .map((row) => ({ ...row, total: 0, percentageOfTotal: 0, before: row.total })),
    ];
  }, [comparison, data.categories]);
  const categoryTotals = against(data.totalExpenses, comparison?.totalExpenses ?? null);
  const comparisonColumns = comparison
    ? [{ label: "Compared with", numeric: true, wide: true }, { label: "Change", numeric: true }]
    : [];
  const goalsNote = totalGoals > 0
    ? `${completedGoals} of ${totalGoals} goals are complete today. Goal balances are not kept by date, so this is not a year-end figure.`
    : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Select value={String(year)} onValueChange={(value) => showYear(Number(value))}>
          <SelectTrigger aria-label="Report year" className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>{possibleYears.map((option) => <SelectItem key={option} value={String(option)}>{option}</SelectItem>)}</SelectContent>
        </Select>
        <ReportFilterControls
          idPrefix="eoy-report"
          activeYear={year}
          primaryRange={range}
          dateRange={dateRange}
          onDateRangeChange={changeDates}
          comparisonMode={comparisonMode}
          onComparisonModeChange={setComparisonMode}
          customComparisonRange={customComparisonRange}
          onCustomComparisonRangeChange={setCustomComparisonRange}
          accountOptions={activeAccounts.map((account) => ({ value: account.id, label: account.name }))}
          categoryOptions={categoryOptions}
          filters={filters}
          onFiltersChange={setFilters}
          showTransfers={false}
        />
        <Button variant="outline" className="font-normal" onClick={() => window.print()}>Print</Button>
        <DownloadPdfButton
          report={{
            title,
            dateRange: dates,
            generatedAt: format(new Date(), "PPP"),
            metadata: [
              { label: "Scope", value: scope },
              { label: "Data", value: freshness },
              ...(comparisonRange ? [{ label: "Comparison", value: rangeLabel(comparisonRange) }] : []),
            ],
            metrics: figures.map(([label, value]) => ({ label, value })),
            insights: [summaryText ?? "", goalsNote, balanceNote].filter(Boolean),
            tables: [
              ...(comparison ? [{
                title: "Compared with",
                columns: ["Figure", "This period", "Compared with", "Change"],
                rows: figures.slice(0, 3),
                summaryOnly: true,
              }] : []),
              { title: "Month by month", columns: ["Month", "Income", "Expenses", "Net", balanceColumn], rows: [...monthRows, monthTotals], totalRow: true, summaryOnly: true },
              {
                title: "Expenses by category",
                columns: ["Category", "Amount", "Share", ...(comparison ? ["Compared with", "Change"] : [])],
                rows: categoryRows.length ? [
                  ...categoryRows.map((row) => [row.name, formatMoney(row.total), `${row.percentageOfTotal.toFixed(1)}%`, ...against(row.total, row.before)]),
                  ["Total", formatMoney(data.totalExpenses), "", ...categoryTotals],
                ] : [],
                totalRow: true,
                summaryOnly: true,
              },
            ],
            chartElementIds: [],
          }}
        />
        {canSummarize ? (
          <Button variant="outline" className="font-normal" onClick={handleGenerateSummary} disabled={isGenerating} aria-busy={isGenerating}>
            {isGenerating ? "Writing…" : summaryText ? "Write the summary again" : "Write a summary with AI"}
          </Button>
        ) : null}
      </div>

      <ReportDocument
        id="eoy-report"
        title={title}
        facts={[dates, `${scope}. ${freshness}.`, ...(comparisonRange ? [`Compared with ${rangeLabel(comparisonRange)}.`] : [])]}
      >
        <ReportSection id="eoy-summary" title="Financial summary">
          <ReportTable
            label="Financial summary"
            columns={[
              { label: "Figure" },
              { label: isFullYear ? "Year" : "This period", numeric: true },
              ...comparisonColumns,
            ]}
            rows={figures.map((cells) => ({ key: cells[0], total: cells[0] === "Net", cells }))}
          />
          {goalsNote ? <p className="mt-2 text-sm text-muted-foreground">{goalsNote}</p> : null}
          {balanceNote ? <p className="mt-2 text-sm text-muted-foreground">{balanceNote}</p> : null}
        </ReportSection>
        <div aria-live="polite">
          {summaryText ? (
            <ReportSection id="eoy-narrative" title="The year in words" note="Written by AI from the figures in this report. Check it before you share it.">
              <p className="max-w-prose whitespace-pre-line font-document text-[1.0625rem] leading-relaxed">{summaryText}</p>
            </ReportSection>
          ) : null}
        </div>
        <ReportSection id="eoy-months" title="Month by month">
          <PeriodChart
            data={monthlyChartData.map((month) => ({ name: month.month, income: month.income, expenses: month.expenses }))}
            series={[
              { key: "income", label: "Income", color: "hsl(var(--chart-1))" },
              { key: "expenses", label: "Expenses", color: "hsl(var(--chart-2))" },
            ]}
            type="columns"
            ariaLabel={`Income and expenses for each month, ${dates}. The figures are in the table below.`}
          />
          <ReportTable
            label="Month by month"
            columns={[
              { label: "Month" },
              { label: "Income", numeric: true },
              { label: "Expenses", numeric: true },
              { label: "Net", numeric: true, wide: true },
              { label: balanceColumn, numeric: true, wide: true },
            ]}
            rows={[
              ...monthRows.map((cells) => ({ key: cells[0], cells })),
              { key: "total", total: true, cells: monthTotals },
            ]}
          />
        </ReportSection>
        {categoryRows.length ? (
          <ReportSection id="eoy-categories" title="Expenses by category">
            <ReportTable
              label="Expenses by category"
              columns={[{ label: "Category" }, { label: "Share", numeric: true, wide: true }, { label: "Amount", numeric: true }, ...comparisonColumns]}
              rows={[
                ...categoryRows.map((row) => ({
                  key: row.key,
                  cells: [row.name, <ShareCell key="share" share={row.percentageOfTotal} bar />, formatMoney(row.total), ...against(row.total, row.before)],
                })),
                { key: "total", total: true, cells: ["Total expenses", "", formatMoney(data.totalExpenses), ...categoryTotals] },
              ]}
            />
          </ReportSection>
        ) : null}
      </ReportDocument>
    </div>
  );
};
