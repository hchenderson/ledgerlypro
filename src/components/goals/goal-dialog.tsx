"use client";

import { useState, type FormEvent } from "react";
import { format } from "date-fns";

import { CategorySelector } from "@/components/category-selector";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useCategories } from "@/hooks/use-categories";
import { useEnvelopes } from "@/hooks/use-envelopes";
import type { Goal } from "@/types";
import { moneyInput, moneyInputText } from "@/lib/money";

export type GoalValues = Omit<Goal, "id">;
type Tracking = "manual" | "category" | "envelope";

const toInputDate = (value?: string) => (value ? format(new Date(value), "yyyy-MM-dd") : "");
/** Start of that day here, so a contribution made on the first day counts. */
const fromInputDate = (value: string) => (value ? new Date(`${value}T00:00:00`).toISOString() : undefined);

export function GoalDialog({ goal, open, onOpenChange, onSave }: {
  goal?: Goal;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (values: GoalValues, id?: string) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{goal ? "Edit goal" : "Add goal"}</DialogTitle>
          <DialogDescription>You can record progress yourself, or let Ledgerly take it from your books.</DialogDescription>
        </DialogHeader>
        <GoalForm goal={goal} onSave={onSave} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function GoalForm({ goal, onSave, onDone }: {
  goal?: Goal;
  onSave: (values: GoalValues, id?: string) => Promise<void>;
  onDone: () => void;
}) {
  const { categories } = useCategories();
  const { activeEnvelopes } = useEnvelopes();
  const [name, setName] = useState(goal?.name ?? "");
  const [target, setTarget] = useState(goal ? moneyInputText(goal.targetAmount) : "");
  const [saved, setSaved] = useState(goal ? moneyInputText(goal.savedAmount) : "");
  const [targetDate, setTargetDate] = useState(toInputDate(goal?.targetDate));
  const [tracking, setTracking] = useState<Tracking>(goal?.linkedEnvelopeId ? "envelope" : goal?.linkedCategoryId ? "category" : "manual");
  const [categoryId, setCategoryId] = useState(goal?.linkedCategoryId ?? "");
  const [envelopeId, setEnvelopeId] = useState(goal?.linkedEnvelopeId ?? "");
  const [startDate, setStartDate] = useState(toInputDate(goal?.contributionStartDate));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const targetAmount = moneyInput(target);
    const savedAmount = tracking === "manual" ? moneyInput(saved || 0) : 0;
    if (name.trim().length < 2) return setError("Enter a name.");
    if (targetAmount === null || targetAmount <= 0) return setError("Enter a target above zero, in dollars and cents.");
    if (savedAmount === null || savedAmount < 0) return setError("Enter the amount saved so far, or leave it blank.");
    if (tracking === "category" && !categoryId) return setError("Choose a category.");
    if (tracking === "envelope" && !envelopeId) return setError("Choose an envelope.");

    setSaving(true);
    setError(null);
    try {
      await onSave({
        name: name.trim(),
        targetAmount,
        savedAmount,
        targetDate: fromInputDate(targetDate),
        linkedCategoryId: tracking === "category" ? categoryId : undefined,
        linkedEnvelopeId: tracking === "envelope" ? envelopeId : undefined,
        contributionStartDate: tracking === "category" ? fromInputDate(startDate) : undefined,
      }, goal?.id);
      onDone();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The goal could not be saved. Try again.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="goal-name">Name</Label>
        <Input id="goal-name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="goal-target">Target amount</Label>
          <Input id="goal-target" type="number" min="0" step="0.01" inputMode="decimal" className="tabular-nums" value={target} onChange={(event) => setTarget(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="goal-date">Target date (optional)</Label>
          <Input id="goal-date" type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="goal-tracking">Progress comes from</Label>
        <NativeSelect id="goal-tracking" value={tracking} onChange={(event) => setTracking(event.target.value as Tracking)}>
          <option value="manual">Amounts I add myself</option>
          <option value="category">Spending in a category</option>
          {activeEnvelopes.length > 0 || tracking === "envelope" ? <option value="envelope">The balance of an envelope</option> : null}
        </NativeSelect>
      </div>
      {tracking === "manual" ? (
        <div className="space-y-1.5">
          <Label htmlFor="goal-saved">Saved so far</Label>
          <Input id="goal-saved" type="number" min="0" step="0.01" inputMode="decimal" className="tabular-nums" value={saved} onChange={(event) => setSaved(event.target.value)} placeholder="0.00" />
        </div>
      ) : tracking === "category" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="goal-category">Category</Label>
            <CategorySelector id="goal-category" categories={categories} type="expense" value={categoryId} onValueChange={setCategoryId} placeholder="Choose a category" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="goal-start">Count from (optional)</Label>
            <Input id="goal-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="goal-envelope">Envelope</Label>
          <NativeSelect id="goal-envelope" value={envelopeId} onChange={(event) => setEnvelopeId(event.target.value)}>
            <option value="" disabled>Choose an envelope</option>
            {activeEnvelopes.map((envelope) => <option key={envelope.id} value={envelope.id}>{envelope.name}</option>)}
          </NativeSelect>
        </div>
      )}
      {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save goal"}</Button>
      </DialogFooter>
    </form>
  );
}

export function ContributionDialog({ goal, onOpenChange, onContribute }: {
  goal: Goal | null;
  onOpenChange: (open: boolean) => void;
  onContribute: (goal: Goal, amount: number) => Promise<void>;
}) {
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { setAmount(""); setError(null); onOpenChange(false); };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const value = moneyInput(amount);
    if (!goal) return;
    if (value === null || value <= 0) return setError("Enter an amount above zero, in dollars and cents.");
    setSaving(true);
    try {
      await onContribute(goal, value);
      close();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "It could not be added. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(goal)} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add to {goal?.name}</DialogTitle>
          <DialogDescription>This updates the goal only. It does not move money or add a transaction.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="contribution-amount">Amount</Label>
            <Input id="contribution-amount" type="number" min="0" step="0.01" inputMode="decimal" className="tabular-nums" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </div>
          {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={close}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Adding…" : "Add"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
