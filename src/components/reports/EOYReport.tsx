"use client";

import React, { useEffect, useMemo, useState } from "react";
import { format, startOfYear } from "date-fns";

import { DownloadPdfButton } from "@/components/reports/download-pdf-button";
import { PeriodChart } from "@/components/reports/financial-visualization";
import { ReportDocument, ReportSection, ReportTable, ShareCell } from "@/components/reports/report-document";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { transactionBalanceDelta } from "@/lib/accounts";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { computeEOYReport } from "@/lib/eoy";
import { formatFinancialFreshness, latestTransactionLedgerDate } from "@/lib/financial-freshness";
import { formatMoney } from "@/lib/format-money";
import { transactionDateToDate } from "@/lib/ledger-date";
import type { Category, Goal, Transaction } from "@/types";

interface EOYReportProps {
  allTransactions: Transaction[];
  categories: Category[];
  goals: Goal[];
  initialYear?: number;
  startingBalance?: number;
}

export const EOYReport: React.FC<EOYReportProps> = ({
  allTransactions,
  categories,
  goals,
  initialYear,
  startingBalance = 0,
}) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const {
    accounts,
    allAccountsSelected,
    selectedAccountIds,
  } = useAccounts();
  const now = new Date();
  const [year, setYear] = useState(initialYear ?? now.getFullYear());
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const accountScopeLabel = allAccountsSelected
    ? "All accounts"
    : selectedAccountIds
        .map(
          (accountId) =>
            accounts.find((account) => account.id === accountId)?.name,
        )
        .filter(Boolean)
        .join(", ") || "Selected accounts";
  
  useEffect(() => {
    if (initialYear) {
      setYear(initialYear);
    }
  }, [initialYear]);

  const data = useMemo(
    () => computeEOYReport(allTransactions, categories, year),
    [allTransactions, categories, year]
  );

  const openingBalanceForReportYear = useMemo(() => {
    const reportStart = startOfYear(new Date(year, 0, 1)).getTime();
    return allTransactions.reduce((balance, transaction) => {
      const transactionTime = transactionDateToDate(transaction).getTime();
      if (
        Number.isNaN(transactionTime) ||
        transactionTime >= reportStart
      ) {
        return balance;
      }
      return balance + transactionBalanceDelta(transaction);
    }, startingBalance);
  }, [allTransactions, startingBalance, year]);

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
      setAiSummary(json.summary);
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
    () => formatFinancialFreshness(latestTransactionLedgerDate(allTransactions, { from: `${year}-01-01`, to: `${year}-12-31` })),
    [allTransactions, year],
  );
  const title = `End-of-Year Report – ${data.year}`;
  const closingBalance = monthlyChartData.at(-1)?.runningBalance ?? openingBalanceForReportYear;
  const figures: [string, string][] = [
    ["Income", formatMoney(data.totalIncome)],
    ["Expenses", formatMoney(data.totalExpenses)],
    ["Net", formatMoney(data.net)],
    ["Balance at the start of the year", formatMoney(openingBalanceForReportYear)],
    [year < new Date().getFullYear() ? "Balance at the end of the year" : "Latest balance", formatMoney(closingBalance)],
  ];
  const monthRows = monthlyChartData.map((month) => [
    month.month,
    formatMoney(month.income),
    formatMoney(month.expenses),
    formatMoney(month.net),
    formatMoney(month.runningBalance),
  ]);
  const monthTotals = ["Total", formatMoney(data.totalIncome), formatMoney(data.totalExpenses), formatMoney(data.net), ""];
  const goalsNote = totalGoals > 0
    ? `${completedGoals} of ${totalGoals} goals are complete today. Goal balances are not kept by date, so this is not a year-end figure.`
    : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Select value={String(year)} onValueChange={(value) => setYear(Number(value))}>
          <SelectTrigger aria-label="Report year" className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>{possibleYears.map((option) => <SelectItem key={option} value={String(option)}>{option}</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="outline" className="font-normal" onClick={() => window.print()}>Print</Button>
        <DownloadPdfButton
          report={{
            title,
            dateRange: `Jan 1, ${year}–Dec 31, ${year}`,
            generatedAt: format(new Date(), "PPP"),
            metadata: [{ label: "Accounts", value: accountScopeLabel }, { label: "Data", value: freshness }],
            metrics: figures.map(([label, value]) => ({ label, value })),
            insights: [aiSummary ?? "", goalsNote].filter(Boolean),
            tables: [
              { title: "Month by month", columns: ["Month", "Income", "Expenses", "Net", "Balance"], rows: [...monthRows, monthTotals], totalRow: true, summaryOnly: true },
              {
                title: "Expenses by category",
                columns: ["Category", "Amount", "Share"],
                rows: data.categories.length ? [...data.categories.map((row) => [row.name, formatMoney(row.total), `${row.percentageOfTotal.toFixed(1)}%`]), ["Total", formatMoney(data.totalExpenses), ""]] : [],
                totalRow: true,
                summaryOnly: true,
              },
            ],
            chartElementIds: [],
          }}
        />
        <Button variant="outline" className="font-normal" onClick={handleGenerateSummary} disabled={isGenerating} aria-busy={isGenerating}>
          {isGenerating ? "Writing…" : aiSummary ? "Write the summary again" : "Write a summary with AI"}
        </Button>
      </div>

      <ReportDocument
        id="eoy-report"
        title={title}
        facts={[`Jan 1, ${year}–Dec 31, ${year}`, `${accountScopeLabel}, posted only. ${freshness}.`]}
      >
        <ReportSection id="eoy-summary" title="Financial summary">
          <ReportTable
            label="Financial summary"
            columns={[{ label: "Figure" }, { label: "Year", numeric: true }]}
            rows={figures.map(([label, value]) => ({ key: label, total: label === "Net", cells: [label, value] }))}
          />
          {goalsNote ? <p className="mt-2 text-sm text-muted-foreground">{goalsNote}</p> : null}
        </ReportSection>
        <div aria-live="polite">
          {aiSummary ? (
            <ReportSection id="eoy-narrative" title="The year in words" note="Written by AI from the figures in this report. Check it before you share it.">
              <p className="max-w-prose whitespace-pre-line font-document text-[1.0625rem] leading-relaxed">{aiSummary}</p>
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
            ariaLabel={`Income and expenses for each month of ${year}. The figures are in the table below.`}
          />
          <ReportTable
            label="Month by month"
            columns={[
              { label: "Month" },
              { label: "Income", numeric: true },
              { label: "Expenses", numeric: true },
              { label: "Net", numeric: true, wide: true },
              { label: "Balance", numeric: true, wide: true },
            ]}
            rows={[
              ...monthRows.map((cells) => ({ key: cells[0], cells })),
              { key: "total", total: true, cells: monthTotals },
            ]}
          />
        </ReportSection>
        {data.categories.length ? (
          <ReportSection id="eoy-categories" title="Expenses by category">
            <ReportTable
              label="Expenses by category"
              columns={[{ label: "Category" }, { label: "Share", numeric: true, wide: true }, { label: "Amount", numeric: true }]}
              rows={[
                ...data.categories.map((row) => ({
                  key: row.key,
                  cells: [row.name, <ShareCell key="share" share={row.percentageOfTotal} bar />, formatMoney(row.total)],
                })),
                { key: "total", total: true, cells: ["Total expenses", "", formatMoney(data.totalExpenses)] },
              ]}
            />
          </ReportSection>
        ) : null}
      </ReportDocument>
    </div>
  );
};
