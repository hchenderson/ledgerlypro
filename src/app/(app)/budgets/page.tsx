
"use client";

import { useState, useMemo, useEffect, useRef } from 'react';
import { useBudgets } from '@/hooks/use-budgets';
import { useCategories } from '@/hooks/use-categories';
import { useTransactionsForYears } from '@/hooks/use-transactions';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { PlusCircle, Target, Trash2, Edit, Star, ChevronLeft, ChevronRight, ChevronDown, ChevronRight as ChevronRightIcon, ArrowUp, ArrowDown, WalletCards, UsersRound, FileUp } from 'lucide-react';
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

const budgetFormSchema = z.object({
  categoryId: z.string().min(1, 'Please select a category.'),
  amount: z.coerce.number().positive('Amount must be a positive number.'),
  period: z.enum(['monthly', 'yearly']),
  annualAmountMinor: z.number().int().nonnegative().optional(),
  allocationBehavior: z.enum(['limit', 'additive']),
});

type BudgetFormValues = z.infer<typeof budgetFormSchema>;

function ComparisonCard({ deltas, comparisonPeriod }: { deltas: any, comparisonPeriod: string }) {
    if (!deltas) return null;

    const formatDelta = (value: number, isCurrency = true) => {
        const sign = value > 0 ? '+' : '−';
        const formattedValue = isCurrency ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Math.abs(value)) : Math.abs(value);
        return `${sign}${formattedValue}`;
    };

    return (
        <Card className="bg-muted/50 mt-4">
            <CardHeader className="p-4">
                <CardDescription>Comparison vs. {comparisonPeriod}</CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-0 text-sm">
                 <div className="flex justify-between">
                    <span className="flex items-center gap-1">
                        {deltas.spent > 0 ? <ArrowUp className="h-4 w-4 text-red-500" /> : <ArrowDown className="h-4 w-4 text-emerald-500" />}
                        Spent
                    </span>
                    <span className={cn(deltas.spent > 0 ? "text-red-500" : "text-emerald-500", "font-medium")}>
                        {formatDelta(deltas.spent)}
                    </span>
                </div>
                <div className="flex justify-between mt-2">
                    <span className="flex items-center gap-1">
                         {deltas.remaining < 0 ? <ArrowUp className="h-4 w-4 text-red-500" /> : <ArrowDown className="h-4 w-4 text-emerald-500" />}
                        Remaining
                    </span>
                     <span className={cn(deltas.remaining < 0 ? "text-red-500" : "text-emerald-500", "font-medium")}>
                        {formatDelta(deltas.remaining)}
                    </span>
                </div>
            </CardContent>
        </Card>
    )
}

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


function CategoryBudgetsView() {
  const {
    budgets,
    addBudget,
    updateBudget,
    deleteBudget,
    toggleFavoriteBudget,
    loading: budgetsLoading,
    getBudgetDetails,
  } = useBudgets();
  const {
    categories,
    loading: categoriesLoading,
  } = useCategories();
  const { activeYear, budgetViewBasis, setBudgetViewBasis } = useAuth();
  const { isComparing, comparisonYear } = useComparison();
  const {
    transactions: allTransactions,
    loading: transactionsLoading,
  } = useTransactionsForYears(
    comparisonYear ? [activeYear, comparisonYear] : [activeYear],
  );
  const loading =
    budgetsLoading || categoriesLoading || transactionsLoading;
  
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth());
  const systemYear = new Date().getFullYear();
  const isReadOnly = activeYear < systemYear || isComparing;

  const selectedDate = useMemo(() => {
    return new Date(activeYear, currentMonth, 1);
  }, [activeYear, currentMonth]);
  
  const activeYearBudgets = useMemo(() => budgets.filter(b => b.year === activeYear), [budgets, activeYear]);
  const comparisonYearBudgets = useMemo(() => comparisonYear ? budgets.filter(b => b.year === comparisonYear) : [], [budgets, comparisonYear]);

  const budgetDetails = useMemo(() => {
    if (!activeYearBudgets) return [];
    return getBudgetDetails({
      activeBudgets: activeYearBudgets,
      comparisonBudgets: comparisonYearBudgets,
      transactions: allTransactions,
      categories: categories,
      forDate: selectedDate,
      comparisonYear: comparisonYear,
      viewBasis: budgetViewBasis,
    });
  }, [getBudgetDetails, activeYearBudgets, comparisonYearBudgets, allTransactions, categories, selectedDate, comparisonYear, budgetViewBasis]);

  const [order, setOrder] = useState<string[]>([]);
  const [draggedItem, setDraggedItem] = useState<{item: any, index: number} | null>(null);
  const [expandedCategoryIds, setExpandedCategoryIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (budgetDetails) {
        setOrder(budgetDetails.map(b => b.id));
        setExpandedCategoryIds(new Set(budgetDetails.filter((budget) => (budget as any).depth === 0 || (budget as any).childrenIds?.length).map((budget) => budget.categoryId)));
    }
  }, [budgetDetails]);

  const orderedBudgets = useMemo(() => {
    if (!order.length || !budgetDetails) return budgetDetails;
    const budgetMap = new Map(budgetDetails.map(b => [b.id, b]));
    return order.map(id => budgetMap.get(id)).filter(b => b !== undefined) as typeof budgetDetails;
  }, [order, budgetDetails]);

  const visibleBudgets = useMemo(() => {
    const byCategory = new Map(orderedBudgets.map((budget) => [budget.categoryId, budget]));
    return orderedBudgets.filter((budget) => {
      let parentId = budget.parentCategoryId ?? null;
      while (parentId) {
        if (!expandedCategoryIds.has(parentId)) return false;
        parentId = byCategory.get(parentId)?.parentCategoryId ?? null;
      }
      return true;
    });
  }, [orderedBudgets, expandedCategoryIds]);

  const consolidatedAllocation = useMemo(
    () => orderedBudgets.filter((budget) => !budget.parentCategoryId).reduce((sum, budget) => sum + (budget.amountMinor ?? Math.round(budget.amount * 100)), 0),
    [orderedBudgets],
  );

  const handleSaveBudget = (values: BudgetFormValues, id?: string) => {
    if (isReadOnly) return;
    if (id) {
        updateBudget(id, values);
    } else {
        addBudget({
            ...values,
            year: activeYear,
            isFavorite: false,
        });
    }
  };

  const handlePrevMonth = () => {
    setCurrentMonth(prev => prev === 0 ? 11 : prev - 1);
  }
  
  const handleNextMonth = () => {
    setCurrentMonth(prev => prev === 11 ? 0 : prev + 1);
  }

  const moveBudget = (index: number, direction: -1 | 1) => {
    if (isReadOnly) return;

    const targetIndex = index + direction;
    if (!orderedBudgets || targetIndex < 0 || targetIndex >= orderedBudgets.length) return;

    setOrder((currentOrder) => {
      const nextOrder = currentOrder.length
        ? [...currentOrder]
        : orderedBudgets.map((budget) => budget.id);
      [nextOrder[index], nextOrder[targetIndex]] = [nextOrder[targetIndex], nextOrder[index]];
      return nextOrder;
    });
  };

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, item: any, index: number) => {
    if (isReadOnly) return;
    setDraggedItem({ item, index });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', item.id);
  };
  
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    e.preventDefault();
    if (isReadOnly || !draggedItem) return;
    
    if (!orderedBudgets) return;
    const draggedOverId = orderedBudgets[index].id;
    if (draggedItem.item.id === draggedOverId) return;

    const items = order.filter(id => id !== draggedItem.item.id);
    items.splice(index, 0, draggedItem.item.id);
    setOrder(items);
  };

  const handleDragEnd = () => {
    if (isReadOnly) return;
    setDraggedItem(null);
  };
  
  if (loading) return <div>Loading...</div>

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-headline text-2xl font-bold tracking-tight">
            <Target className="h-6 w-6 shrink-0"/> Budgets
          </h2>
          <p className="text-muted-foreground">
            Track your spending against your goals for {activeYear}. Reorder cards with the
            arrow controls on mobile or drag and drop on larger screens.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild variant="outline" className="h-11 w-full sm:h-10 sm:w-auto">
            <Link href="/settings/budget-access"><UsersRound className="mr-2 h-4 w-4" /> Budget Access</Link>
          </Button>
          <ImportBudgetsDialog isReadOnly={isReadOnly}>
            <Button variant="outline" disabled={isReadOnly} className="h-11 w-full sm:h-10 sm:w-auto">
              <FileUp className="mr-2 h-4 w-4" /> Import budgets
            </Button>
          </ImportBudgetsDialog>
          <ExportBudgetsButton isReadOnly={false} />
        <BudgetDialog onSave={handleSaveBudget} isReadOnly={isReadOnly}>
             <Button
                disabled={isReadOnly}
                title={isReadOnly ? "You cannot add a budget to a past year." : "Create new budget"}
                className="h-11 w-full sm:h-10 sm:w-auto"
             >
                <PlusCircle className="mr-2 h-4 w-4" />
                New Budget
            </Button>
        </BudgetDialog>
        </div>
      </div>

       <Card>
            <CardHeader className="flex flex-col items-stretch gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                  <CardTitle className="text-center sm:text-left">Viewing Budgets For</CardTitle>
                  <RadioGroup value={budgetViewBasis} onValueChange={(value) => { if (value === 'monthly' || value === 'yearly') void setBudgetViewBasis(value); }} className="grid grid-cols-2 rounded-lg border p-1" aria-label="Budget allocation view">
                    <label className={cn("cursor-pointer rounded-md px-3 py-2 text-center text-sm", budgetViewBasis === 'monthly' && "bg-primary text-primary-foreground")}><RadioGroupItem value="monthly" className="sr-only" />Monthly</label>
                    <label className={cn("cursor-pointer rounded-md px-3 py-2 text-center text-sm", budgetViewBasis === 'yearly' && "bg-primary text-primary-foreground")}><RadioGroupItem value="yearly" className="sr-only" />Yearly</label>
                  </RadioGroup>
                </div>
                <div className="grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2">
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-11 w-11"
                      onClick={handlePrevMonth}
                      aria-label="View previous month"
                    >
                        <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="min-w-0 text-center text-lg font-semibold">{budgetViewBasis === 'yearly' ? activeYear : format(selectedDate, "MMMM yyyy")}</span>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-11 w-11"
                      onClick={handleNextMonth}
                      aria-label="View next month"
                    >
                        <ChevronRight className="h-4 w-4" />
                    </Button>
                </div>
            </CardHeader>
       </Card>

      {!orderedBudgets || orderedBudgets.length === 0 ? (
        <Card className="flex flex-col items-center justify-center py-12">
             <CardHeader className="text-center">
                 <Target className="mx-auto h-12 w-12 text-muted-foreground" />
                <CardTitle className="mt-4">No Budgets For {activeYear}</CardTitle>
                <CardDescription>Get started by creating your first budget for this year.</CardDescription>
            </CardHeader>
            <CardContent>
                <BudgetDialog onSave={handleSaveBudget} isReadOnly={isReadOnly}>
                    <Button disabled={isReadOnly} title={isReadOnly ? "You cannot add a budget to a past year." : "Create a budget"}>
                        <PlusCircle className="mr-2 h-4 w-4" />
                        Create a Budget
                    </Button>
                </BudgetDialog>
            </CardContent>
        </Card>
      ) : (
        <>
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <p className="text-sm font-medium">Consolidated allocation</p>
              <p className="text-xs text-muted-foreground">Top-level budgets only; child allocations are rolled up once.</p>
            </div>
            <p className="text-xl font-semibold">{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(consolidatedAllocation / 100)}</p>
          </CardContent>
        </Card>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {visibleBudgets.map((budget) => {
            const index = orderedBudgets.findIndex((candidate) => candidate.id === budget.id);
            const hasChildren = orderedBudgets.some((candidate) => candidate.parentCategoryId === budget.categoryId);
            return (
            <div
                key={budget.id}
                draggable={!isReadOnly}
                onDragStart={(e) => handleDragStart(e, budget, index)}
                onDragOver={(e) => handleDragOver(e, index)}
                onDragEnd={handleDragEnd}
                className={cn(isReadOnly ? "cursor-default" : "cursor-move", draggedItem?.item.id === budget.id && "opacity-50")}
            >
                <Card className="min-w-0 overflow-hidden">
                <CardHeader>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0" style={{ paddingInlineStart: `${Math.min((budget.depth ?? 0) * 1.25, 5)}rem` }}>
                            <div className="flex items-start gap-1">
                              {hasChildren && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="-ml-2 h-7 w-7 shrink-0"
                                  aria-label={`${expandedCategoryIds.has(budget.categoryId) ? "Collapse" : "Expand"} ${budget.categoryName}`}
                                  onClick={() => setExpandedCategoryIds((current) => {
                                    const next = new Set(current);
                                    if (next.has(budget.categoryId)) next.delete(budget.categoryId); else next.add(budget.categoryId);
                                    return next;
                                  })}
                                >
                                  {expandedCategoryIds.has(budget.categoryId) ? <ChevronDown className="h-4 w-4" /> : <ChevronRightIcon className="h-4 w-4" />}
                                </Button>
                              )}
                              <div className="min-w-0">
                                <CardTitle className="break-words">{budget.categoryName.split(" > ").at(-1)}</CardTitle>
                                <CardDescription className="break-words">{budget.categoryName.includes(" > ") ? budget.categoryName.split(" > ").slice(0, -1).reverse().join(" › ") : "Top-level category"}</CardDescription>
                              </div>
                            </div>
                            <CardDescription>
                                {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(budget.amount)} / {budgetViewBasis === 'yearly' ? 'year' : 'month'} · {budget.rollupKind === 'calculated' ? 'Calculated total' : budget.rollupKind === 'parent-limit' ? 'Parent limit' : budget.rollupKind === 'additive' ? 'Additional allocation' : 'Explicit allocation'}{budget.allocationConflict ? ' · overlapping structures resolved' : ''}
                            </CardDescription>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-11 w-11 md:h-10 md:w-10"
                              onClick={() => !isReadOnly && toggleFavoriteBudget(budget.id)}
                              disabled={isReadOnly || budget.rollupKind === 'calculated'}
                              aria-label={budget.isFavorite ? `Remove ${budget.categoryName} from favorites` : `Favorite ${budget.categoryName}`}
                            >
                                <Star className={cn("h-4 w-4", budget.isFavorite ? "text-yellow-400 fill-yellow-400" : "text-muted-foreground")}/>
                            </Button>
                            <BudgetDialog budget={budget} onSave={handleSaveBudget} isReadOnly={isReadOnly}>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-11 w-11 md:h-10 md:w-10"
                                  disabled={isReadOnly || (budget.sourceBudgetIds?.length ?? 0) > 1 || budget.rollupKind === 'calculated'}
                                  aria-label={`Edit ${budget.categoryName} budget`}
                                >
                                  <Edit className="h-4 w-4"/>
                                </Button>
                            </BudgetDialog>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-11 w-11 md:h-10 md:w-10"
                              onClick={() => !isReadOnly && deleteBudget(budget.id)}
                              disabled={isReadOnly || budget.rollupKind === 'calculated'}
                              aria-label={`Delete ${budget.categoryName} budget`}
                            >
                                <Trash2 className="h-4 w-4 text-red-500"/>
                            </Button>
                        </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 md:hidden">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11"
                        onClick={() => moveBudget(index, -1)}
                        disabled={isReadOnly || index === 0}
                        aria-label={`Move ${budget.categoryName} budget up`}
                      >
                        <ArrowUp className="h-4 w-4" />
                        Move up
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11"
                        onClick={() => moveBudget(index, 1)}
                        disabled={isReadOnly || index === orderedBudgets.length - 1}
                        aria-label={`Move ${budget.categoryName} budget down`}
                      >
                        <ArrowDown className="h-4 w-4" />
                        Move down
                      </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <div className="space-y-2">
                    <div className="mb-2">
                        <span className="font-bold text-lg">{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(budget.spent)}</span>
                        <span className="text-sm text-muted-foreground"> Spent</span>
                    </div>
                    <Progress value={budget.progress} className={budget.progress > 100 ? '[&>div]:bg-destructive' : ''} />
                    <div className="flex flex-wrap justify-between gap-2 text-sm">
                        <span className="font-medium">
                        {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(budget.amount)} {budgetViewBasis === 'yearly' ? 'Yearly' : 'Monthly'} goal
                        </span>
                        <span className={`font-medium ${budget.remaining < 0 ? 'text-destructive' : 'text-muted-foreground'}`}>
                        {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(budget.remaining)} {budget.remaining >= 0 ? 'left' : 'over'}
                        </span>
                    </div>
                    {(budget.unallocatedMinor ?? 0) > 0 && <p className="text-xs text-muted-foreground">Unallocated: {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((budget.unallocatedMinor ?? 0) / 100)}</p>}
                    {(budget.overallocatedMinor ?? 0) > 0 && <p className="text-xs font-medium text-destructive">Overallocated by {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((budget.overallocatedMinor ?? 0) / 100)}</p>}
                    {budget.remaining < 0 && <p className="text-xs font-medium text-destructive">Overspending: {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Math.abs(budget.remaining))}</p>}
                    </div>
                    {isComparing && budget.deltas && (
                         <ComparisonCard
                            deltas={budget.deltas}
                            comparisonPeriod={budgetViewBasis === 'yearly' ? 'Year' : format(selectedDate, 'MMMM')}
                        />
                    )}
                </CardContent>
                </Card>
            </div>
            );
          })}
        </div>
        </>
      )}
    </div>
  );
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
        <CategoryBudgetsView />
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
        <CategoryBudgetsView />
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
