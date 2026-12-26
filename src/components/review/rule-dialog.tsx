"use client";

import { useState, type FormEvent } from "react";

import { CategorySelector } from "@/components/category-selector";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { useAccounts } from "@/hooks/use-accounts";
import { useCategories } from "@/hooks/use-categories";
import { useCategorizationRules } from "@/hooks/use-categorization-rules";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useToast } from "@/hooks/use-toast";
import { findCategoryWithPathById } from "@/lib/category-tree";

export function RuleDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add rule</DialogTitle>
          <DialogDescription>It runs on what is waiting now and on every future import. It never changes a category you chose yourself.</DialogDescription>
        </DialogHeader>
        <RuleForm onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function RuleForm({ onDone }: { onDone: () => void }) {
  const { categories } = useCategories();
  const { activeAccounts } = useAccounts();
  const { activeEnvelopes } = useEnvelopes();
  const { addRule, applyRules } = useCategorizationRules();
  const { toast } = useToast();
  const [type, setType] = useState<"expense" | "income">("expense");
  const [field, setField] = useState<"merchant" | "description">("merchant");
  const [operator, setOperator] = useState<"contains" | "exact">("contains");
  const [text, setText] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [name, setName] = useState("");
  const [accountId, setAccountId] = useState("");
  const [envelopeId, setEnvelopeId] = useState("");
  const [minimum, setMinimum] = useState("");
  const [maximum, setMaximum] = useState("");
  const [bankCategory, setBankCategory] = useState("");
  const [priority, setPriority] = useState("100");
  const [markReviewed, setMarkReviewed] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const match = text.trim();
    const path = findCategoryWithPathById(categoryId, categories)?.path.map((item) => item.name).join(" > ");
    const low = minimum.trim() ? Number(minimum) : undefined;
    const high = maximum.trim() ? Number(maximum) : undefined;
    if (!match) return setError("Enter the text to look for.");
    if (!path) return setError("Choose a category.");
    if ((low !== undefined && !(low >= 0)) || (high !== undefined && !(high >= 0))) return setError("Amounts must be zero or more.");
    if (low !== undefined && high !== undefined && low > high) return setError("The smallest amount is larger than the largest.");

    setSaving(true);
    setError(null);
    try {
      await addRule({
        name: name.trim() || match,
        enabled: true,
        priority: Number(priority) || 100,
        conditions: {
          direction: type,
          ...(accountId ? { accountIds: [accountId] } : {}),
          ...(field === "merchant" ? { merchantMatch: { operator, value: match } } : { descriptionMatch: { operator, value: match } }),
          ...(bankCategory.trim() ? { providerCategoryDetailed: bankCategory.trim().toUpperCase() } : {}),
          ...(low !== undefined ? { minimumAmount: low } : {}),
          ...(high !== undefined ? { maximumAmount: high } : {}),
        },
        actions: { categoryId, categoryName: path, ...(envelopeId ? { envelopeId } : {}), markReviewed },
      });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The rule could not be saved. Try again.");
      setSaving(false);
      return;
    }
    // The rule is saved by now, so a failure here must not invite a second copy.
    try {
      const updated = Number((await applyRules()).updated ?? 0);
      toast({ title: "Rule added", description: updated ? `${updated} waiting transaction${updated === 1 ? " was" : "s were"} categorized.` : "Nothing waiting matched it." });
    } catch {
      toast({ variant: "destructive", title: "Rule added, but not run yet", description: "It will apply to the next import." });
    }
    onDone();
  };

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <Segmented label="Applies to" value={type} options={[["expense", "Spending"], ["income", "Income"]] as const} onChange={(next) => { setType(next); setCategoryId(""); }} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="rule-field">When the</Label>
          <NativeSelect id="rule-field" value={field} onChange={(event) => setField(event.target.value as typeof field)}>
            <option value="merchant">Merchant</option>
            <option value="description">Description</option>
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rule-operator">Match</Label>
          <NativeSelect id="rule-operator" value={operator} onChange={(event) => setOperator(event.target.value as typeof operator)}>
            <option value="contains">Contains</option>
            <option value="exact">Is exactly</option>
          </NativeSelect>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="rule-text">Text</Label>
        <Input id="rule-text" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="rule-category">Use this category</Label>
        <CategorySelector id="rule-category" categories={categories} type={type} value={categoryId} onValueChange={setCategoryId} placeholder="Choose a category" />
      </div>
      <details>
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm text-link md:min-h-8">More conditions</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="rule-minimum">Smallest amount</Label><Input id="rule-minimum" type="number" min="0" step="0.01" inputMode="decimal" value={minimum} onChange={(event) => setMinimum(event.target.value)} placeholder="Any" /></div>
          <div className="space-y-1.5"><Label htmlFor="rule-maximum">Largest amount</Label><Input id="rule-maximum" type="number" min="0" step="0.01" inputMode="decimal" value={maximum} onChange={(event) => setMaximum(event.target.value)} placeholder="Any" /></div>
          <div className="space-y-1.5">
            <Label htmlFor="rule-account">Account</Label>
            <NativeSelect id="rule-account" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
              <option value="">Every account</option>
              {activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
            </NativeSelect>
          </div>
          {activeEnvelopes.length ? (
            <div className="space-y-1.5">
              <Label htmlFor="rule-envelope">Also use envelope</Label>
              <NativeSelect id="rule-envelope" value={envelopeId} onChange={(event) => setEnvelopeId(event.target.value)}>
                <option value="">None</option>
                {activeEnvelopes.map((envelope) => <option key={envelope.id} value={envelope.id}>{envelope.name}</option>)}
              </NativeSelect>
            </div>
          ) : null}
          <div className="space-y-1.5"><Label htmlFor="rule-bank-category">Bank&apos;s category code</Label><Input id="rule-bank-category" autoComplete="off" value={bankCategory} onChange={(event) => setBankCategory(event.target.value)} placeholder="Any" /></div>
          <div className="space-y-1.5"><Label htmlFor="rule-priority">Priority</Label><Input id="rule-priority" type="number" value={priority} onChange={(event) => setPriority(event.target.value)} aria-describedby="rule-priority-help" /><p id="rule-priority-help" className="text-sm text-muted-foreground">The higher number wins when two rules match.</p></div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="rule-name">Rule name</Label><Input id="rule-name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} placeholder={text.trim() || "Same as the text"} /></div>
          <div className="flex items-center justify-between gap-4 sm:col-span-2">
            <div><Label htmlFor="rule-reviewed">Treat matches as reviewed</Label><p className="text-sm text-muted-foreground">Turn this off to check each match yourself.</p></div>
            <Switch id="rule-reviewed" checked={markReviewed} onCheckedChange={setMarkReviewed} />
          </div>
        </div>
      </details>
      {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Add rule"}</Button>
      </DialogFooter>
    </form>
  );
}
