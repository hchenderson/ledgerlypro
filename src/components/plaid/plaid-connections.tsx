"use client";

import { useState } from "react";
import { PlaidLinkButton } from "@/components/plaid/plaid-link-button";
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
import { Checkbox } from "@/components/ui/checkbox";
import { usePlaid } from "@/hooks/use-plaid";
import { useToast } from "@/hooks/use-toast";
import type { PlaidItem } from "@/types";

function statusLabel(item: PlaidItem) {
  switch (item.status) {
    case "healthy": return "Connected";
    case "syncing": return "Updating";
    case "needs-attention": return "Needs to be reconnected";
    case "permission-expiring": return "Permission is expiring";
    case "delayed": return "Updates are delayed";
    case "disconnected": return "Disconnected";
    default: return "Connecting";
  }
}

function relativeTime(value?: string) {
  if (!value) return "never";
  const elapsed = Date.now() - Date.parse(value);
  if (!Number.isFinite(elapsed) || elapsed < 0) return "recently";
  if (elapsed < 60_000) return "just now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} min ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)} hr ago`;
  return `${Math.floor(elapsed / 86_400_000)} day${elapsed < 172_800_000 ? "" : "s"} ago`;
}

export function PlaidConnections({ showConnect = false }: { showConnect?: boolean }) {
  const plaid = usePlaid();
  const { toast } = useToast();
  const [busyItem, setBusyItem] = useState<string | null>(null);
  const [deleteImported, setDeleteImported] = useState(false);
  const [disconnecting, setDisconnecting] = useState<PlaidItem | null>(null);
  const connectedItems = plaid.items.filter((item) => item.status !== "disconnected");

  const sync = async (item: PlaidItem) => {
    setBusyItem(item.id);
    try {
      const result = await plaid.sync(item.plaidItemId);
      toast({ title: "Bank activity updated", description: `${Number(result.added ?? 0)} new and ${Number(result.modified ?? 0)} updated transactions were processed.` });
    } catch (error) {
      toast({ variant: "destructive", title: "The update could not finish", description: error instanceof Error ? error.message : "Try reconnecting the bank." });
    } finally {
      setBusyItem(null);
    }
  };

  const disconnect = async (item: PlaidItem, deleteImported: boolean) => {
    setBusyItem(item.id);
    try {
      await plaid.disconnect(item.plaidItemId, deleteImported);
      toast({ title: "Bank disconnected", description: deleteImported ? "The transactions it imported were removed. Your accounts remain." : "Your transaction history was kept." });
    } catch (error) {
      toast({ variant: "destructive", title: "The bank could not be disconnected", description: error instanceof Error ? error.message : "Try again." });
    } finally {
      setBusyItem(null);
    }
  };

  const refreshBalances = async (item: PlaidItem) => {
    setBusyItem(item.id);
    try {
      const result = await plaid.refreshBalances(
        item.plaidItemId,
        plaid.config?.realTimeBalanceEnabled === true,
      );
      toast({
        title: result.cached ? "Balances are already current" : "Balances refreshed",
        description: plaid.config?.realTimeBalanceEnabled
          ? "Checked with the bank just now."
          : "These are the latest balances the bank has shared.",
      });
    } catch (error) {
      toast({ variant: "destructive", title: "Balances could not be refreshed", description: error instanceof Error ? error.message : "Try again." });
    } finally {
      setBusyItem(null);
    }
  };

  return (
    <section aria-labelledby="bank-connections">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="bank-connections" className="font-semibold">Bank connections</h2>
          <p className="mt-1 text-sm text-muted-foreground">Ledgerly never sees or stores your bank password.</p>
        </div>
        {showConnect ? <PlaidLinkButton size="sm" variant="outline" /> : null}
      </div>
      {plaid.config?.configured === false ? (
        <p className="border-l-2 border-warning pl-3">Bank connections are not set up for this copy of Ledgerly yet. The README lists the Plaid settings it needs.</p>
      ) : !plaid.loading && connectedItems.length === 0 ? (
        <p className="border-y border-rule py-5 text-muted-foreground">No bank is connected. When you connect one, you choose which of its accounts to import.</p>
      ) : null}
      {connectedItems.length > 0 ? (
        <ul className="border-t border-rule">
          {connectedItems.map((item) => {
            const needsAttention = item.status === "needs-attention" || item.status === "permission-expiring";
            const name = item.institutionName || "Connected bank";
            const count = item.mappedAccountCount ?? 0;
            return (
              <li key={item.id} className="flex flex-col gap-2 border-b py-3 md:flex-row md:items-center md:justify-between md:gap-6">
                <div className="min-w-0">
                  <p className="truncate font-medium">{name}</p>
                  <p className="text-sm text-muted-foreground">
                    <span className={needsAttention ? "text-destructive" : undefined}>{statusLabel(item)}</span>, {count} account{count === 1 ? "" : "s"}, last updated {relativeTime(item.lastSuccessfulSync)}
                  </p>
                  {item.errorMessage ? <p className="text-sm text-destructive">{item.errorMessage}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {needsAttention ? <PlaidLinkButton reconnectItemId={item.plaidItemId} size="sm" /> : null}
                  <Button variant="outline" size="sm" onClick={() => void sync(item)} disabled={busyItem === item.id}>{busyItem === item.id ? "Working…" : "Update now"}</Button>
                  <Button variant="outline" size="sm" onClick={() => void refreshBalances(item)} disabled={busyItem === item.id}>Refresh balances</Button>
                  <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" disabled={busyItem === item.id} onClick={() => setDisconnecting(item)}>Disconnect…</Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      <AlertDialog open={Boolean(disconnecting)} onOpenChange={(open) => { if (!open) { setDisconnecting(null); setDeleteImported(false); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {disconnecting?.institutionName || "this bank"}?</AlertDialogTitle>
            <AlertDialogDescription>New activity will stop arriving. Your Ledgerly accounts and anything you entered by hand stay either way.</AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-start gap-3 text-sm">
            <Checkbox className="mt-0.5" checked={deleteImported} onCheckedChange={(checked) => setDeleteImported(checked === true)} />
            <span>Also delete the transactions this connection imported. This cannot be undone.</span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep connected</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { if (disconnecting) void disconnect(disconnecting, deleteImported); }}>
              {deleteImported ? "Disconnect and delete" : "Disconnect"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
