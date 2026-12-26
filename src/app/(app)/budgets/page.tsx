
"use client";

import { useState, useMemo, useEffect, useRef } from 'react';
import { useBudgets } from '@/hooks/use-budgets';
import { useCategories } from '@/hooks/use-categories';
import { useTransactionsForYears } from '@/hooks/use-transactions';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { PlusCircle, Target, Trash2, Edit, ChevronLeft, ChevronRight, ChevronDown, WalletCards, UsersRound, FileUp, Search, Download, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogClose
} from '@/components/ui/dialog';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { CategorySelector } from '@/components/category-selector';
import { useToast } from '@/hooks/use-toast';
import type { Budget, Category, SubCategory } from '@/types';
import { FeatureGate } from '@/components/feature-gate';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useAuth } from '@/hooks/use-auth';
import { useComparison } from '@/hooks/use-comparison';
import { EnvelopePlan } from '@/components/envelopes/envelope-plan';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ExportBudgetsButton, ImportBudgetsDialog } from '@/components/import-budgets-dialog';
import { budgetAnnualMinor, convertBudgetBasisMinor, type BudgetViewBasis } from '@/lib/budget-calculations';
import { minorToMajor, parseMoneyToMinor } from '@/lib/money';
import { Checkbox } from '@/components/ui/checkbox';
import { BudgetTable } from '@/components/budgets/budget-table';
import { buildBudgetTableRows, budgetTableSelectionIds, defaultExpandedCategoryIds, filterBudgetTableRows, sortBudgetTableRows, visibleBudgetTableRows, type BudgetTableFilter, type BudgetTableSort } from '@/lib/budget-table';
import { formatFinancialFreshness, latestTransactionLedgerDate } from '@/lib/financial-freshness';
import { deletionConfirmationPhrase, deletionTargetBudgets, type BudgetDeletionScope } from '@/lib/budget-deletion';
import { exportBudgetsCsv } from '@/lib/budget-import';

const budgetFormSchema = z.object({
  categoryId: z.string().min(1, 'Please select a category.'),
  amount: z.coerce.number().positive('Amount must be a positive number.'),
  period: z.enum(['monthly', 'yearly']),
  annualAmountMinor: z.number().int().nonnegative().optional(),
  allocationBehavior: z.enum(['limit', 'additive']),
});

type BudgetFormValues = z.infer<typeof budgetFormSchema>;

function BudgetDialog({ budget, onSave, children, isReadOnly }: { budget?: Budget, onSave: (values: BudgetFormValues, id?: string) => void, children: React.ReactNode, isReadOnly: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  const { categories } = useCategories();
  const { budgets } = useBudgets();
  const { activeYear } = useAuth();
  const { toast } = useToast();
  const annualAnchorRef = useRef<number | undefined>(undefined);

  const form = useForm<BudgetFormValues>({
    resolver: zodResolver(budgetFormSchema),
    defaultValues: budget ? {
      categoryId: budget.categoryId,
      amount: budget.amount,
      period: budget.period,
      annualAmountMinor: budget.annualAmountMinor,
      allocationBehavior: budget.allocationBehavior ?? 'limit',
    } : {
      categoryId: '',
      amount: 0,
      period: 'monthly',
      annualAmountMinor: undefined,
      allocationBehavior: 'limit',
    }
  });

  useEffect(() => {
    if (isOpen) {
        form.reset(budget ? {
          categoryId: budget.categoryId,
          amount: budget.amount,
          period: budget.period,
          annualAmountMinor: budget.annualAmountMinor,
          allocationBehavior: budget.allocationBehavior ?? 'limit',
        } : {
          categoryId: '',
          amount: 0,
          period: 'monthly',
          annualAmountMinor: undefined,
          allocationBehavior: 'limit',
        });
        annualAnchorRef.current = budget ? budgetAnnualMinor(budget) : 0;
    }
  }, [isOpen, budget, form]);

  const formatCurrency = (minor: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(minor / 100);
  const watchedAmount = form.watch('amount');
  const watchedPeriod = form.watch('period');
  const displayedAnnualMinor = annualAnchorRef.current
    ?? (Number.isFinite(Number(watchedAmount)) ? (watchedPeriod === 'yearly' ? Math.round(Number(watchedAmount) * 100) : Math.round(Number(watchedAmount) * 1200)) : 0);
  const displayedMonthlyMinor = Math.floor(displayedAnnualMinor / 12);

  const handlePeriodChange = (nextPeriod: BudgetViewBasis) => {
    const currentPeriod = form.getValues('period');
    if (currentPeriod === nextPeriod) return;
    const currentAmountMinor = parseMoneyToMinor(String(form.getValues('amount')));
    const converted = convertBudgetBasisMinor(
      currentAmountMinor,
      currentPeriod,
      nextPeriod,
      annualAnchorRef.current,
    );
    annualAnchorRef.current = converted.annualAmountMinor;
    form.setValue('period', nextPeriod, { shouldValidate: true });
    form.setValue('amount', minorToMajor(converted.amountMinor), { shouldValidate: true });
    form.setValue('annualAmountMinor', converted.annualAmountMinor);
  };

  const onSubmit = (data: BudgetFormValues) => {
    if (isReadOnly) return;
    onSave({ ...data, annualAmountMinor: annualAnchorRef.current }, budget?.id);
    const categoryName = categories.find(c => c.id === data.categoryId)?.name || 'the';
    toast({
      title: budget ? 'Budget Updated' : 'Budget Created',
      description: `Your budget for the "${categoryName}" category has been successfully saved for ${activeYear}.`,
    });
    setIsOpen(false);
  };
  
  const budgetsForActiveYear = useMemo(() => budgets.filter(b => b.year === activeYear), [budgets, activeYear]);

  const expenseCategories = useMemo(() => {
      const budgetedCategoryIds = new Set(budgetsForActiveYear.filter(b => b.id !== budget?.id).map(b => b.categoryId));
      
      const flatten = (cats: (Category | SubCategory)[]): { id: string; name: string, disabled: boolean }[] => {
          return cats.reduce<{ id: string; name: string, disabled: boolean }[]>((acc, cat) => {
              const isDisabled = budgetedCategoryIds.has(cat.id);
              acc.push({ id: cat.id, name: cat.name, disabled: isDisabled });
              if (cat.subCategories) {
                  acc.push(...flatten(cat.subCategories));
              }
              return acc;
          }, []);
      };
      
      const getExpenseCategories = (cats: Category[]) => {
          const expenseCats: (Category | SubCategory)[] = [];
          cats.forEach(c => {
              if (c.type === 'expense') {
                  expenseCats.push(c);
              }
          });
          return expenseCats;
      }
      
      return flatten(getExpenseCategories(categories));
  }, [categories, budgetsForActiveYear, budget]);
  const selectableCategoryIds = useMemo(
    () => new Set(expenseCategories.filter((category) => !category.disabled || category.id === budget?.categoryId).map((category) => category.id)),
    [budget?.categoryId, expenseCategories],
  );

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{budget ? 'Edit' : 'Create'} Budget for {activeYear}</DialogTitle>
          <DialogDescription>
            Set a spending limit for a specific category.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="categoryId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Category</FormLabel>
                  <FormControl>
                    <CategorySelector
                      categories={categories}
                      type="expense"
                      value={field.value}
                      onValueChange={field.onChange}
                      selectableIds={selectableCategoryIds}
                      placeholder="Select an expense category"
                      disabled={!!budget || isReadOnly}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField control={form.control} name="amount" render={({ field }) => (<FormItem><FormLabel>Budget Amount</FormLabel><FormControl><Input type="number" step="0.01" placeholder="e.g., 500" {...field} onChange={(event) => { field.onChange(event); const next = event.target.value; if (next.trim()) { try { const minor = parseMoneyToMinor(next); annualAnchorRef.current = form.getValues('period') === 'yearly' ? minor : minor * 12; form.setValue('annualAmountMinor', annualAnchorRef.current); } catch { /* validation displays the actionable form error */ } } }} disabled={isReadOnly} /></FormControl><p className="text-xs text-muted-foreground">Monthly equivalent: {formatCurrency(displayedMonthlyMinor)} · Yearly equivalent: {formatCurrency(displayedAnnualMinor)}. The original {watchedPeriod} basis is preserved.</p><FormMessage /></FormItem>)} />
            <FormField control={form.control} name="allocationBehavior" render={({ field }) => (<FormItem><FormLabel>Parent allocation behavior</FormLabel><FormControl><select {...field} disabled={isReadOnly} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="limit">Parent limit — children are included within this amount</option><option value="additive">Additional allocation — add this amount beyond children</option></select></FormControl><p className="text-xs text-muted-foreground">Use Additional allocation only when this parent budget is intentionally separate from its child budgets.</p><FormMessage /></FormItem>)} />
            
            <FormField
              control={form.control}
              name="period"
              render={({ field }) => (
                <FormItem className="space-y-3">
                  <FormLabel>Period</FormLabel>
                  <FormControl>
                    <RadioGroup
                      onValueChange={handlePeriodChange}
                      value={field.value}
                      className="flex space-x-4"
                      disabled={isReadOnly}
                    >
                      <FormItem className="flex items-center space-x-2">
                        <FormControl>
                          <RadioGroupItem value="monthly" />
                        </FormControl>
                        <FormLabel className="font-normal">Monthly</FormLabel>
                      </FormItem>
                      <FormItem className="flex items-center space-x-2">
                        <FormControl>
                          <RadioGroupItem value="yearly" />
                        </FormControl>
                        <FormLabel className="font-normal">Yearly</FormLabel>
                      </FormItem>
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <DialogFooter className="gap-2">
              <DialogClose asChild><Button type="button" variant="outline" className="h-11 sm:h-10">Cancel</Button></DialogClose>
              <Button type="submit" disabled={isReadOnly} className="h-11 sm:h-10">Save Budget</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}


function BudgetTableManagementView() {
  const { budgets, addBudget, updateBudget, toggleFavoriteBudget, loading: budgetsLoading, getBudgetDetails } = useBudgets();
  const { categories, loading: categoriesLoading } = useCategories();
  const { activeYear, budgetViewBasis, setBudgetViewBasis, budgetTablePreferences, setBudgetTablePreferences, user } = useAuth();
  const { isComparing, comparisonYear } = useComparison();
  const { transactions: allTransactions, loading: transactionsLoading } = useTransactionsForYears(comparisonYear ? [activeYear, comparisonYear] : [activeYear]);
  const { toast } = useToast();
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<BudgetTableFilter>("all");
  const [sort, setSort] = useState<BudgetTableSort>("hierarchy");
  const [expandedCategoryIds, setExpandedCategoryIds] = useState<Set<string>>(new Set());
  const [selectedBudgetIds, setSelectedBudgetIds] = useState<Set<string>>(new Set());
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteScope, setDeleteScope] = useState<BudgetDeletionScope>("selected");
  const [deleteYear, setDeleteYear] = useState<number | undefined>(activeYear);
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  const [deletePreview, setDeletePreview] = useState<{ count: number; years: number[]; allocationMinor: number; portalAssignmentCount: number; ids: string[] } | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const systemYear = new Date().getFullYear();
  const isReadOnly = activeYear < systemYear || isComparing;
  const selectedDate = useMemo(() => new Date(activeYear, currentMonth, 1), [activeYear, currentMonth]);
  const activeYearBudgets = useMemo(() => budgets.filter((budget) => budget.year === activeYear), [budgets, activeYear]);
  const comparisonYearBudgets = useMemo(() => comparisonYear ? budgets.filter((budget) => budget.year === comparisonYear) : [], [budgets, comparisonYear]);
  const budgetDetails = useMemo(() => getBudgetDetails({ activeBudgets: activeYearBudgets, comparisonBudgets: comparisonYearBudgets, transactions: allTransactions, categories, forDate: selectedDate, comparisonYear, viewBasis: budgetViewBasis }), [activeYearBudgets, allTransactions, categories, comparisonYear, comparisonYearBudgets, getBudgetDetails, selectedDate, budgetViewBasis]);
  const tableRows = useMemo(() => buildBudgetTableRows(budgetDetails), [budgetDetails]);
  const matchingRows = useMemo(() => sortBudgetTableRows(filterBudgetTableRows(tableRows, query, filter), sort), [filter, query, sort, tableRows]);
  const visibleRows = useMemo(() => query.trim() ? matchingRows : visibleBudgetTableRows(matchingRows, expandedCategoryIds), [expandedCategoryIds, matchingRows, query]);
  const selectableVisibleIds = useMemo(() => budgetTableSelectionIds(visibleRows), [visibleRows]);
  const selectableMatchingIds = useMemo(() => budgetTableSelectionIds(matchingRows), [matchingRows]);
  const roots = useMemo(() => tableRows.filter((row) => !row.parentCategoryId), [tableRows]);
  const consolidatedAllocationMinor = roots.reduce((sum, row) => sum + row.effectiveAllocationMinor, 0);
  const consolidatedSpendingMinor = roots.reduce((sum, row) => sum + (row.totalSpendingMinor ?? 0), 0);
  const consolidatedRemainingMinor = consolidatedAllocationMinor - consolidatedSpendingMinor;
  const consolidatedProgress = consolidatedAllocationMinor > 0 ? consolidatedSpendingMinor / consolidatedAllocationMinor * 100 : 0;
  const reportingFrom = `${activeYear}-${String(currentMonth + 1).padStart(2, "0")}-01`;
  const reportingTo = new Date(Date.UTC(activeYear, currentMonth + 1, 0)).toISOString().slice(0, 10);
  const freshness = latestTransactionLedgerDate(allTransactions, { from: reportingFrom, to: budgetViewBasis === "yearly" ? `${activeYear}-12-31` : reportingTo });
  const optionalColumns = [
    ["budgeted", "Budgeted"], ["actual", "Actual"], ["remaining", "Remaining"], ["utilized", "Utilized"], ["status", "Status"], ["actions", "Actions"],
  ] as const;

  useEffect(() => {
    const defaults = defaultExpandedCategoryIds(tableRows);
    const persisted = new Set(budgetTablePreferences.expandedCategoryIds.filter((id) => tableRows.some((row) => row.categoryId === id)));
    setExpandedCategoryIds(persisted.size ? persisted : defaults);
  }, [budgetTablePreferences.expandedCategoryIds, tableRows]);

  useEffect(() => {
    setSelectedBudgetIds((current) => new Set([...current].filter((id) => budgets.some((budget) => budget.id === id))));
  }, [budgets]);

  const toggleExpanded = (categoryId: string) => {
    setExpandedCategoryIds((current) => {
      const next = new Set(current);
      if (next.has(categoryId)) next.delete(categoryId); else next.add(categoryId);
      void setBudgetTablePreferences({ expandedCategoryIds: [...next] }).catch(() => toast({ variant: "destructive", title: "View preference could not be saved", description: "The table remains usable, but this expansion change may not sync across devices." }));
      return next;
    });
  };

  const handleSaveBudget = (values: BudgetFormValues, id?: string) => {
    if (isReadOnly) return;
    void (id ? updateBudget(id, values) : addBudget({ ...values, year: activeYear, isFavorite: false })).catch((error) => toast({ variant: "destructive", title: "Budget could not be saved", description: error instanceof Error ? error.message : "Check your connection and try again." }));
  };

  const downloadBackup = (targets: Budget[]) => {
    const csv = exportBudgetsCsv(targets, categories);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `ledgerly-budget-backup-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); URL.revokeObjectURL(url);
    setBackupDownloaded(true);
  };

  const loadDeletePreview = async (scope: BudgetDeletionScope, ids: string[] = [], year?: number) => {
    if (!user) return;
    setDeleteScope(scope); setDeleteIds(ids); setDeleteYear(year); setConfirmation(""); setBackupDownloaded(false); setDeletePreview(null); setDeleteOpen(true);
    const token = await user.getIdToken();
    const params = new URLSearchParams({ scope });
    if (ids.length) params.set("selectedIds", ids.join(","));
    if (year !== undefined) params.set("year", String(year));
    const response = await fetch(`/api/budgets/bulk-delete?${params}`, { headers: { Authorization: `Bearer ${token}` } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "Deletion preview failed.");
    setDeletePreview(data);
  };

  const openDeletion = (scope: BudgetDeletionScope, ids: string[] = [], year?: number) => {
    void loadDeletePreview(scope, ids, year).catch((error) => toast({ variant: "destructive", title: "Deletion preview failed", description: error instanceof Error ? error.message : "Try again." }));
  };

  const confirmDeletion = async () => {
    if (!user || !deletePreview || !backupDownloaded || confirmation !== deletionConfirmationPhrase(deleteScope, deleteYear)) return;
    setDeleting(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/budgets/bulk-delete", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ scope: deleteScope, selectedIds: deleteIds, year: deleteYear, expectedIds: deletePreview.ids, confirmation }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Budget deletion failed.");
      setDeleteOpen(false); setSelectedBudgetIds(new Set());
      toast({ title: "Budgets deleted", description: `${data.deletedCount} budget record${data.deletedCount === 1 ? "" : "s"} deleted. ${data.updatedGrantCount ?? 0} Budget Portal assignment${data.updatedGrantCount === 1 ? "" : "s"} updated.` });
    } catch (error) {
      toast({ variant: "destructive", title: "Budgets were not fully deleted", description: error instanceof Error ? error.message : "Review the scope and retry." });
    } finally { setDeleting(false); }
  };

  if (budgetsLoading || categoriesLoading || transactionsLoading) return <div className="p-6 text-sm text-muted-foreground">Loading budgets…</div>;

  return <div className="space-y-5">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div><h2 className="flex items-center gap-2 font-headline text-2xl font-bold tracking-tight"><Target className="h-6 w-6" />Budgets</h2><p className="text-muted-foreground">Manage approved allocations in a hierarchy for {activeYear}. Calculated parent totals are derived and never independent records.</p></div>
      <div className="flex flex-wrap gap-2"><Button asChild variant="outline"><Link href="/settings/budget-access"><UsersRound className="mr-2 h-4 w-4" />Budget Access</Link></Button><ImportBudgetsDialog isReadOnly={isReadOnly}><Button variant="outline" disabled={isReadOnly}><FileUp className="mr-2 h-4 w-4" />Import</Button></ImportBudgetsDialog><ExportBudgetsButton isReadOnly={false}/><BudgetDialog onSave={handleSaveBudget} isReadOnly={isReadOnly}><Button disabled={isReadOnly}><PlusCircle className="mr-2 h-4 w-4" />New budget</Button></BudgetDialog></div>
    </div>
    <Card><CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between"><div className="flex flex-wrap items-center gap-3"><span className="text-sm font-medium">View allocation as</span><RadioGroup value={budgetViewBasis} onValueChange={(value) => { if (value === "monthly" || value === "yearly") void setBudgetViewBasis(value); }} className="grid grid-cols-2 rounded-md border p-1" aria-label="Budget allocation view"><label className={cn("cursor-pointer rounded px-3 py-1.5 text-sm", budgetViewBasis === "monthly" && "bg-primary text-primary-foreground")}><RadioGroupItem value="monthly" className="sr-only"/>Monthly</label><label className={cn("cursor-pointer rounded px-3 py-1.5 text-sm", budgetViewBasis === "yearly" && "bg-primary text-primary-foreground")}><RadioGroupItem value="yearly" className="sr-only"/>Yearly</label></RadioGroup><span className="text-sm font-semibold">{budgetViewBasis === "yearly" ? activeYear : format(selectedDate, "MMMM yyyy")}</span></div><div className="flex items-center gap-2"><Button variant="outline" size="icon" disabled={budgetViewBasis === "yearly" || currentMonth === 0} onClick={() => setCurrentMonth((month) => Math.max(0, month - 1))} aria-label="View previous month"><ChevronLeft className="h-4 w-4"/></Button><Button variant="outline" size="icon" disabled={budgetViewBasis === "yearly" || currentMonth === 11} onClick={() => setCurrentMonth((month) => Math.min(11, month + 1))} aria-label="View next month"><ChevronRight className="h-4 w-4"/></Button></div></CardContent></Card>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Total budgeted</p><p className="text-xl font-semibold">{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(consolidatedAllocationMinor / 100)}</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Actual spending</p><p className="text-xl font-semibold">{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(consolidatedSpendingMinor / 100)}</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Remaining</p><p className={cn("text-xl font-semibold", consolidatedRemainingMinor < 0 && "text-destructive")}>{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(consolidatedRemainingMinor / 100)}</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Utilized</p><p className="text-xl font-semibold">{consolidatedProgress.toFixed(1)}%</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Financial freshness</p><p className="text-sm font-medium">{formatFinancialFreshness(freshness)}</p></CardContent></Card></div>
    <Card><CardContent className="space-y-3 p-4"><div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between"><div className="flex flex-1 flex-wrap gap-2"><div className="relative min-w-[16rem] flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search categories, paths, or numbers" className="pl-9" aria-label="Search budgets"/></div><select value={filter} onChange={(event) => setFilter(event.target.value as BudgetTableFilter)} className="h-10 rounded-md border bg-background px-3 text-sm" aria-label="Filter budgets"><option value="all">All categories</option><option value="assigned">Assigned budgets</option><option value="unassigned">Unassigned categories</option><option value="over-budget">Over budget</option><option value="under-budget">Under budget</option><option value="overallocated">Overallocated parents</option><option value="unallocated">Unallocated funds</option><option value="zero">Zero-dollar budgets</option><option value="calculated">Calculated totals</option><option value="explicit">Explicit allocations</option></select><select value={sort} onChange={(event) => setSort(event.target.value as BudgetTableSort)} className="h-10 rounded-md border bg-background px-3 text-sm" aria-label="Sort budgets"><option value="hierarchy">Category hierarchy</option><option value="name">Category name</option><option value="budgeted">Budgeted amount</option><option value="actual">Actual spending</option><option value="remaining">Remaining</option><option value="utilized">Percentage utilized</option></select></div><div className="flex flex-wrap items-center gap-2"><Button variant="outline" size="sm" onClick={() => { const next = new Set(tableRows.map((row) => row.categoryId)); setExpandedCategoryIds(next); void setBudgetTablePreferences({ expandedCategoryIds: [...next] }); }}><ChevronDown className="mr-1 h-4 w-4"/>Expand all</Button><Button variant="outline" size="sm" onClick={() => { setExpandedCategoryIds(new Set()); void setBudgetTablePreferences({ expandedCategoryIds: [] }); }}><ChevronRight className="mr-1 h-4 w-4"/>Collapse all</Button><select value={budgetTablePreferences.density} onChange={(event) => void setBudgetTablePreferences({ density: event.target.value as "compact" | "comfortable" })} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label="Table density"><option value="comfortable">Comfortable rows</option><option value="compact">Compact rows</option></select><span className="text-xs text-muted-foreground"><SlidersHorizontal className="mr-1 inline h-3 w-3"/>Columns</span>{optionalColumns.map(([id, label]) => <label key={id} className="flex items-center gap-1 text-xs"><Checkbox checked={budgetTablePreferences.visibleColumns.includes(id)} onCheckedChange={(checked) => { const next = checked ? [...budgetTablePreferences.visibleColumns, id] : budgetTablePreferences.visibleColumns.filter((column) => column !== id); void setBudgetTablePreferences({ visibleColumns: next }); }} aria-label={`Show ${label} column`}/>{label}</label>)}</div></div>{selectedBudgetIds.size > 0 && <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm"><strong>{selectedBudgetIds.size} budget record{selectedBudgetIds.size === 1 ? "" : "s"} selected</strong><Button size="sm" variant="outline" onClick={() => { const targets = activeYearBudgets.filter((budget) => selectedBudgetIds.has(budget.id)); downloadBackup(targets); }}> <Download className="mr-1 h-4 w-4"/>Export selected</Button><Button size="sm" variant="destructive" disabled={isReadOnly} onClick={() => openDeletion("selected", [...selectedBudgetIds])}><Trash2 className="mr-1 h-4 w-4"/>Delete selected</Button><Button size="sm" variant="ghost" onClick={() => setSelectedBudgetIds(new Set())}>Clear</Button></div>}{budgets.length > 0 && <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"><label className="flex items-center gap-2"><Checkbox checked={selectableVisibleIds.length > 0 && selectableVisibleIds.every((id) => selectedBudgetIds.has(id))} onCheckedChange={(checked) => setSelectedBudgetIds((current) => { const next = new Set(current); selectableVisibleIds.forEach((id) => checked ? next.add(id) : next.delete(id)); return next; })} disabled={isReadOnly || selectableVisibleIds.length === 0}/>Select visible</label><Button variant="ghost" size="sm" onClick={() => setSelectedBudgetIds(new Set(selectableMatchingIds))} disabled={selectableMatchingIds.length === 0}>Select all matching filters</Button><Button variant="ghost" size="sm" onClick={() => openDeletion("year", [], activeYear)} disabled={isReadOnly}>Delete {activeYear} budgets</Button><Button variant="ghost" size="sm" className="text-destructive" onClick={() => openDeletion("all", [], undefined)} disabled={isReadOnly}>Delete all budgets</Button></div>}</CardContent></Card>
    {activeYearBudgets.length === 0 ? <Card className="p-10 text-center"><Target className="mx-auto h-10 w-10 text-muted-foreground"/><h3 className="mt-3 font-semibold">No budgets for {activeYear}</h3><p className="mt-1 text-sm text-muted-foreground">Create a budget or import a CSV. Your transactions, categories, and accounts remain available.</p><div className="mt-4 flex justify-center gap-2"><BudgetDialog onSave={handleSaveBudget} isReadOnly={isReadOnly}><Button disabled={isReadOnly}><PlusCircle className="mr-2 h-4 w-4"/>Create budget</Button></BudgetDialog><ImportBudgetsDialog isReadOnly={isReadOnly}><Button variant="outline" disabled={isReadOnly}><FileUp className="mr-2 h-4 w-4"/>Import CSV</Button></ImportBudgetsDialog></div></Card> : matchingRows.length === 0 ? <Card className="p-10 text-center text-sm text-muted-foreground">No categories match this search or filter.</Card> : <BudgetTable rows={visibleRows} expandedCategoryIds={expandedCategoryIds} selectedBudgetIds={selectedBudgetIds} visibleColumns={new Set(budgetTablePreferences.visibleColumns)} density={budgetTablePreferences.density} viewBasis={budgetViewBasis} isReadOnly={isReadOnly} onToggleExpanded={toggleExpanded} onToggleSelected={(id) => setSelectedBudgetIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; })} renderEdit={(row) => <BudgetDialog budget={row} onSave={handleSaveBudget} isReadOnly={isReadOnly}><Button variant="ghost" size="icon" disabled={isReadOnly || row.isCalculated || (row.sourceBudgetIds?.length ?? 0) !== 1} aria-label={`Edit ${row.leafName} budget`}><Edit className="h-4 w-4"/></Button></BudgetDialog>} onDelete={(row) => openDeletion("selected", row.sourceBudgetIds ?? [])} onFavorite={(row) => { const id = row.sourceBudgetIds?.[0]; if (id) void toggleFavoriteBudget(id); }}/>}
    <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}><DialogContent><DialogHeader><DialogTitle>Confirm budget deletion</DialogTitle><DialogDescription>This action affects budget records only. Transactions, categories, accounts, receipts, and unrelated settings will remain unchanged.</DialogDescription></DialogHeader>{deletePreview ? <div className="space-y-3 text-sm"><p><strong>Scope:</strong> {deleteScope === "all" ? "All budgets in this workspace" : deleteScope === "year" ? `Budgets for ${deleteYear}` : "Selected budgets"}</p><p><strong>Records:</strong> {deletePreview.count}</p><p><strong>Financial years:</strong> {deletePreview.years.join(", ") || "None"}</p><p><strong>Allocation removed:</strong> {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(deletePreview.allocationMinor / 100)}</p><p><strong>Budget Portal assignments:</strong> {deletePreview.portalAssignmentCount}. Referenced records will be removed from those assignments; empty assignments are revoked.</p><p className="text-muted-foreground">A CSV backup is required before deletion. CSV backup restores allocations and identifiers, but not Budget Portal permissions.</p><Button variant="outline" onClick={() => downloadBackup(deletionTargetBudgets(budgets, deleteScope, deleteIds, deleteYear))}><Download className="mr-2 h-4 w-4"/>Download backup</Button><Input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder={deletionConfirmationPhrase(deleteScope, deleteYear)} aria-label="Deletion confirmation phrase"/><p className="text-xs text-muted-foreground">Type <code>{deletionConfirmationPhrase(deleteScope, deleteYear)}</code> to continue.</p></div> : <p className="text-sm text-muted-foreground">Loading a fresh deletion preview…</p>}<DialogFooter><Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button><Button variant="destructive" disabled={!deletePreview || !backupDownloaded || confirmation !== deletionConfirmationPhrase(deleteScope, deleteYear) || deleting} onClick={() => void confirmDeletion()}>{deleting ? "Deleting…" : "Delete budgets"}</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}

function BudgetsPageContent() {
  const { budgetingMode, setBudgetingMode } = useAuth();
  const { categories } = useCategories();

  if (budgetingMode === "tracking") {
    return (
      <div className="space-y-6">
        <Card className="border-primary/30 bg-secondary/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <WalletCards className="h-5 w-5" />
              Want to assign actual money to specific purposes?
            </CardTitle>
            <CardDescription>
              Envelope budgeting builds on your accounts and linked transfers.
              Your existing category budgets and reports stay intact.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 sm:flex-row">
            <Button onClick={() => void setBudgetingMode("envelope")}>
              Set up envelope budgeting
            </Button>
            <Button
              variant="outline"
              onClick={() => void setBudgetingMode("hybrid")}
            >
              Use envelopes and spending limits
            </Button>
          </CardContent>
        </Card>
        <BudgetTableManagementView />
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
