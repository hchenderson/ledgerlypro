"use client";

import { useEffect, useState } from "react";
import { endOfQuarter, format, getQuarter, getYear, startOfQuarter } from "date-fns";
import { collection, onSnapshot } from "firebase/firestore";

import { DownloadPdfButton } from "@/components/reports/download-pdf-button";
import { GenerateQuarterlyReportDialog } from "@/components/reports/generate-quarterly-report-dialog";
import { ReportDocument, ReportSection, ReportTable, type ReportRow } from "@/components/reports/report-document";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { db } from "@/lib/firebase";
import { formatMoney } from "@/lib/format-money";
import { DEFAULT_REPORTING_TIME_ZONE, dateInTimeZone, ledgerDateToDate } from "@/lib/ledger-date";
import { buildHierarchicalReportBudgetRows } from "@/lib/report-analytics";
import type { ReportPdfData } from "@/lib/report-pdf";
import { cn } from "@/lib/utils";
import type { QuarterlyReport } from "@/types";

const quarterlyPeriodSortValue = (period: string) => {
  const match = /^Q([1-4])\s+(\d{4})$/.exec(period);
  return match ? Number(match[2]) * 10 + Number(match[1]) : 0;
};

const storedDate = (value: string, timeZone = DEFAULT_REPORTING_TIME_ZONE) =>
  format(ledgerDateToDate(dateInTimeZone(new Date(value), timeZone)), "MMM d, yyyy");

const percent = (value: number) => `${value.toFixed(1)}%`;

/** Everything the stored report says, worked out once for the page and the PDF. */
function readReport(report: QuarterlyReport) {
  const income = report.incomeCategories ?? Object.entries(report.incomeSummary).map(([name, total]) => ({ key: name, name, total }));
  const expenses = report.expenseCategories ?? Object.entries(report.expenseSummary).map(([name, total]) => ({ key: name, name, total }));
  const incomeLines = income.reduce((sum, row) => sum + row.total, 0);
  const expenseLines = expenses.reduce((sum, row) => sum + row.total, 0);
  const totalIncome = report.totalIncome ?? incomeLines;
  const totalExpenses = report.totalExpenses ?? expenseLines;
  const count = report.transactionCount;
  const reconciled =
    Math.abs(totalIncome - incomeLines) < 0.01 &&
    Math.abs(totalExpenses - expenseLines) < 0.01 &&
    Math.abs(totalIncome - totalExpenses - report.netIncome) < 0.01;
  const zone = report.effectiveFilters?.reportingTimeZone;
  const filters = report.effectiveFilters;
  const categories = !filters
    ? "category filters were not recorded"
    : [
        filters.includedCategoryKeys.length ? `${filters.includedCategoryKeys.length} categories` : "all categories",
        filters.excludedCategoryKeys.length ? `${filters.excludedCategoryKeys.length} left out` : "",
        "posted only",
      ].filter(Boolean).join(", ");
  return {
    income,
    expenses,
    totalIncome,
    totalExpenses,
    title: `Financial Report - ${report.period}`,
    covers: `Covers ${storedDate(report.startDate, zone)}–${storedDate(report.endDate, zone)}`,
    scope: `${report.accountLabel ?? "All accounts"}, ${categories}.`,
    made: `Generated ${format(new Date(report.createdAt.seconds * 1000), "MMM d, yyyy")}${report.revision && report.revision > 1 ? `, revision ${report.revision}` : ""}.`,
    reconciled,
    outdated: (report.calculationVersion ?? 0) < 4,
    figures: [
      ["Income", formatMoney(totalIncome)],
      ["Expenses", formatMoney(totalExpenses)],
      ["Net income", formatMoney(report.netIncome)],
      ["Savings rate", percent(report.kpis.savingsRate ?? (totalIncome > 0 ? (report.netIncome / totalIncome) * 100 : 0))],
      ["Expenses as a share of income", percent(report.kpis.expenseToIncomeRatio)],
      ["Average monthly net", formatMoney(report.kpis.averageMonthlyNet ?? report.netIncome / 3)],
      ["Transactions", count === undefined ? "Not recorded" : count.toLocaleString()],
      ["Average transaction", count ? formatMoney((totalIncome + totalExpenses) / count) : "Not recorded"],
    ] as [string, string][],
    budgets: buildHierarchicalReportBudgetRows(
      (report.budgetComparison ?? []).map((row, index) => ({ ...row, budgetId: row.budgetId ?? `${index}`, remaining: row.variance, projected: 0 })),
    ),
    goals: (report.goalsProgress ?? []).map((goal) => {
      const dated = goal.historicalProgressAvailable;
      return {
        name: goal.name,
        saved: dated ? (goal.historicalSavedAmount ?? 0) : (goal.currentSavedAmount ?? goal.savedAmount ?? 0),
        target: goal.targetAmount,
        progress: dated ? (goal.historicalProgress ?? 0) : (goal.currentProgress ?? goal.progress ?? 0),
        dated,
      };
    }),
  };
}

function reportPdf(report: QuarterlyReport): Omit<ReportPdfData, "transactions" | "accountName"> {
  const read = readReport(report);
  const lines = (title: string, rows: { name: string; total: number }[], total: number) => ({
    title,
    columns: ["Category", "Amount"],
    rows: [...rows.map((row) => [row.name, formatMoney(row.total)]), [`Total ${title.toLowerCase()}`, formatMoney(total)]],
    totalRow: true,
    summaryOnly: true,
  });
  const totals = report.budgetComparisonTotals;
  return {
    title: read.title,
    dateRange: read.covers,
    generatedAt: format(new Date(report.createdAt.seconds * 1000), "PPP"),
    metadata: [
      { label: "Accounts", value: report.accountLabel ?? "All accounts" },
      { label: "Check", value: read.reconciled ? "Totals reconciled" : "Totals do not reconcile. Generate this report again." },
    ],
    metrics: read.figures.map(([label, value]) => ({ label, value })),
    insights: [],
    tables: [
      lines("Income", read.income, read.totalIncome),
      lines("Expenses", read.expenses, read.totalExpenses),
      {
        title: "Budget and actual",
        columns: ["Category", "Budget", "Actual", "Remaining", "Used"],
        rows: [
          ...read.budgets.map((row) => [row.path, row.isUnbudgeted ? "" : formatMoney(row.budget), formatMoney(row.actual), row.isUnbudgeted ? "" : formatMoney(row.remaining), row.isUnbudgeted ? "" : `${row.percentUsed.toFixed(0)}%`]),
          ...(totals && report.budgetComparison?.length ? [["Total", formatMoney(totals.budget), formatMoney(totals.actual), formatMoney(totals.variance), `${totals.percentUsed.toFixed(0)}%`]] : []),
        ],
        totalRow: Boolean(totals),
        summaryOnly: true,
      },
      {
        title: "Goals",
        columns: ["Goal", "Saved", "Target", "Progress"],
        rows: read.goals.map((goal) => [goal.name, formatMoney(goal.saved), formatMoney(goal.target), `${goal.progress.toFixed(0)}%`]),
        summaryOnly: true,
      },
      ...(report.notes ? [{ title: "Notes", columns: [""], rows: [[report.notes]], summaryOnly: true }] : []),
    ],
    chartElementIds: [],
  };
}

function StoredReport({ report }: { report: QuarterlyReport }) {
  const read = readReport(report);
  const id = `report-${report.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const totals = report.budgetComparisonTotals;
  const categoryTable = (label: string, rows: { key: string; name: string; total: number }[], total: number) => (
    <div className="mt-5 first:mt-0">
      <h4 className="font-semibold">{label}</h4>
      <ReportTable
        label={label}
        columns={[{ label: "Category" }, { label: "Amount", numeric: true }]}
        rows={[
          ...rows.map((row): ReportRow => ({ key: row.key, cells: [row.name, formatMoney(row.total)] })),
          { key: "total", total: true, cells: [`Total ${label.toLowerCase()}`, formatMoney(total)] },
        ]}
      />
    </div>
  );
  return (
    <ReportDocument
      id={id}
      title={read.title}
      facts={[
        read.covers,
        `${read.scope} ${read.made}`,
        <span key="check" className={cn(!read.reconciled && "text-destructive")}>{read.reconciled ? "Totals reconciled" : "Totals do not reconcile. Generate this report again."}</span>,
        ...(read.outdated ? ["Made with an older calculation. Generate it again for current figures."] : []),
      ]}
    >
      <ReportSection id={`${id}-summary`} title="Financial summary">
        <ReportTable
          label="Financial summary"
          columns={[{ label: "Figure" }, { label: "Quarter", numeric: true }]}
          rows={read.figures.map(([label, value]) => ({ key: label, total: label === "Net income", cells: [label, value] }))}
        />
      </ReportSection>
      <ReportSection id={`${id}-categories`} title="Income and expenses by category">
        {categoryTable("Income", read.income, read.totalIncome)}
        {categoryTable("Expenses", read.expenses, read.totalExpenses)}
      </ReportSection>
      {read.budgets.length ? (
        <ReportSection id={`${id}-budgets`} title="Budget and actual">
          <ReportTable
            label="Budget and actual"
            columns={[
              { label: "Category" },
              { label: "Budget", numeric: true, wide: true },
              { label: "Actual", numeric: true },
              { label: "Remaining", numeric: true },
              { label: "Used", numeric: true, wide: true },
            ]}
            rows={[
              ...read.budgets.map((row) => ({
                key: row.budgetId,
                depth: row.depth,
                cells: [
                  row.categoryName,
                  row.isUnbudgeted ? "No budget" : formatMoney(row.budget),
                  formatMoney(row.actual),
                  row.isUnbudgeted ? "" : <span key="remaining" className={cn(row.remaining < -0.004 && "text-destructive")}>{formatMoney(row.remaining)}</span>,
                  row.isUnbudgeted ? "" : `${row.percentUsed.toFixed(0)}%`,
                ],
              })),
              ...(totals
                ? [{ key: "total", total: true, cells: ["Total", formatMoney(totals.budget), formatMoney(totals.actual), formatMoney(totals.variance), `${totals.percentUsed.toFixed(0)}%`] }]
                : []),
            ]}
          />
        </ReportSection>
      ) : null}
      {read.goals.length ? (
        <ReportSection id={`${id}-goals`} title="Goals" note={read.goals.some((goal) => !goal.dated) ? "Saved is the figure on the day this report was generated, not at the end of the quarter." : undefined}>
          <ReportTable
            label="Goals"
            columns={[{ label: "Goal" }, { label: "Saved", numeric: true }, { label: "Target", numeric: true, wide: true }, { label: "Progress", numeric: true }]}
            rows={read.goals.map((goal) => ({ key: goal.name, cells: [goal.name, formatMoney(goal.saved), formatMoney(goal.target), `${goal.progress.toFixed(0)}%`] }))}
          />
        </ReportSection>
      ) : null}
      {report.notes ? (
        <ReportSection id={`${id}-notes`} title="Notes">
          <p className="max-w-prose whitespace-pre-wrap font-document text-[1.0625rem] leading-relaxed">{report.notes}</p>
        </ReportSection>
      ) : null}
    </ReportDocument>
  );
}

export function QuarterlyReports() {
  const { user } = useAuth();
  const { allAccountsSelected, selectedAccountIds } = useAccounts();
  const { toast } = useToast();
  const [reports, setReports] = useState<QuarterlyReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const selected = reports.find((report) => report.id === selectedId) ?? reports[0];

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    return onSnapshot(
      collection(db, "users", user.uid, "reports"),
      (snapshot) => {
        setReports(
          snapshot.docs
            .map((item) => ({ ...item.data(), id: item.id }) as QuarterlyReport)
            .sort(
              (left, right) =>
                quarterlyPeriodSortValue(right.period) - quarterlyPeriodSortValue(left.period) ||
                (right.createdAt?.seconds ?? 0) - (left.createdAt?.seconds ?? 0) ||
                (left.accountLabel ?? "All accounts").localeCompare(right.accountLabel ?? "All accounts"),
            ),
        );
        setFailed(false);
        setLoading(false);
      },
      (error) => {
        console.error("Error listening to reports:", error);
        setFailed(true);
        setLoading(false);
      },
    );
  }, [user]);

  const generate = async (referenceDate: Date, notes: string | undefined, budgetIds: string[]) => {
    if (!user) return false;
    try {
      const response = await authenticatedFetch(user, "/api/reports/quarterly", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportYear: getYear(referenceDate),
          quarter: getQuarter(referenceDate),
          startDate: startOfQuarter(referenceDate).toISOString(),
          endDate: endOfQuarter(referenceDate).toISOString(),
          notes,
          budgetIds,
          accountIds: allAccountsSelected ? undefined : selectedAccountIds,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.report) throw new Error(result.error || "The report was not made.");
      setSelectedId(result.report.id);
      toast({ title: `${result.report.period} report generated` });
      return true;
    } catch (error) {
      console.error("Report generation error:", error);
      toast({
        variant: "destructive",
        title: "The report was not generated",
        description: error instanceof Error ? error.message : "Try again.",
      });
      return false;
    }
  };

  const remove = async (report: QuarterlyReport) => {
    if (!user) return;
    try {
      const response = await authenticatedFetch(user, "/api/reports/quarterly", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportId: report.id }),
      });
      if (!response.ok) throw new Error((await response.json()).error || "Try again.");
      toast({ title: `${report.period} report deleted` });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "The report was not deleted",
        description: error instanceof Error ? error.message : "Try again.",
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        {reports.length > 0 ? (
          <Select value={selected?.id} onValueChange={setSelectedId}>
            <SelectTrigger aria-label="Quarterly report" className="w-full sm:w-80"><SelectValue /></SelectTrigger>
            <SelectContent>
              {reports.map((report) => (
                <SelectItem key={report.id} value={report.id}>
                  {report.period}, {report.accountLabel ?? "All accounts"}{report.revision && report.revision > 1 ? `, revision ${report.revision}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {selected ? (
          <>
            <Button variant="outline" className="font-normal" onClick={() => window.print()}>Print</Button>
            <DownloadPdfButton report={reportPdf(selected)} />
            <Button variant="outline" className="font-normal text-destructive" onClick={() => setConfirmingDelete(true)}>Delete…</Button>
          </>
        ) : null}
        <div className="sm:ml-auto"><GenerateQuarterlyReportDialog onGenerate={generate} /></div>
      </div>

      {loading ? (
        <p role="status" className="text-muted-foreground">Loading reports…</p>
      ) : failed ? (
        <p role="alert" className="text-destructive">The quarterly reports could not be loaded. Reload the page to try again.</p>
      ) : selected ? (
        <StoredReport report={selected} />
      ) : (
        <p className="max-w-prose text-muted-foreground">No quarterly reports yet. A quarterly report keeps its figures as they were on the day you generate it, even if transactions change later.</p>
      )}

      {selected ? (
        <AlertDialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete the {selected.period} report?</AlertDialogTitle>
              <AlertDialogDescription>This cannot be undone. Your transactions and budgets stay as they are.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => void remove(selected)}>Delete report</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </div>
  );
}
