"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { CategorySelector } from "@/components/category-selector";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Segmented } from "@/components/ui/segmented";
import { budgetAnnualMinor, convertBudgetBasisMinor, type BudgetViewBasis } from "@/lib/budget-calculations";
import { findCategoryByIdRecursive } from "@/lib/category-tree";
import { formatMoney } from "@/lib/format-money";
import { minorToMajor, parseMoneyToMinor } from "@/lib/money";
import type { Budget, Category, SubCategory } from "@/types";

const budgetFormSchema = z.object({
  categoryId: z.string().min(1, "Choose a category."),
  amount: z.coerce.number().positive("Enter an amount above zero."),
  period: z.enum(["monthly", "yearly"]),
  annualAmountMinor: z.number().int().nonnegative().optional(),
  allocationBehavior: z.enum(["limit", "additive"]),
});

export type BudgetFormValues = z.infer<typeof budgetFormSchema>;

function formValues(budget: Budget | null): BudgetFormValues {
  return budget
    ? {
        categoryId: budget.categoryId,
        amount: budget.amount,
        period: budget.period,
        annualAmountMinor: budget.annualAmountMinor,
        allocationBehavior: budget.allocationBehavior ?? "limit",
      }
    : { categoryId: "", amount: 0, period: "monthly", annualAmountMinor: undefined, allocationBehavior: "limit" };
}

function flattenIds(categories: Array<Category | SubCategory>): string[] {
  return categories.flatMap((category) => [category.id, ...flattenIds(category.subCategories ?? [])]);
}

export function BudgetDialog({
  open,
  onOpenChange,
  budget,
  year,
  yearBudgets,
  categories,
  isReadOnly,
  onSave,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The saved record, never a table row: rows carry amounts converted for the view. */
  budget: Budget | null;
  year: number;
  yearBudgets: Budget[];
  categories: Category[];
  isReadOnly: boolean;
  onSave: (values: BudgetFormValues, id?: string) => Promise<void>;
  onDelete: (budget: Budget) => void;
}) {
  const [saveError, setSaveError] = useState<string | null>(null);
  const annualAnchorRef = useRef<number | undefined>(undefined);
  const form = useForm<BudgetFormValues>({
    resolver: zodResolver(budgetFormSchema),
    defaultValues: formValues(budget),
  });

  useEffect(() => {
    if (!open) return;
    form.reset(formValues(budget));
    annualAnchorRef.current = budget ? budgetAnnualMinor(budget) : undefined;
    setSaveError(null);
  }, [budget, form, open]);

  const amount = Number(form.watch("amount"));
  const period = form.watch("period");
  const selectedCategory = findCategoryByIdRecursive(form.watch("categoryId"), categories);
  const hasLines = Boolean(selectedCategory?.subCategories?.length);
  const annualMinor = annualAnchorRef.current
    ?? (Number.isFinite(amount) ? Math.round(amount * (period === "yearly" ? 100 : 1200)) : 0);
  const equivalent = period === "yearly"
    ? `${formatMoney(Math.floor(annualMinor / 12) / 100)} a month`
    : `${formatMoney(annualMinor / 100)} a year`;

  const selectableIds = useMemo(() => {
    const used = new Set(yearBudgets.filter((item) => item.id !== budget?.id).map((item) => item.categoryId));
    return new Set(
      flattenIds(categories.filter((category) => category.type === "expense")).filter((id) => !used.has(id)),
    );
  }, [budget?.id, categories, yearBudgets]);

  const changePeriod = (next: BudgetViewBasis) => {
    const current = form.getValues("period");
    if (current === next) return;
    let amountMinor: number;
    try {
      amountMinor = parseMoneyToMinor(String(form.getValues("amount")));
    } catch {
      form.setValue("period", next);
      return;
    }
    const converted = convertBudgetBasisMinor(amountMinor, current, next, annualAnchorRef.current);
    annualAnchorRef.current = converted.annualAmountMinor;
    form.setValue("period", next, { shouldValidate: true });
    form.setValue("amount", minorToMajor(converted.amountMinor), { shouldValidate: true });
    form.setValue("annualAmountMinor", converted.annualAmountMinor);
  };

  const submit = async (values: BudgetFormValues) => {
    if (isReadOnly) return;
    setSaveError(null);
    try {
      await onSave({ ...values, annualAmountMinor: annualAnchorRef.current }, budget?.id);
      onOpenChange(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "The budget was not saved. Check your connection and try again.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{budget ? `Edit ${year} budget` : `New ${year} budget`}</DialogTitle>
          <DialogDescription className={budget ? undefined : "sr-only"}>
            {budget ? selectedCategory?.name : "Choose a category and an amount."}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)} className="space-y-5">
            {budget ? null : (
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
                        selectableIds={selectableIds}
                        placeholder="Choose an expense category"
                        disabled={isReadOnly}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
            <FormField
              control={form.control}
              name="amount"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1 space-y-2">
                      <FormLabel>Budget amount</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          {...field}
                          disabled={isReadOnly}
                          onChange={(event) => {
                            field.onChange(event);
                            try {
                              const minor = parseMoneyToMinor(event.target.value);
                              annualAnchorRef.current = form.getValues("period") === "yearly" ? minor : minor * 12;
                              form.setValue("annualAmountMinor", annualAnchorRef.current);
                            } catch {
                              annualAnchorRef.current = undefined;
                            }
                          }}
                        />
                      </FormControl>
                    </div>
                    <Segmented
                      label="Budget period"
                      value={period}
                      options={[["monthly", "Monthly"], ["yearly", "Yearly"]] as const}
                      onChange={changePeriod}
                      disabled={isReadOnly}
                    />
                  </div>
                  <p className="text-sm text-muted-foreground">Equal to {equivalent}</p>
                  <FormMessage />
                </FormItem>
              )}
            />
            {hasLines ? (
              <FormField
                control={form.control}
                name="allocationBehavior"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Budgets for the categories under it</FormLabel>
                    <FormControl>
                      <RadioGroup value={field.value} onValueChange={field.onChange} disabled={isReadOnly} className="gap-2">
                        <label className="flex items-start gap-2 text-sm">
                          <RadioGroupItem value="limit" className="mt-0.5" />
                          Come out of this amount
                        </label>
                        <label className="flex items-start gap-2 text-sm">
                          <RadioGroupItem value="additive" className="mt-0.5" />
                          Are added on top of this amount
                        </label>
                      </RadioGroup>
                    </FormControl>
                  </FormItem>
                )}
              />
            ) : null}
            {saveError ? <p role="alert" className="text-sm text-destructive">{saveError}</p> : null}
            <DialogFooter className="gap-2">
              {budget ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive hover:text-destructive sm:mr-auto"
                  disabled={isReadOnly}
                  onClick={() => {
                    onOpenChange(false);
                    onDelete(budget);
                  }}
                >
                  Delete…
                </Button>
              ) : null}
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button type="submit" disabled={isReadOnly || form.formState.isSubmitting}>
                {form.formState.isSubmitting ? "Saving…" : "Save budget"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
