"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { ChevronLeft, ChevronRight, MoreHorizontal, Search } from "lucide-react";

import { BudgetDialog, type BudgetFormValues } from "@/components/budgets/budget-dialog";
import { BudgetTable } from "@/components/budgets/budget-table";
import { DeleteBudgetsDialog, type BudgetDeletionRequest } from "@/components/budgets/delete-budgets-dialog";
import { EnvelopePlan } from "@/components/envelopes/envelope-plan";
import { FeatureGate } from "@/components/feature-gate";
import { ImportBudgetsDialog } from "@/components/import-budgets-dialog";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { useBudgets } from "@/hooks/use-budgets";
import { useCategories } from "@/hooks/use-categories";
import { useComparison } from "@/hooks/use-comparison";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { useTransactionsForYears } from "@/hooks/use-transactions";
import { exportBudgetsCsv } from "@/lib/budget-import";
import { budgetTableMatchesFilter, budgetTableSelectionIds, buildBudgetTableRows, defaultExpandedCategoryIds, filterBudgetTableRows, sortBudgetTableRows, visibleBudgetTableRows, type BudgetTableFilter, type BudgetTableRow, type BudgetTableSort } from "@/lib/budget-table";
import { formatFinancialFreshness, latestTransactionLedgerDate } from "@/lib/financial-freshness";
import { formatMoney } from "@/lib/format-money";
import { cn } from "@/lib/utils";
import type { Budget } from "@/types";

const FILTERS: ReadonlyArray<readonly [BudgetTableFilter, string]> = [
  ["all", "All budgets"],
  ["over-budget", "Over budget"],
  ["under-budget", "Within budget"],
  ["overallocated", "Lines exceed the limit"],
  ["unallocated", "Money not given to a line"],
  ["zero", "Zero budgets"],
  ["explicit", "Set directly"],
  ["calculated", "Totals of their lines"],
];

const SORTS: ReadonlyArray<readonly [BudgetTableSort, string]> = [
  ["hierarchy", "Category order"],
  ["name", "Name"],
  ["budgeted", "Budgeted"],
  ["actual", "Spent"],
  ["remaining", "Remaining"],
  ["utilized", "Percent used"],
];

const COLUMNS = [
  ["budgeted", "Budgeted"],
  ["actual", "Spent"],
  ["remaining", "Remaining"],
  ["utilized", "Used"],
  ["status", "Notes"],
  ["actions", "Actions"],
] as const;

const selectClass =
  "h-11 min-w-0 rounded-md border border-input bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-10";

function BudgetTableManagementView() {
  const { budgets, addBudget, updateBudget, toggleFavoriteBudget, loading: budgetsLoading, getBudgetDetails } = useBudgets();
  const { categories, loading: categoriesLoading } = useCategories();
  const { activeYear, budgetViewBasis, setBudgetViewBasis, budgetTablePreferences, setBudgetTablePreferences } = useAuth();
  const { isComparing, comparisonYear } = useComparison();
  const { transactions, loading: transactionsLoading } = useTransactionsForYears(comparisonYear ? [activeYear, comparisonYear] : [activeYear]);
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<BudgetTableFilter>("all");
  const [sort, setSort] = useState<BudgetTableSort>("hierarchy");
  const [expandedCategoryIds, setExpandedCategoryIds] = useState<Set<string>>(new Set());
  const [selectedBudgetIds, setSelectedBudgetIds] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ open: boolean; budget: Budget | null }>({ open: false, budget: null });
  const [deletion, setDeletion] = useState<BudgetDeletionRequest | null>(null);

  const isReadOnly = activeYear < new Date().getFullYear() || isComparing;
  const isYearly = budgetViewBasis === "yearly";
  const selectedDate = useMemo(() => new Date(activeYear, currentMonth, 1), [activeYear, currentMonth]);
  const activeYearBudgets = useMemo(() => budgets.filter((budget) => budget.year === activeYear), [activeYear, budgets]);
  const comparisonYearBudgets = useMemo(
    () => (comparisonYear ? budgets.filter((budget) => budget.year === comparisonYear) : []),
    [budgets, comparisonYear],
  );
  const tableRows = useMemo(
    () => buildBudgetTableRows(getBudgetDetails({
      activeBudgets: activeYearBudgets,
      comparisonBudgets: comparisonYearBudgets,
      transactions,
      categories,
      forDate: selectedDate,
      comparisonYear,
      viewBasis: budgetViewBasis,
    })),
    [activeYearBudgets, budgetViewBasis, categories, comparisonYear, comparisonYearBudgets, getBudgetDetails, selectedDate, transactions],
  );
  const matchingRows = useMemo(
    () => sortBudgetTableRows(filterBudgetTableRows(tableRows, query, filter), sort),
    [filter, query, sort, tableRows],
  );
  const isFiltering = Boolean(query.trim()) || filter !== "all";
  const visibleRows = useMemo(
    () => (isFiltering ? matchingRows : visibleBudgetTableRows(matchingRows, expandedCategoryIds)),
    [expandedCategoryIds, isFiltering, matchingRows],
  );
  const selectableIds = useMemo(() => budgetTableSelectionIds(visibleRows), [visibleRows]);

  const period = useMemo(() => {
    const month = String(currentMonth + 1).padStart(2, "0");
    return isYearly
      ? { from: `${activeYear}-01-01`, to: `${activeYear}-12-31` }
      : { from: `${activeYear}-${month}-01`, to: new Date(Date.UTC(activeYear, currentMonth + 1, 0)).toISOString().slice(0, 10) };
  }, [activeYear, currentMonth, isYearly]);
  // Only top-level rows are added up, because a parent already includes its lines.
  const totals = useMemo(() => {
    const roots = tableRows.filter((row) => !row.parentCategoryId);
    const allocationMinor = roots.reduce((sum, row) => sum + row.effectiveAllocationMinor, 0);
    const spendingMinor = roots.reduce((sum, row) => sum + (row.totalSpendingMinor ?? 0), 0);
    return {
      allocationMinor,
      spendingMinor,
      remainingMinor: allocationMinor - spendingMinor,
      progress: allocationMinor > 0 ? (spendingMinor / allocationMinor) * 100 : 0,
    };
  }, [tableRows]);
  const freshness = latestTransactionLedgerDate(transactions, period);

  useEffect(() => {
    const saved = budgetTablePreferences.expandedCategoryIds.filter((id) => tableRows.some((row) => row.categoryId === id));
    setExpandedCategoryIds(saved.length ? new Set(saved) : defaultExpandedCategoryIds(tableRows));
  }, [budgetTablePreferences.expandedCategoryIds, tableRows]);

  // Never leave a budget selected that is no longer on screen.
  useEffect(() => {
    setSelectedBudgetIds((current) => {
      const next = new Set([...current].filter((id) => selectableIds.includes(id)));
      return next.size === current.size ? current : next;
    });
  }, [selectableIds]);

  const saveView = (settings: Parameters<typeof setBudgetTablePreferences>[0]) => {
    void setBudgetTablePreferences(settings).catch(() =>
      toast({ variant: "destructive", title: "This view was not saved", description: "It still applies until you leave the page." }),
    );
  };
  const setExpanded = (next: Set<string>) => {
    setExpandedCategoryIds(next);
    saveView({ expandedCategoryIds: [...next] });
  };

  const downloadBudgets = (targets: Budget[], name: string) => {
    const url = URL.createObjectURL(new Blob([exportBudgetsCsv(targets, categories)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  };
  const downloadBackup = (targets: Budget[]) =>
    downloadBudgets(targets, `ledgerly-budget-backup-${new Date().toISOString().slice(0, 10)}.csv`);

  const editRow = (row: BudgetTableRow) => {
    const budget = budgets.find((item) => item.id === row.sourceBudgetIds?.[0]);
    if (budget) setEditing({ open: true, budget });
  };
  const saveBudget = async (values: BudgetFormValues, id?: string) => {
    if (id) await updateBudget(id, values);
    else await addBudget({ ...values, year: activeYear, isFavorite: false });
    toast({ title: id ? "Budget updated" : "Budget added" });
  };

  if (budgetsLoading || categoriesLoading || transactionsLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading budgets">
        <PageHeader title="Budgets" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Budgets"
        meta={<span>{formatFinancialFreshness(freshness, `No posted activity in ${isYearly ? activeYear : format(selectedDate, "MMMM yyyy")}`)}</span>}
        actions={
          <div className="flex flex-wrap gap-2">
            <ImportBudgetsDialog isReadOnly={isReadOnly}>
              <Button variant="outline" size="sm" disabled={isReadOnly}>Import budgets</Button>
            </ImportBudgetsDialog>
            <Button size="sm" disabled={isReadOnly} onClick={() => setEditing({ open: true, budget: null })}>New budget</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="px-2.5" aria-label="More budget actions"><MoreHorizontal className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={budgets.length === 0} onSelect={() => downloadBudgets(budgets, "ledgerly-budgets-export.csv")}>Export all budgets</DropdownMenuItem>
                <DropdownMenuItem asChild><Link href="/settings/budget-access">Budget access</Link></DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive" disabled={isReadOnly || activeYearBudgets.length === 0} onSelect={() => setDeletion({ scope: "year", ids: [], year: activeYear })}>Delete {activeYear} budgets…</DropdownMenuItem>
                <DropdownMenuItem className="text-destructive" disabled={isReadOnly || budgets.length === 0} onSelect={() => setDeletion({ scope: "all", ids: [] })}>Delete every budget…</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Show amounts by"
          value={budgetViewBasis}
          options={[["monthly", "Monthly"], ["yearly", "Yearly"]] as const}
          onChange={(value) => void setBudgetViewBasis(value)}
        />
        {isYearly ? (
          <span className="px-2 font-semibold">{activeYear}</span>
        ) : (
          <div className="flex items-center">
            <Button variant="ghost" size="icon" className="w-9" disabled={currentMonth === 0} onClick={() => setCurrentMonth((month) => month - 1)} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
            <span className="text-center md:min-w-32 font-semibold" aria-live="polite">{format(selectedDate, "MMMM yyyy")}</span>
            <Button variant="ghost" size="icon" className="w-9" disabled={currentMonth === 11} onClick={() => setCurrentMonth((month) => month + 1)} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
          </div>
        )}
        <div className="flex w-full flex-wrap gap-2 lg:ml-auto lg:w-auto">
          <div className="relative w-full md:w-auto md:flex-1 lg:w-56 lg:flex-none">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search categories" aria-label="Search budgets" className="pl-9" />
          </div>
          <select value={filter} onChange={(event) => setFilter(event.target.value as BudgetTableFilter)} aria-label="Filter budgets" className={cn(selectClass, "flex-1 md:flex-none")}>
            {FILTERS.map(([value, label]) => (
              <option key={value} value={value}>
                {value === "all" ? label : `${label} (${tableRows.filter((row) => budgetTableMatchesFilter(row, value)).length})`}
              </option>
            ))}
          </select>
          <Popover>
            <PopoverTrigger asChild><Button variant="outline">View</Button></PopoverTrigger>
            <PopoverContent align="end" className="w-64 space-y-4">
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Order by</span>
                <select value={sort} onChange={(event) => setSort(event.target.value as BudgetTableSort)} className={cn(selectClass, "w-full")}>
                  {SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <div className="flex gap-4 text-sm">
                <button type="button" className="text-link" onClick={() => setExpanded(new Set(tableRows.map((row) => row.categoryId)))}>Expand all</button>
                <button type="button" className="text-link" onClick={() => setExpanded(new Set(tableRows.filter((row) => !row.hasChildren).map((row) => row.categoryId)))}>Collapse all</button>
              </div>
              <fieldset className="hidden space-y-2 md:block">
                <legend className="mb-1 text-sm text-muted-foreground">Columns</legend>
                {COLUMNS.map(([id, label]) => (
                  <label key={id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={budgetTablePreferences.visibleColumns.includes(id)}
                      onCheckedChange={(checked) => saveView({
                        visibleColumns: checked === true
                          ? [...budgetTablePreferences.visibleColumns, id]
                          : budgetTablePreferences.visibleColumns.filter((column) => column !== id),
                      })}
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {activeYearBudgets.length > 0 && (isMobile || isFiltering) ? (
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[0.9375rem] text-muted-foreground">
          {isFiltering ? <span>All budgets:</span> : null}
          <span>Budgeted <span className="tabular-nums text-foreground">{formatMoney(totals.allocationMinor / 100)}</span></span>
          <span>Spent <span className="tabular-nums text-foreground">{formatMoney(totals.spendingMinor / 100)}</span></span>
          <span>
            Remaining{" "}
            <span className={cn("tabular-nums text-foreground", totals.remainingMinor < 0 && "text-destructive")}>
              {formatMoney(totals.remainingMinor / 100)}
            </span>
          </span>
          <span><span className="tabular-nums text-foreground">{Math.round(totals.progress)}%</span> used</span>
          {isFiltering ? (
            <button type="button" className="text-link text-foreground" onClick={() => { setQuery(""); setFilter("all"); }}>Clear filters</button>
          ) : null}
        </div>
      ) : null}

      {selectedBudgetIds.size > 0 ? (
        <div role="region" aria-label="Selected budgets" className="flex flex-wrap items-center gap-2 border-y border-rule bg-secondary px-3 py-2">
          <p className="mr-2 text-sm font-semibold">{selectedBudgetIds.size} selected</p>
          <Button size="sm" variant="outline" onClick={() => downloadBackup(activeYearBudgets.filter((budget) => selectedBudgetIds.has(budget.id)))}>Export</Button>
          <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" disabled={isReadOnly} onClick={() => setDeletion({ scope: "selected", ids: [...selectedBudgetIds] })}>Delete…</Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelectedBudgetIds(new Set())}>Clear selection</Button>
        </div>
      ) : null}

      {activeYearBudgets.length === 0 ? (
        <p className="border-y border-rule py-8 text-[0.9375rem] text-muted-foreground">
          No budgets for {activeYear} yet. Add one, or import a CSV.
        </p>
      ) : matchingRows.length === 0 ? (
        <p className="border-y border-rule py-8 text-[0.9375rem] text-muted-foreground">No budgets match.</p>
      ) : (
        <BudgetTable
          rows={visibleRows}
          totals={isFiltering ? null : totals}
          expandedCategoryIds={expandedCategoryIds}
          selectedBudgetIds={selectedBudgetIds}
          selectableIds={selectableIds}
          visibleColumns={new Set(budgetTablePreferences.visibleColumns)}
          isReadOnly={isReadOnly}
          isMobile={isMobile}
          onToggleExpanded={(id) => {
            const next = new Set(expandedCategoryIds);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            setExpanded(next);
          }}
          onToggleSelected={(id) => setSelectedBudgetIds((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })}
          onToggleAll={(selected) => setSelectedBudgetIds(new Set(selected ? selectableIds : []))}
          onEdit={editRow}
          onFavorite={(row) => { const id = row.sourceBudgetIds?.[0]; if (id) void toggleFavoriteBudget(id); }}
        />
      )}

      <BudgetDialog
        open={editing.open}
        onOpenChange={(open) => setEditing((current) => ({ ...current, open }))}
        budget={editing.budget}
        year={activeYear}
        yearBudgets={activeYearBudgets}
        categories={categories}
        isReadOnly={isReadOnly}
        onSave={saveBudget}
        onDelete={(budget) => setDeletion({ scope: "selected", ids: [budget.id] })}
      />
      <DeleteBudgetsDialog
        request={deletion}
        budgets={budgets}
        onClose={() => setDeletion(null)}
        onDownloadBackup={downloadBackup}
        onDeleted={({ deletedCount }) => {
          setSelectedBudgetIds(new Set());
          toast({ title: `${deletedCount} ${deletedCount === 1 ? "budget" : "budgets"} deleted` });
        }}
      />
    </div>
  );
}

function BudgetsPageContent() {
  const { budgetingMode, setBudgetingMode } = useAuth();
  const { categories } = useCategories();

  if (budgetingMode === "tracking") {
    return (
      <div className="space-y-8">
        <BudgetTableManagementView />
        <p className="border-t border-rule pt-4 text-[0.9375rem] text-muted-foreground">
          You are tracking spending against limits. You can also set real money aside in envelopes.{" "}
          <Link href="/settings#budgeting-method" className="text-link text-foreground">Change budgeting method</Link>
        </p>
      </div>
    );
  }

  return (
    <Tabs defaultValue="envelopes" className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <TabsList className="grid h-auto min-h-11 w-full grid-cols-2 sm:w-auto">
          <TabsTrigger value="envelopes" className="min-h-10">
            Envelope plan
          </TabsTrigger>
          <TabsTrigger value="limits" className="min-h-10">
            Spending limits
          </TabsTrigger>
        </TabsList>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void setBudgetingMode("tracking")}
        >
          Use tracking mode only
        </Button>
      </div>
      <TabsContent value="envelopes" className="mt-0">
        <EnvelopePlan categories={categories} />
      </TabsContent>
      <TabsContent value="limits" className="mt-0">
        <BudgetTableManagementView />
      </TabsContent>
    </Tabs>
  );
}

export default function BudgetsPage() {
    return (
        <FeatureGate>
            <BudgetsPageContent />
        </FeatureGate>
    )
}
