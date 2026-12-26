"use client";

import { useState, type FormEvent } from "react";
import { format } from "date-fns";

import { CategoryMultiSelect } from "@/components/category-selector";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useAccounts } from "@/hooks/use-accounts";
import { useCategories } from "@/hooks/use-categories";
import { useEnvelopes, type NewEnvelope } from "@/hooks/use-envelopes";
import { useToast } from "@/hooks/use-toast";
import { formatMoney } from "@/lib/format-money";
import type { Envelope, EnvelopeFundingFrequency, EnvelopeRollover, EnvelopeType } from "@/types";
import { moneyInput, moneyInputText } from "@/lib/money";

export const ENVELOPE_TYPE_LABELS: Record<EnvelopeType, string> = {
  "monthly-spending": "Monthly spending",
  bills: "Bills reserve",
  "sinking-fund": "Sinking fund",
  savings: "Savings",
  buffer: "Operating buffer",
};

const COLORS: Array<[string, string]> = [
  ["#285943", "Green"],
  ["#293a5e", "Navy"],
  ["#0f766e", "Teal"],
  ["#7c3aed", "Purple"],
  ["#b45309", "Amber"],
  ["#be123c", "Red"],
];

export function EnvelopeDialog({ envelope, balances, open, onOpenChange }: {
  envelope?: Envelope;
  balances: Map<string, number>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{envelope ? "Edit envelope" : "Add envelope"}</DialogTitle>
          <DialogDescription>An envelope keeps the money in one of your accounts for one purpose.</DialogDescription>
        </DialogHeader>
        <EnvelopeForm envelope={envelope} balances={balances} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function EnvelopeForm({ envelope, balances, onDone }: { envelope?: Envelope; balances: Map<string, number>; onDone: () => void }) {
  const { activeAccounts, primaryAccountId } = useAccounts();
  const { categories } = useCategories();
  const { envelopes, activeEnvelopes, addEnvelope, updateEnvelope } = useEnvelopes();
  const { toast } = useToast();
  const [name, setName] = useState(envelope?.name ?? "");
  const [type, setType] = useState<EnvelopeType>(envelope?.type ?? "sinking-fund");
  const [accountId, setAccountId] = useState(envelope?.backingAccountId ?? "");
  const [starting, setStarting] = useState("");
  const [target, setTarget] = useState(envelope?.targetAmount ? moneyInputText(envelope.targetAmount) : "");
  const [targetDate, setTargetDate] = useState(envelope?.targetDate ? format(new Date(envelope.targetDate), "yyyy-MM-dd") : "");
  const [categoryIds, setCategoryIds] = useState<string[]>(envelope?.categoryIds ?? []);
  const [frequency, setFrequency] = useState<EnvelopeFundingFrequency>(envelope?.fundingFrequency ?? "manual");
  const [funding, setFunding] = useState(envelope?.fundingAmount ? moneyInputText(envelope.fundingAmount) : "");
  const [percentage, setPercentage] = useState(envelope?.paycheckPercentage ? String(envelope.paycheckPercentage) : "");
  const [dueDay, setDueDay] = useState(envelope?.dueDay ? String(envelope.dueDay) : "");
  const [rollover, setRollover] = useState<EnvelopeRollover>(envelope?.rollover ?? "rollover");
  const [color, setColor] = useState(envelope?.color ?? COLORS[envelopes.length % COLORS.length][0]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const taken = new Set(activeEnvelopes.filter((item) => item.id !== envelope?.id).map((item) => item.backingAccountId));
  const available = activeAccounts.filter((account) => account.classification === "asset" && !taken.has(account.id));
  const accountBalance = accountId ? balances.get(accountId) ?? 0 : null;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const allocation = moneyInput(starting || 0) ?? NaN;
    const amounts = [moneyInput(target || 0) ?? NaN, moneyInput(funding || 0) ?? NaN, Number(percentage || 0)];
    if (!name.trim()) return setError("Enter a name.");
    if (!accountId) return setError("Choose the account that holds the money.");
    if (!envelope && !(allocation >= 0)) return setError("Enter the amount already set aside in dollars and cents.");
    if (amounts.some((amount) => !(amount >= 0))) return setError("Enter amounts in dollars and cents, zero or more.");
    if (amounts[2] > 100) return setError("The share of each paycheck cannot be more than 100%.");
    if (dueDay && !(Number(dueDay) >= 1 && Number(dueDay) <= 31)) return setError("The due day must be from 1 to 31.");

    setSaving(true);
    setError(null);
    try {
      const values: NewEnvelope = {
        name: name.trim(),
        type,
        backingAccountId: accountId,
        categoryIds,
        targetAmount: amounts[0],
        targetDate: frequency === "target-date" && targetDate ? new Date(`${targetDate}T00:00:00`).toISOString() : undefined,
        dueDay: type === "bills" && dueDay ? Math.round(Number(dueDay)) : undefined,
        fundingFrequency: frequency,
        fundingAmount: amounts[1],
        paycheckPercentage: amounts[2],
        priority: envelope?.priority ?? envelopes.length,
        rollover,
        color,
        icon: envelope?.icon ?? "WalletCards",
      };
      if (envelope) await updateEnvelope(envelope.id, values);
      else await addEnvelope(values, allocation);
      toast({ title: envelope ? "Envelope updated" : "Envelope added", description: values.name });
      onDone();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The envelope could not be saved. Try again.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="envelope-name">Name</Label>
        <Input id="envelope-name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="envelope-type">Purpose</Label>
        <NativeSelect id="envelope-type" value={type} onChange={(event) => setType(event.target.value as EnvelopeType)}>
          {Object.entries(ENVELOPE_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </NativeSelect>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="envelope-account">Account that holds the money</Label>
        <NativeSelect id="envelope-account" value={accountId} aria-describedby="envelope-account-help" onChange={(event) => setAccountId(event.target.value)}>
          <option value="" disabled>Choose an account</option>
          {available.map((account) => <option key={account.id} value={account.id}>{account.name}{account.id === primaryAccountId ? " (main)" : ""}</option>)}
        </NativeSelect>
        <p id="envelope-account-help" className="text-sm text-muted-foreground">Each account can hold one envelope.</p>
      </div>
      {!envelope ? (
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="envelope-starting">Amount already set aside</Label>
          <Input id="envelope-starting" type="number" min="0" step="0.01" inputMode="decimal" className="tabular-nums" value={starting} onChange={(event) => setStarting(event.target.value)} placeholder="0.00" />
          {accountBalance !== null ? (
            <p className="text-sm text-muted-foreground">
              That account holds {formatMoney(accountBalance)} in Ledgerly.{" "}
              {accountBalance > 0 ? <button type="button" className="text-link text-foreground" onClick={() => setStarting(accountBalance.toFixed(2))}>Use all of it</button> : null}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-1.5 sm:col-span-2">
        <Label>Categories paid from it</Label>
        <CategoryMultiSelect categories={categories} type="expense" selected={categoryIds} onChange={setCategoryIds} placeholder="None" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="envelope-target">Target (optional)</Label>
        <Input id="envelope-target" type="number" min="0" step="0.01" inputMode="decimal" className="tabular-nums" value={target} onChange={(event) => setTarget(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="envelope-frequency">Suggest funding</Label>
        <NativeSelect id="envelope-frequency" value={frequency} onChange={(event) => setFrequency(event.target.value as EnvelopeFundingFrequency)}>
          <option value="manual">Never</option>
          <option value="monthly">Every month</option>
          <option value="paycheck">From each paycheck</option>
          <option value="target-date">Until the target is met</option>
        </NativeSelect>
      </div>
      {frequency === "monthly" ? (
        <div className="space-y-1.5">
          <Label htmlFor="envelope-funding">Amount each month</Label>
          <Input id="envelope-funding" type="number" min="0" step="0.01" inputMode="decimal" className="tabular-nums" value={funding} onChange={(event) => setFunding(event.target.value)} />
        </div>
      ) : frequency === "paycheck" ? (
        <div className="space-y-1.5">
          <Label htmlFor="envelope-percentage">Share of each paycheck (%)</Label>
          <Input id="envelope-percentage" type="number" min="0" max="100" step="0.1" inputMode="decimal" value={percentage} onChange={(event) => setPercentage(event.target.value)} />
        </div>
      ) : frequency === "target-date" ? (
        <div className="space-y-1.5">
          <Label htmlFor="envelope-date">Target date (optional)</Label>
          <Input id="envelope-date" type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} />
        </div>
      ) : null}
      {type === "bills" ? (
        <div className="space-y-1.5">
          <Label htmlFor="envelope-due">Usual due day</Label>
          <Input id="envelope-due" type="number" min="1" max="31" inputMode="numeric" value={dueDay} onChange={(event) => setDueDay(event.target.value)} />
        </div>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="envelope-rollover">When the month ends</Label>
        <NativeSelect id="envelope-rollover" value={rollover} onChange={(event) => setRollover(event.target.value as EnvelopeRollover)}>
          <option value="rollover">Keep the balance</option>
          <option value="reset">Review and reset</option>
          <option value="sweep">Review and move the extra</option>
        </NativeSelect>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="envelope-color">Color</Label>
        <div className="flex items-center gap-3">
          <span className="h-4 w-4 shrink-0" style={{ backgroundColor: color }} aria-hidden="true" />
          <NativeSelect id="envelope-color" value={color} onChange={(event) => setColor(event.target.value)}>
            {COLORS.some(([value]) => value === color) ? null : <option value={color}>Current color</option>}
            {COLORS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </NativeSelect>
        </div>
      </div>
      {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive sm:col-span-2">{error}</p> : null}
      <DialogFooter className="gap-2 sm:col-span-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save envelope"}</Button>
      </DialogFooter>
    </form>
  );
}

export function AdjustmentDialog({ envelope, onClose }: { envelope?: Envelope; onClose: () => void }) {
  return (
    <Dialog open={Boolean(envelope)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Correct {envelope?.name}</DialogTitle>
          <DialogDescription>Changes what the envelope says it holds. No money moves and no account changes.</DialogDescription>
        </DialogHeader>
        {envelope ? <AdjustmentForm envelope={envelope} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AdjustmentForm({ envelope, onDone }: { envelope: Envelope; onDone: () => void }) {
  const { addAdjustment } = useEnvelopes();
  const { toast } = useToast();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const value = moneyInput(amount);
    if (!value) return setError("Enter an amount above or below zero, in dollars and cents.");
    setSaving(true);
    try {
      await addAdjustment(envelope.id, value, note);
      toast({ title: "Envelope corrected", description: envelope.name });
      onDone();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The correction could not be saved. Try again.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="adjustment-amount">Add or take away</Label>
        <Input id="adjustment-amount" type="number" step="0.01" className="tabular-nums" value={amount} onChange={(event) => setAmount(event.target.value)} aria-describedby="adjustment-help" />
        <p id="adjustment-help" className="text-sm text-muted-foreground">Use a minus sign to take away.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="adjustment-note">Reason</Label>
        <Input id="adjustment-note" value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save correction"}</Button>
      </DialogFooter>
    </form>
  );
}
