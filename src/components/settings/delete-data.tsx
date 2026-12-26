"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signOut as firebaseSignOut,
} from "firebase/auth";
import { format, parseISO } from "date-fns";

import { SettingsSection } from "@/components/settings/settings-section";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { useSettingsData } from "@/hooks/use-settings-data";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions, useTransactionData } from "@/hooks/use-transactions";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { auth } from "@/lib/firebase";
import { transactionLedgerDate } from "@/lib/ledger-date";

type Action = "period" | "transactions" | "data" | "account";

const count = (value: number) => `${value.toLocaleString("en-US")} transaction${value === 1 ? "" : "s"}`;
const longDate = (value: string) => format(parseISO(value), "MMMM d, yyyy");

export function DeleteData() {
  const { transactions, loading } = useAllTransactions({ respectAccountFilter: false });
  const { reportingTimeZone } = useAuth();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const validPeriod = Boolean(from && to && from <= to);

  const inPeriod = useMemo(() => validPeriod
    ? transactions.filter((transaction) => {
        const date = transactionLedgerDate(transaction, reportingTimeZone);
        return date >= from && date <= to;
      }).length
    : 0, [from, reportingTimeZone, to, transactions, validPeriod]);

  const copy: Record<Action, { title: string; body: string; phrase: string; confirm: string }> = {
    period: {
      title: "Delete transactions in these dates?",
      body: validPeriod ? `${count(inPeriod)} from ${longDate(from)} to ${longDate(to)} will be deleted, along with the other side of any transfer.` : "",
      phrase: "DELETE TRANSACTIONS",
      confirm: "Delete transactions",
    },
    transactions: {
      title: "Delete every transaction?",
      body: `${count(transactions.length)} in every year and account will be deleted. Your categories, budgets and accounts stay.`,
      phrase: "DELETE ALL TRANSACTIONS",
      confirm: "Delete all transactions",
    },
    data: {
      title: "Delete all financial data?",
      body: "Transactions, categories, rules, reports, budgets, goals, recurring items, envelopes and statement checks will be deleted. Your accounts, bank connections and sign-in stay. Disconnect your banks first if you do not want their transactions to come back.",
      phrase: "DELETE ALL DATA",
      confirm: "Delete all data",
    },
    account: {
      title: "Delete your Ledgerly account?",
      body: "Your banks will be disconnected, and your sign-in and everything in your books will be deleted.",
      phrase: "DELETE",
      confirm: "Delete account",
    },
  };

  const row = "flex flex-col gap-3 border-b pb-5 last:border-b-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6";
  const danger = "shrink-0 text-destructive hover:text-destructive";

  return (
    <SettingsSection id="delete-data" title="Delete data" note="Deleted records cannot be brought back. Export what you want to keep first.">
      <div className="space-y-3 border-b pb-5">
        <p className="font-medium">Transactions in a period</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5"><Label htmlFor="delete-from">From</Label><Input id="delete-from" type="date" className="w-40" value={from} onChange={(event) => setFrom(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="delete-to">To</Label><Input id="delete-to" type="date" className="w-40" value={to} onChange={(event) => setTo(event.target.value)} /></div>
          <Button variant="outline" className={danger} disabled={loading || inPeriod === 0} onClick={() => setAction("period")}>Delete…</Button>
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {from && to ? validPeriod ? loading ? "Counting…" : inPeriod ? `${count(inPeriod)} in these dates.` : "No transactions in these dates." : "The first date must come before the last." : "Choose both dates to see how many there are."}
        </p>
      </div>
      <div className={row}>
        <div><p className="font-medium">All transactions</p><p className="text-sm text-muted-foreground">Keeps your categories, budgets and accounts.</p></div>
        <Button variant="outline" className={danger} disabled={loading || transactions.length === 0} onClick={() => setAction("transactions")}>Delete all transactions…</Button>
      </div>
      <div className={row}>
        <div><p className="font-medium">All financial data</p><p className="text-sm text-muted-foreground">Keeps only your accounts, bank connections and sign-in.</p></div>
        <Button variant="outline" className={danger} onClick={() => setAction("data")}>Delete all data…</Button>
      </div>
      <div className={row}>
        <div><p className="font-medium">Your Ledgerly account</p><p className="text-sm text-muted-foreground">Removes your sign-in and everything in it.</p></div>
        <Button variant="outline" className={danger} onClick={() => setAction("account")}>Delete account…</Button>
      </div>

      <Dialog open={Boolean(action)} onOpenChange={(open) => { if (!open) setAction(null); }}>
        <DialogContent className="sm:max-w-md">
          {action ? (
            <>
              <DialogHeader>
                <DialogTitle>{copy[action].title}</DialogTitle>
                <DialogDescription>{copy[action].body} This cannot be undone.</DialogDescription>
              </DialogHeader>
              <ConfirmForm action={action} phrase={copy[action].phrase} confirm={copy[action].confirm} from={from} to={to} onClose={(deleted) => { setAction(null); if (deleted) { setFrom(""); setTo(""); } }} />
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}

function ConfirmForm({ action, phrase, confirm, from, to, onClose }: {
  action: Action;
  phrase: string;
  confirm: string;
  from: string;
  to: string;
  onClose: (deleted: boolean) => void;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const { toast } = useToast();
  const { clearAllData } = useSettingsData();
  const { clearTransactions, clearTransactionsByDateRange } = useTransactionData();
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const usesPassword = Boolean(user?.providerData.some((provider) => provider.providerId === "password"));
  const needsPassword = action === "account" && usesPassword;

  const deleteAccount = async () => {
    if (!user) throw new Error("Sign in again to continue.");
    if (usesPassword) {
      if (!user.email) throw new Error("Sign in again to continue.");
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    } else {
      await reauthenticateWithPopup(user, new GoogleAuthProvider());
    }
    await user.getIdToken(true);
    const response = await authenticatedFetch(user, "/api/account/delete", { method: "POST" });
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(payload.error || "The account could not be deleted.");
    await firebaseSignOut(auth).catch(() => undefined);
    router.replace("/signin");
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (typed.trim() !== phrase || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (action === "period") await clearTransactionsByDateRange(parseISO(from), parseISO(to));
      else if (action === "transactions") await clearTransactions();
      else if (action === "data") await clearAllData();
      else return await deleteAccount();
      toast({ title: action === "data" ? "All financial data deleted" : "Transactions deleted" });
      onClose(true);
    } catch (submitError) {
      const code = (submitError as { code?: string }).code;
      setError(code === "auth/wrong-password" || code === "auth/invalid-credential"
        ? "That password is not right."
        : submitError instanceof Error ? submitError.message : "Nothing was confirmed as deleted. Try again.");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="delete-phrase">Type {phrase} to confirm</Label>
        <Input id="delete-phrase" autoComplete="off" autoCapitalize="characters" spellCheck={false} value={typed} onChange={(event) => setTyped(event.target.value)} />
      </div>
      {needsPassword ? (
        <div className="space-y-1.5">
          <Label htmlFor="delete-password">Password</Label>
          <Input id="delete-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        </div>
      ) : action === "account" ? <p className="text-sm text-muted-foreground">Google will ask you to sign in again first.</p> : null}
      {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" disabled={busy} onClick={() => onClose(false)}>Keep everything</Button>
        <Button type="submit" variant="destructive" disabled={busy || typed.trim() !== phrase || (needsPassword && !password)}>{busy ? "Deleting…" : confirm}</Button>
      </DialogFooter>
    </form>
  );
}
