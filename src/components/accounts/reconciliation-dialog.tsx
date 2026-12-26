"use client";

import { useState, type FormEvent } from "react";
import { endOfYear, format } from "date-fns";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { calculateAccountBalanceAsOf, ledgerBalanceToStatementBalance, statementBalanceToLedgerBalance } from "@/lib/accounts";
import { formatMoney } from "@/lib/format-money";
import { transactionLedgerDate } from "@/lib/ledger-date";
import type { Account, AccountReconciliation, Transaction } from "@/types";
import { moneyInput } from "@/lib/money";

type ReconciliationProps = {
  account: Account;
  transactions: Transaction[];
  activeYear: number;
  onSave: (values: Omit<AccountReconciliation, "id" | "createdAt">) => Promise<AccountReconciliation>;
};

export function ReconciliationDialog({ open, onOpenChange, ...props }: ReconciliationProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Reconcile {props.account.name}</DialogTitle>
          <DialogDescription>Enter the date and ending balance printed on the bank statement. This never changes a transaction.</DialogDescription>
        </DialogHeader>
        <ReconciliationForm {...props} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ReconciliationForm({ account, transactions, activeYear, onSave, onDone }: ReconciliationProps & { onDone: () => void }) {
  const { toast } = useToast();
  const [statementDate, setStatementDate] = useState(() => {
    const today = new Date();
    return format(activeYear === today.getFullYear() ? today : endOfYear(new Date(activeYear, 0, 1)), "yyyy-MM-dd");
  });
  // Starts empty: filling in Ledgerly's own balance would always appear to match.
  const [statementBalance, setStatementBalance] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typed = moneyInput(statementBalance);
  const entered = typed ?? 0;
  const valid = typed !== null && Boolean(statementDate);
  const ledgerBalance = statementDate ? calculateAccountBalanceAsOf(account, transactions, statementDate) : account.openingBalance;
  const ledgerShown = ledgerBalanceToStatementBalance(account, ledgerBalance);
  const internalBalance = valid ? statementBalanceToLedgerBalance(account, entered) : 0;
  const differenceCents = valid ? Math.round((internalBalance - ledgerBalance) * 100) : 0;
  const balanced = valid && differenceCents === 0;
  const shownDifference = valid ? Math.round((entered - ledgerShown) * 100) / 100 : 0;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        accountId: account.id,
        statementDate,
        statementBalance: internalBalance,
        ledgerBalance,
        difference: differenceCents / 100,
        transactionCount: transactions.filter((transaction) =>
          (transaction.accountId === account.id || (!transaction.accountId && account.isDefault))
          && transactionLedgerDate(transaction) <= statementDate).length,
        status: balanced ? "reconciled" : "needs-review",
        note: note.trim() || undefined,
      });
      toast({
        title: balanced ? "Account reconciled" : "Difference saved",
        description: balanced ? `Ledgerly matches the ${format(new Date(`${statementDate}T12:00:00`), "MMM d, yyyy")} statement.` : "It is listed under Statement checks until a later one matches.",
      });
      onDone();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The statement check could not be saved. Try again.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="statement-date">Statement date</Label>
          <Input id="statement-date" type="date" required value={statementDate} onChange={(event) => setStatementDate(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="statement-balance">{account.classification === "liability" ? "Amount owed on the statement" : "Ending balance on the statement"}</Label>
          <Input id="statement-balance" type="number" inputMode="decimal" step="0.01" required className="tabular-nums" value={statementBalance} onChange={(event) => setStatementBalance(event.target.value)} />
          {account.classification === "liability" ? <p className="text-sm text-muted-foreground">Use a minus sign if the card owes you.</p> : null}
        </div>
      </div>
      <dl className="border-t border-rule">
        <div className="flex justify-between border-b py-2"><dt>Ledgerly on that date</dt><dd className="tabular-nums">{formatMoney(ledgerShown)}</dd></div>
        <div className="flex justify-between border-b py-2 font-semibold"><dt>Difference</dt><dd className={valid && !balanced ? "tabular-nums text-destructive" : "tabular-nums"}>{valid ? formatMoney(shownDifference) : "Enter the balance"}</dd></div>
      </dl>
      {valid ? (
        <p role="status" className={balanced ? "border-l-2 border-primary pl-3 text-sm" : "border-l-2 border-warning pl-3 text-sm"}>
          {balanced ? "The balances match." : "Look for a missing or repeated entry, a wrong amount, or an entry dated on the other side of the statement date."}
        </p>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="reconciliation-note">Note (optional)</Label>
        <Textarea id="reconciliation-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={saving || !valid}>{saving ? "Saving…" : balanced || !valid ? "Mark reconciled" : "Save the difference"}</Button>
      </DialogFooter>
    </form>
  );
}
