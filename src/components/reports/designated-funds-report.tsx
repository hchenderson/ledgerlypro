"use client";

import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { ReportDocument, ReportSection, ReportTable } from "@/components/reports/report-document";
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
import { CategoryMultiSelect } from "@/components/category-selector";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/hooks/use-auth";
import { useCategories } from "@/hooks/use-categories";
import {
  type NewDesignatedFund,
  useDesignatedFunds,
} from "@/hooks/use-designated-funds";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions } from "@/hooks/use-transactions";
import {
  computeDesignatedFundResult,
  computeOperatingSummary,
} from "@/lib/designated-funds";
import { formatMoney } from "@/lib/format-money";
import type { DesignatedFund } from "@/types";
import { moneyInput, moneyInputText } from "@/lib/money";

function FundDialog({
  fund,
  open,
  onOpenChange,
  onDelete,
}: {
  fund?: DesignatedFund;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete?: () => void;
}) {
  const { activeYear } = useAuth();
  const { categories } = useCategories();
  const { addFund, updateFund } = useDesignatedFunds();
  const { toast } = useToast();
  const [name, setName] = useState(fund?.name ?? "");
  const [incomeCategoryIds, setIncomeCategoryIds] = useState(
    fund?.incomeCategoryIds ?? [],
  );
  const [expenseCategoryIds, setExpenseCategoryIds] = useState(
    fund?.expenseCategoryIds ?? [],
  );
  const [openingBalance, setOpeningBalance] = useState(
    moneyInputText(fund?.openingBalance ?? 0),
  );
  const [openingBalanceDate, setOpeningBalanceDate] = useState(
    fund?.openingBalanceDate.slice(0, 10) ?? `${activeYear}-01-01`,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!name.trim() || incomeCategoryIds.length === 0 || expenseCategoryIds.length === 0) {
      setError("Enter a fund name and select at least one received and one sent category.");
      return;
    }
    const balance = moneyInput(openingBalance);
    if (balance === null || !openingBalanceDate) {
      setError("Enter a valid opening balance and date.");
      return;
    }
    const values: NewDesignatedFund = {
      name: name.trim(),
      incomeCategoryIds,
      expenseCategoryIds,
      openingBalance: balance,
      openingBalanceDate: new Date(`${openingBalanceDate}T00:00:00`).toISOString(),
    };
    setSaving(true);
    setError(null);
    try {
      if (fund) await updateFund(fund.id, values);
      else await addFund(values);
      toast({
        title: fund ? "Designated fund updated" : "Designated fund created",
        description: `${values.name} will now be separated from church operations.`,
      });
      onOpenChange(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The fund could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{fund ? "Edit designated fund" : "New designated fund"}</DialogTitle>
          <DialogDescription>
            Choose the categories used when this money comes in and when it is sent on. Both are left out of church operations.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="fund-name">Fund name</Label><Input id="fund-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Missionary Support" /></div>
          <div className="space-y-2 sm:col-span-2"><Label>Received categories</Label><CategoryMultiSelect categories={categories} type="income" selected={incomeCategoryIds} onChange={setIncomeCategoryIds} placeholder="Select missionary income categories" /><p className="text-xs text-muted-foreground">Split-deposit lines assigned to these categories count as designated money received.</p></div>
          <div className="space-y-2 sm:col-span-2"><Label>Sent or spent categories</Label><CategoryMultiSelect categories={categories} type="expense" selected={expenseCategoryIds} onChange={setExpenseCategoryIds} placeholder="Select missionary expense categories" /></div>
          <div className="space-y-2"><Label htmlFor="fund-opening">Opening amount held</Label><Input id="fund-opening" type="number" step="0.01" value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="fund-opening-date">Balance as of</Label><Input id="fund-opening-date" type="date" value={openingBalanceDate} onChange={(event) => setOpeningBalanceDate(event.target.value)} /></div>
        </div>
        {error ? <p className="text-sm font-medium text-destructive">{error}</p> : null}
        <DialogFooter>{onDelete ? <Button variant="outline" className="text-destructive sm:mr-auto" onClick={onDelete}>Delete…</Button> : null}<Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save fund"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DesignatedFundsReport() {
  const { activeYear } = useAuth();
  const { transactions, loading: transactionsLoading } = useAllTransactions();
  const { funds, loading, deleteFund } = useDesignatedFunds();
  const { toast } = useToast();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<DesignatedFund>();
  const [deleting, setDeleting] = useState<DesignatedFund>();
  const [from, setFrom] = useState(`${activeYear}-01-01`);
  const [to, setTo] = useState(`${activeYear}-12-31`);
  useEffect(() => {
    setFrom(`${activeYear}-01-01`);
    setTo(`${activeYear}-12-31`);
  }, [activeYear]);
  const range = useMemo(
    () => {
      const first = new Date(`${from}T00:00:00`);
      const last = new Date(`${to}T23:59:59.999`);
      return first.getTime() <= last.getTime()
        ? { from: first, to: last }
        : { from: new Date(`${to}T00:00:00`), to: new Date(`${from}T23:59:59.999`) };
    },
    [from, to],
  );
  const applyPreset = (preset: string) => {
    const ranges: Record<string, [string, string]> = {
      full: [`${activeYear}-01-01`, `${activeYear}-12-31`],
      h1: [`${activeYear}-01-01`, `${activeYear}-06-30`],
      h2: [`${activeYear}-07-01`, `${activeYear}-12-31`],
      q1: [`${activeYear}-01-01`, `${activeYear}-03-31`],
      q2: [`${activeYear}-04-01`, `${activeYear}-06-30`],
      q3: [`${activeYear}-07-01`, `${activeYear}-09-30`],
      q4: [`${activeYear}-10-01`, `${activeYear}-12-31`],
    };
    const selected = ranges[preset];
    if (selected) {
      setFrom(selected[0]);
      setTo(selected[1]);
    }
  };
  const results = useMemo(
    () => funds.map((fund) => computeDesignatedFundResult(fund, transactions, range)),
    [funds, range, transactions],
  );
  const operating = useMemo(
    () => computeOperatingSummary(funds, transactions, range),
    [funds, range, transactions],
  );
  const received = results.reduce((sum, result) => sum + result.received, 0);
  const spent = results.reduce((sum, result) => sum + result.spent, 0);
  const held = results.reduce((sum, result) => sum + result.endingBalance, 0);

  const removeFund = async (fund: DesignatedFund) => {
    try {
      await deleteFund(fund.id);
      toast({ title: `${fund.name} deleted` });
    } catch (error) {
      console.error("Could not delete the fund", error);
      toast({ variant: "destructive", title: "The fund was not deleted", description: "Try again." });
    }
  };

  if (loading || transactionsLoading) return <p className="text-muted-foreground">Loading designated funds…</p>;

  const inverted = from > to;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <div className="space-y-1.5"><Label htmlFor="designated-preset">Period</Label><Select onValueChange={applyPreset}><SelectTrigger id="designated-preset" className="w-40"><SelectValue placeholder="Choose dates" /></SelectTrigger><SelectContent><SelectItem value="full">Full year</SelectItem><SelectItem value="h1">First half</SelectItem><SelectItem value="h2">Second half</SelectItem><SelectItem value="q1">Quarter 1</SelectItem><SelectItem value="q2">Quarter 2</SelectItem><SelectItem value="q3">Quarter 3</SelectItem><SelectItem value="q4">Quarter 4</SelectItem></SelectContent></Select></div>
        <div className="space-y-1.5"><Label htmlFor="designated-from">From</Label><Input id="designated-from" type="date" className="w-40" value={from} onChange={(event) => setFrom(event.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="designated-to">To</Label><Input id="designated-to" type="date" className="w-40" value={to} onChange={(event) => setTo(event.target.value)} /></div>
        {funds.length > 0 ? <Button variant="outline" className="font-normal" onClick={() => window.print()}>Print</Button> : null}
        <Button className="sm:ml-auto" onClick={() => setCreating(true)}>New fund</Button>
        {inverted ? <p className="w-full text-sm text-muted-foreground">The first date is after the last, so the report reads them the other way round.</p> : null}
      </div>
      {funds.length === 0 ? (
        <p className="max-w-prose text-muted-foreground">No designated funds yet. A fund pairs the category you receive money under with the category you send it from, and reports both apart from church operations.</p>
      ) : (
        <ReportDocument
          id="designated-funds-report"
          title="Church operations and designated funds"
          facts={[`${format(range.from, "MMM d, yyyy")}–${format(range.to, "MMM d, yyyy")}`]}
        >
          <ReportSection id="designated-operations" title="Church operations" note="Designated money is left out of these figures.">
            <ReportTable
              label="Church operations"
              columns={[{ label: "Figure" }, { label: "Amount", numeric: true }]}
              rows={[
                { key: "income", cells: ["Income", formatMoney(operating.income)] },
                { key: "spending", cells: ["Spending", formatMoney(operating.expenses)] },
                { key: "result", total: true, cells: ["Operating result", formatMoney(operating.net)] },
              ]}
            />
          </ReportSection>
          <ReportSection id="designated-activity" title="Designated funds">
            <ReportTable
              label="Designated funds"
              columns={[
                { label: "Fund" },
                { label: "Opening", numeric: true, wide: true },
                { label: "Received", numeric: true },
                { label: "Sent", numeric: true },
                { label: "Held at the end", numeric: true },
              ]}
              rows={[
                ...results.map((result) => ({
                  key: result.fund.id,
                  cells: [
                    <button key="name" type="button" className="text-left text-link" aria-label={`Edit ${result.fund.name}`} onClick={() => setEditing(result.fund)}>{result.fund.name}</button>,
                    formatMoney(result.openingBalance),
                    formatMoney(result.received),
                    formatMoney(result.spent),
                    formatMoney(result.endingBalance),
                  ],
                })),
                {
                  key: "total",
                  total: true,
                  cells: ["Total", formatMoney(results.reduce((sum, result) => sum + result.openingBalance, 0)), formatMoney(received), formatMoney(spent), formatMoney(held)],
                },
              ]}
            />
          </ReportSection>
        </ReportDocument>
      )}
      {creating ? <FundDialog open={creating} onOpenChange={setCreating} /> : null}
      {editing ? <FundDialog key={editing.id} fund={editing} open={Boolean(editing)} onOpenChange={(open) => { if (!open) setEditing(undefined); }} onDelete={() => { setDeleting(editing); setEditing(undefined); }} /> : null}
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(undefined); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>Its money goes back into church operations in this report. Transactions and categories are not deleted.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { if (deleting) void removeFund(deleting); }}>Delete fund</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
