"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useAccounts } from "@/hooks/use-accounts";
import { usePlaid, type PlaidAccountMapping } from "@/hooks/use-plaid";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions } from "@/hooks/use-transactions";
import { todayLedgerDate, transactionLedgerDate } from "@/lib/ledger-date";
import type { AccountRole, PlaidItem } from "@/types";

declare global {
  interface Window {
    Plaid?: {
      create: (options: {
        token: string;
        receivedRedirectUri?: string;
        onSuccess: (
          publicToken: string,
          metadata: { institution?: { institution_id?: string; name?: string } },
        ) => void;
        onExit: (error?: { display_message?: string; error_message?: string } | null) => void;
      }) => { open: () => void; destroy: () => void };
    };
  }
}

let scriptPromise: Promise<void> | null = null;
let oauthResumeInProgress = false;
const OAUTH_SESSION_KEY = "ledgerly:plaid-oauth";
const OAUTH_SESSION_MAX_AGE_MS = 30 * 60 * 1000;

interface PlaidOAuthSession {
  token: string;
  uid: string;
  reconnectItemId?: string;
  createdAt: number;
}

function clearOAuthStateFromUrl() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("oauth_state_id")) return;
  url.searchParams.delete("oauth_state_id");
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
}

function loadPlaidScript() {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.Plaid) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-ledgerly-plaid]");
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Plaid Link could not load.")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    script.async = true;
    script.dataset.ledgerlyPlaid = "true";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Plaid Link could not load."));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

function defaultRole(type: string, subtype?: string | null): AccountRole {
  if (type === "credit") return "debt";
  if (subtype === "savings" || subtype === "money market") return "envelope";
  return "standard";
}

export function PlaidLinkButton({
  reconnectItemId,
  resumeOAuth = false,
  size = "default",
  variant = "default",
}: {
  reconnectItemId?: string;
  resumeOAuth?: boolean;
  size?: "default" | "sm";
  variant?: "default" | "outline";
}) {
  const plaid = usePlaid();
  const { activeAccounts } = useAccounts();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [mappingItem, setMappingItem] = useState<PlaidItem | null>(null);
  const [mappingSelections, setMappingSelections] = useState<Record<string, string>>({});
  const [startDates, setStartDates] = useState<Record<string, string>>({});
  const { transactions, loading: ledgerLoading } = useAllTransactions({ enabled: Boolean(mappingItem), respectAccountFilter: false });
  const resumeAttempted = useRef(false);

  useEffect(() => {
    if (!mappingItem) return;
    setStartDates({});
    setMappingSelections(
      Object.fromEntries(
        (mappingItem.availableAccounts ?? []).map((account) => [
          account.plaidAccountId,
          `create:${defaultRole(account.type, account.subtype)}`,
        ]),
      ),
    );
  }, [mappingItem]);

  const canConnect = plaid.config?.configured !== false;
  const mappingCount = useMemo(
    () => Object.values(mappingSelections).filter((value) => value !== "ignore").length,
    [mappingSelections],
  );

  /** The day of the newest entry in an account already kept here, so its history is not imported again. */
  const defaultStartDate = (accountId: string) => {
    const today = todayLedgerDate();
    const isMain = activeAccounts.find((account) => account.id === accountId)?.isDefault;
    const newest = transactions
      .filter((transaction) => transaction.accountId === accountId || (isMain && !transaction.accountId))
      .map((transaction) => transactionLedgerDate(transaction))
      .filter((date) => date <= today)
      .sort()
      .at(-1);
    return newest ?? today;
  };
  const chosenStartDate = (plaidAccountId: string) => {
    const selected = mappingSelections[plaidAccountId] ?? "ignore";
    return startDates[plaidAccountId]
      ?? (selected.startsWith("existing:") && !ledgerLoading ? defaultStartDate(selected.slice("existing:".length)) : "");
  };
  const missingStartDate = Object.entries(mappingSelections).some(
    ([plaidAccountId, selected]) => selected.startsWith("existing:") && !chosenStartDate(plaidAccountId),
  );

  const openLink = useCallback(async (resumeSession?: PlaidOAuthSession) => {
    setBusy(true);
    try {
      await loadPlaidScript();
      const activeReconnectItemId = resumeSession?.reconnectItemId ?? reconnectItemId;
      const token = resumeSession?.token ?? await plaid.createLinkToken(activeReconnectItemId);
      if (!resumeSession) {
        if (!plaid.userUid) throw new Error("Sign in before connecting an institution.");
        sessionStorage.setItem(OAUTH_SESSION_KEY, JSON.stringify({
          token,
          uid: plaid.userUid,
          reconnectItemId: activeReconnectItemId,
          createdAt: Date.now(),
        } satisfies PlaidOAuthSession));
      }
      const cleanupOAuthSession = () => {
        sessionStorage.removeItem(OAUTH_SESSION_KEY);
        clearOAuthStateFromUrl();
        oauthResumeInProgress = false;
      };
      const handler = window.Plaid?.create({
        token,
        ...(resumeSession ? { receivedRedirectUri: window.location.href } : {}),
        onSuccess: (publicToken, metadata) => {
          void (async () => {
            try {
              if (activeReconnectItemId) {
                await plaid.sync(activeReconnectItemId);
                toast({ title: "Institution reconnected", description: "Ledgerly is syncing the latest activity." });
              } else {
                const item = await plaid.exchangePublicToken(publicToken, metadata.institution);
                setMappingItem(item);
              }
              cleanupOAuthSession();
            } catch (error) {
              toast({ variant: "destructive", title: "Connection could not finish", description: error instanceof Error ? error.message : "Try again." });
            } finally {
              setBusy(false);
              handler?.destroy();
            }
          })();
        },
        onExit: (error) => {
          setBusy(false);
          handler?.destroy();
          cleanupOAuthSession();
          if (error) {
            toast({ variant: "destructive", title: "Bank connection closed", description: error.display_message || error.error_message || "You can try again whenever you are ready." });
          }
        },
      });
      if (!handler) throw new Error("Plaid Link is unavailable.");
      handler.open();
    } catch (error) {
      setBusy(false);
      oauthResumeInProgress = false;
      toast({ variant: "destructive", title: "Bank connection unavailable", description: error instanceof Error ? error.message : "Try again." });
    }
  }, [plaid, reconnectItemId, toast]);

  useEffect(() => {
    if (!resumeOAuth || resumeAttempted.current || oauthResumeInProgress) return;
    if (!new URL(window.location.href).searchParams.has("oauth_state_id")) return;
    resumeAttempted.current = true;
    try {
      const raw = sessionStorage.getItem(OAUTH_SESSION_KEY);
      const session = raw ? JSON.parse(raw) as PlaidOAuthSession : null;
      if (
        !session ||
        !session.token ||
        session.uid !== plaid.userUid ||
        Date.now() - session.createdAt > OAUTH_SESSION_MAX_AGE_MS
      ) {
        sessionStorage.removeItem(OAUTH_SESSION_KEY);
        clearOAuthStateFromUrl();
        toast({
          variant: "destructive",
          title: "Bank connection expired",
          description: "Select Connect bank to restart the secure connection.",
        });
        return;
      }
      oauthResumeInProgress = true;
      void openLink(session);
    } catch {
      sessionStorage.removeItem(OAUTH_SESSION_KEY);
      clearOAuthStateFromUrl();
      oauthResumeInProgress = false;
    }
  }, [openLink, plaid.userUid, resumeOAuth, toast]);

  const finishMapping = async () => {
    if (!mappingItem) return;
    setBusy(true);
    try {
      const mappings: PlaidAccountMapping[] = (mappingItem.availableAccounts ?? []).map((account) => {
        const selected = mappingSelections[account.plaidAccountId] ?? "ignore";
        if (selected === "ignore") return { plaidAccountId: account.plaidAccountId, action: "ignore" };
        const startDate = chosenStartDate(account.plaidAccountId) || undefined;
        if (selected.startsWith("existing:")) return { plaidAccountId: account.plaidAccountId, action: "existing", startDate, accountId: selected.slice("existing:".length) };
        return { plaidAccountId: account.plaidAccountId, action: "create", startDate, role: selected.slice("create:".length) as AccountRole };
      });
      await plaid.mapAccounts(mappingItem.plaidItemId, mappings);
      const synced = mappingCount > 0 ? await plaid.sync(mappingItem.plaidItemId) : {};
      const held = Number(synced.possibleDuplicates ?? 0);
      toast({
        title: "Bank accounts connected",
        description: held > 0
          ? `${held} bank ${held === 1 ? "entry looks" : "entries look"} like ones you already have. Check them under Needs a category.`
          : `${mappingCount} account${mappingCount === 1 ? " is" : "s are"} now syncing with Ledgerly.`,
      });
      setMappingItem(null);
    } catch (error) {
      toast({ variant: "destructive", title: "Accounts could not be prepared", description: error instanceof Error ? error.message : "Try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button type="button" size={size} variant={variant} onClick={() => void openLink()} disabled={busy || !canConnect}>
        {busy ? "Connecting…" : reconnectItemId ? "Reconnect" : "Connect bank"}
      </Button>

      <Dialog open={Boolean(mappingItem)} onOpenChange={(open) => !open && !busy && setMappingItem(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Choose where each bank account belongs</DialogTitle>
            <DialogDescription>
              If you already track an account in Ledgerly, link to it so its balance is not counted twice. Import from the day your own entries stop.
            </DialogDescription>
          </DialogHeader>
          <ul className="border-t border-rule">
            {(mappingItem?.availableAccounts ?? []).map((account) => (
              <li key={account.plaidAccountId} className="grid gap-2 border-b py-3 sm:grid-cols-[1fr_16rem] sm:items-start">
                <div>
                  <p className="font-medium">{account.officialName || account.name}</p>
                  <p className="text-sm text-muted-foreground">{account.subtype || account.type}{account.mask ? `, ending ${account.mask}` : ""}</p>
                </div>
                <NativeSelect aria-label={`Where ${account.name} belongs`} value={mappingSelections[account.plaidAccountId] ?? "ignore"} onChange={(event) => { const { value } = event.target; setMappingSelections((current) => ({ ...current, [account.plaidAccountId]: value })); setStartDates((current) => { const { [account.plaidAccountId]: _dropped, ...rest } = current; return rest; }); }}>
                  <option value="create:standard">New standard account</option>
                  <option value="create:operating">New main account</option>
                  <option value="create:envelope">New envelope account</option>
                  <option value="create:debt">New debt account</option>
                  {activeAccounts.map((existing) => <option key={existing.id} value={`existing:${existing.id}`}>Link to {existing.name}</option>)}
                  <option value="ignore">Do not import</option>
                </NativeSelect>
                {(mappingSelections[account.plaidAccountId] ?? "ignore") === "ignore" ? null : (
                  <div className="space-y-1 sm:col-start-2">
                    <label className="block text-sm" htmlFor={`start-${account.plaidAccountId}`}>Import from</label>
                    <Input id={`start-${account.plaidAccountId}`} type="date" max={todayLedgerDate()} value={chosenStartDate(account.plaidAccountId)} onChange={(event) => { const { value } = event.target; setStartDates((current) => ({ ...current, [account.plaidAccountId]: value })); }} />
                    <p className="text-sm text-muted-foreground">{mappingSelections[account.plaidAccountId]?.startsWith("existing:") ? "Usually the day of your newest entry. Earlier bank entries stay out." : "Leave empty for all the history the bank sends."}</p>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMappingItem(null)} disabled={busy}>Cancel</Button>
            <Button onClick={finishMapping} disabled={busy || missingStartDate}>
              {busy ? "Importing…" : `Import ${mappingCount} account${mappingCount === 1 ? "" : "s"}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
