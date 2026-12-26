"use client";

import { useState, type FormEvent } from "react";
import { format } from "date-fns";

import { CategorySelector } from "@/components/category-selector";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useCategories } from "@/hooks/use-categories";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { findCategoryByIdRecursive, findCategoryByPath } from "@/lib/category-tree";
import { scheduleDateFromInput, scheduleDateToInput } from "@/lib/recurring";
import type { RecurringTransaction } from "@/types";
import { moneyInput, moneyInputText } from "@/lib/money";

export type RecurringValues = Omit<RecurringTransaction, "id">;

export const FREQUENCY_LABELS: Record<RecurringTransaction["frequency"], string> = {
  daily: "Every day",
  weekly: "Every week",
  monthly: "Every month",
  yearly: "Every year",
};

export function RecurringDialog({ transaction, open, onOpenChange, onSave }: {
  transaction?: RecurringTransaction;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (values: RecurringValues, id?: string) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{transaction ? "Edit recurring item" : "Add recurring item"}</DialogTitle>
          <DialogDescription>Ledgerly expects it on this schedule and matches it to your bank activity when it posts.</DialogDescription>
        </DialogHeader>
        <RecurringForm transaction={transaction} onSave={onSave} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function RecurringForm({ transaction, onSave, onDone }: {
  transaction?: RecurringTransaction;
  onSave: (values: RecurringValues, id?: string) => Promise<void>;
  onDone: () => void;
}) {
  const { accounts, activeAccounts, primaryAccountId, selectedAccountIds } = useAccounts();
  const { budgetingMode } = useAuth();
  const { categories } = useCategories();
  const { activeEnvelopes } = useEnvelopes();
  const filteredAccount = selectedAccountIds.length === 1 && activeAccounts.some((account) => account.id === selectedAccountIds[0])
    ? selectedAccountIds[0]
    : undefined;

  const [description, setDescription] = useState(transaction?.description ?? "");
  const [amount, setAmount] = useState(transaction ? moneyInputText(transaction.amount) : "");
  const [type, setType] = useState<RecurringTransaction["type"]>(transaction?.type ?? "expense");
  const [categoryId, setCategoryId] = useState(
    transaction ? transaction.categoryId ?? findCategoryByPath(transaction.category, categories, transaction.type)?.id ?? "" : "",
  );
  const [accountId, setAccountId] = useState(transaction?.accountId ?? filteredAccount ?? primaryAccountId ?? "");
  const [envelopeId, setEnvelopeId] = useState(transaction?.envelopeId ?? "");
  const [frequency, setFrequency] = useState<RecurringTransaction["frequency"]>(transaction?.frequency ?? "monthly");
  const [startDate, setStartDate] = useState(() => transaction ? scheduleDateToInput(transaction.startDate) : format(new Date(), "yyyy-MM-dd"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const envelopesApply = type === "expense" && budgetingMode !== "tracking" && activeEnvelopes.length > 0;
  const accountChoices = accounts.filter((account) => !account.isArchived || account.id === accountId);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const category = findCategoryByIdRecursive(categoryId, categories);
    const numericAmount = moneyInput(amount);
    if (description.trim().length < 2) return setError("Enter a description.");
    if (numericAmount === null || numericAmount <= 0) return setError("Enter an amount above zero, in dollars and cents.");
    if (!category) return setError("Choose a category.");
    if (!accountId) return setError("Choose an account.");
    if (!startDate) return setError("Choose a start date.");

    setSaving(true);
    setError(null);
    try {
      await onSave({
        description: description.trim(),
        amount: numericAmount,
        type,
        category: category.name,
        categoryId,
        accountId,
        envelopeId: type === "expense" && envelopeId ? envelopeId : undefined,
        frequency,
        startDate: scheduleDateFromInput(startDate),
      }, transaction?.id);
      onDone();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "It could not be saved. Try again.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <Segmented label="Type" value={type} options={[["expense", "Expense"], ["income", "Income"]] as const} onChange={(next) => { if (next !== type) { setType(next); setCategoryId(""); } }} />
      <div className="space-y-1.5">
        <Label htmlFor="recurring-description">Description</Label>
        <Input id="recurring-description" autoComplete="off" value={description} onChange={(event) => setDescription(event.target.value)} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="recurring-amount">Amount</Label>
          <Input id="recurring-amount" type="number" min="0" step="0.01" inputMode="decimal" className="tabular-nums" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="recurring-account">Account</Label>
          <NativeSelect id="recurring-account" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
            <option value="" disabled>Choose an account</option>
            {accountChoices.map((account) => <option key={account.id} value={account.id}>{account.name}{account.isArchived ? " (archived)" : ""}</option>)}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="recurring-frequency">Repeats</Label>
          <NativeSelect id="recurring-frequency" value={frequency} onChange={(event) => setFrequency(event.target.value as RecurringTransaction["frequency"])}>
            {Object.entries(FREQUENCY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="recurring-start">First date</Label>
          <Input id="recurring-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="recurring-category">Category</Label>
        <CategorySelector id="recurring-category" categories={categories} type={type} value={categoryId} onValueChange={setCategoryId} placeholder="Choose a category" />
      </div>
      {envelopesApply ? (
        <div className="space-y-1.5">
          <Label htmlFor="recurring-envelope">Envelope (optional)</Label>
          <NativeSelect id="recurring-envelope" value={envelopeId} onChange={(event) => setEnvelopeId(event.target.value)}>
            <option value="">No envelope</option>
            {activeEnvelopes.map((envelope) => <option key={envelope.id} value={envelope.id}>{envelope.name}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
      </DialogFooter>
    </form>
  );
}
