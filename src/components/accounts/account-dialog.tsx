"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useAccounts } from "@/hooks/use-accounts";
import { useToast } from "@/hooks/use-toast";
import { ACCOUNT_TYPE_LABELS, displayAccountBalance, normalizeOpeningBalance } from "@/lib/accounts";
import type { Account, AccountRole, AccountType } from "@/types";
import { moneyInput, moneyInputText } from "@/lib/money";

export const ACCOUNT_ROLE_LABELS: Record<AccountRole, string> = {
  operating: "Main account",
  envelope: "Envelope account",
  debt: "Debt or credit",
  standard: "Standard",
};

export function AccountDialog({ account, open, onOpenChange }: {
  account?: Account;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{account ? "Edit account" : "Add account"}</DialogTitle>
          <DialogDescription>
            {account ? "Changing the opening balance changes every balance after it." : "The opening balance is what the account held just before its first entry in Ledgerly."}
          </DialogDescription>
        </DialogHeader>
        <AccountForm account={account} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted only while the dialog is open, so it always starts from the saved account. */
function AccountForm({ account, onDone }: { account?: Account; onDone: () => void }) {
  const { addAccount, updateAccount, setPrimaryAccount } = useAccounts();
  const { toast } = useToast();
  const [name, setName] = useState(account?.name ?? "");
  const [type, setType] = useState<AccountType>(account?.type ?? "checking");
  const [role, setRole] = useState<AccountRole>(
    account?.isDefault ? "operating" : account?.role ?? (account?.type === "credit" ? "debt" : "standard"),
  );
  const [institution, setInstitution] = useState(account?.institution ?? "");
  const [lastFour, setLastFour] = useState(account?.lastFour ?? "");
  const [openingBalance, setOpeningBalance] = useState(
    account ? moneyInputText(displayAccountBalance(account, account.openingBalance)) : "",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const cleanName = name.trim();
    const balance = moneyInput(openingBalance || 0);
    if (!cleanName) return setError("Enter an account name.");
    if (balance === null) return setError("Enter the opening balance in dollars and cents.");

    setSaving(true);
    setError(null);
    try {
      const values = {
        name: cleanName,
        type,
        role,
        openingBalance: normalizeOpeningBalance(type, balance),
        institution: institution.trim() || undefined,
        lastFour: lastFour || undefined,
        ...(account?.openingBalanceEstimated ? { openingBalanceEstimated: false } : {}),
      };
      const id = account ? account.id : (await addAccount(values)).id;
      if (account) await updateAccount(id, values);
      if (role === "operating" && !account?.isDefault) await setPrimaryAccount(id);
      toast({ title: account ? "Account updated" : "Account added", description: cleanName });
      onDone();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The account could not be saved. Try again.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="account-name">Account name</Label>
        <Input id="account-name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="account-type">Type</Label>
          <NativeSelect
            id="account-type"
            value={type}
            onChange={(event) => {
              const next = event.target.value as AccountType;
              setType(next);
              if (next === "credit") setRole("debt");
              else if (role === "debt") setRole("standard");
            }}
          >
            {Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="account-opening-balance">{type === "credit" ? "Opening amount owed" : "Opening balance"}</Label>
          <Input id="account-opening-balance" type="number" step="0.01" inputMode="decimal" className="tabular-nums" value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} placeholder="0.00" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="account-institution">Bank (optional)</Label>
          <Input id="account-institution" autoComplete="off" value={institution} onChange={(event) => setInstitution(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="account-last-four">Last four digits (optional)</Label>
          <Input id="account-last-four" autoComplete="off" inputMode="numeric" maxLength={4} value={lastFour} onChange={(event) => setLastFour(event.target.value.replace(/\D/g, "").slice(0, 4))} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="account-role">Use in budgeting</Label>
        <NativeSelect id="account-role" value={role} disabled={Boolean(account?.isDefault)} onChange={(event) => setRole(event.target.value as AccountRole)}>
          {Object.entries(ACCOUNT_ROLE_LABELS).map(([value, label]) => (
            <option key={value} value={value} disabled={value === "operating" && type === "credit"}>{label}</option>
          ))}
        </NativeSelect>
        <p className="text-sm text-muted-foreground">
          {account?.isDefault ? "This is the main account. To change that, make another account the main one." : "Only one account is the main one. Choosing it here replaces the current one."}
        </p>
      </div>
      {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save account"}</Button>
      </DialogFooter>
    </form>
  );
}
