"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import { format } from "date-fns";

import { NewTransferSheet } from "@/components/new-transfer-sheet";
import { PageHeader } from "@/components/page-header";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountReconciliations } from "@/hooks/use-account-reconciliations";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions, useTransactionData } from "@/hooks/use-transactions";
import { calculateAccountBalance } from "@/lib/accounts";
import { envelopeTransferValues } from "@/lib/envelopes";
import { formatMoney } from "@/lib/format-money";
import { ledgerDateToDate, toLedgerDate, transactionLedgerDate } from "@/lib/ledger-date";
import type { EnvelopeEvent, TransferPurpose } from "@/types";

const EVENT_LABELS: Record<EnvelopeEvent["type"], string> = {
  "starting-allocation": "Starting amount",
  fund: "Funded",
  release: "Released to the main account",
  return: "Returned to its account",
  expense: "Spent",
  refund: "Refund",
  unassign: "Unassigned",
  "reassign-in": "Moved in from another envelope",
  "reassign-out": "Moved to another envelope",
  adjustment: "Corrected",
};
const PAGE_SIZE = 30;

/** Releasing and returning only change where the money sits, so they carry no sign. */
function eventAmount(event: EnvelopeEvent) {
  const amount = formatMoney(Math.abs(event.amount));
  if (event.type === "release" || event.type === "return") return amount;
  const out = ["expense", "unassign", "reassign-out"].includes(event.type) || event.amount < 0;
  return `${out ? "−" : "+"}${amount}`;
}

const day = (value: string) => format(ledgerDateToDate(value), "MMM d, yyyy");

function History({ title, empty, rows }: { title: string; empty: string; rows: Array<{ id: string; date: string; label: string; note?: string; amount: ReactNode }> }) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  const id = title.toLowerCase().replace(/\s+/g, "-");
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h2 id={id} className="mb-2 font-semibold">{title}</h2>
      {rows.length === 0 ? <p className="border-y border-rule py-6 text-muted-foreground">{empty}</p> : (
        <ul className="border-t border-rule text-[length:var(--table-text)]">
          {rows.slice(0, visible).map((row) => (
            <li key={row.id} className="flex items-baseline justify-between gap-4 border-b py-[var(--row-y)]">
              <div className="min-w-0">
                <p className="truncate">{row.label}</p>
                <p className="truncate text-sm text-muted-foreground">{day(row.date)}{row.note ? `, ${row.note}` : ""}</p>
              </div>
              <p className="shrink-0 tabular-nums">{row.amount}</p>
            </li>
          ))}
        </ul>
      )}
      {visible < rows.length ? <Button variant="outline" size="sm" className="mt-3" onClick={() => setVisible((count) => count + PAGE_SIZE)}>Show more</Button> : null}
    </section>
  );
}

export default function EnvelopeDetailPage() {
  const { envelopeId } = useParams<{ envelopeId: string }>();
  const router = useRouter();
  const { activeYear } = useAuth();
  const { getEnvelope, events, getSummaries, archiveEnvelope, loading } = useEnvelopes();
  const { accounts, primaryAccountId } = useAccounts();
  const { addTransfer } = useTransactionData();
  const { transactions } = useAllTransactions({ respectAccountFilter: false });
  const { toast } = useToast();
  const envelope = getEnvelope(envelopeId);
  const { reconciliations } = useAccountReconciliations(envelope?.backingAccountId);
  const [purpose, setPurpose] = useState<TransferPurpose>();
  const [archiving, setArchiving] = useState(false);
  const isReadOnly = activeYear < new Date().getFullYear();
  const summary = getSummaries().find((item) => item.envelope.id === envelopeId);
  const account = accounts.find((item) => item.id === envelope?.backingAccountId);

  const history = useMemo(() => events
    .filter((event) => event.envelopeId === envelopeId)
    .map((event) => ({ id: event.id, date: toLedgerDate(event.date), label: EVENT_LABELS[event.type], note: event.note, amount: eventAmount(event) }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)), [envelopeId, events]);
  const spending = useMemo(() => transactions
    .filter((transaction) => transaction.envelopeId === envelopeId && transaction.type === "expense")
    .map((transaction) => ({ id: transaction.id, date: transactionLedgerDate(transaction), label: transaction.description, note: transaction.category, amount: formatMoney(Math.abs(transaction.amount)) }))
    .sort((a, b) => b.date.localeCompare(a.date)), [envelopeId, transactions]);
  const initialValues = useMemo(() => purpose ? envelopeTransferValues({ purpose, envelope, primaryAccountId }) : undefined, [envelope, primaryAccountId, purpose]);

  if (loading) return <div className="space-y-6"><Skeleton className="h-10 w-72" /><Skeleton className="h-96" /></div>;
  if (!envelope || !summary) {
    return (
      <div className="space-y-5">
        <PageHeader title="Envelope not found" />
        <p>It may have been archived or removed. <Link href="/budgets" className="text-link">See all envelopes</Link></p>
      </div>
    );
  }

  const latest = reconciliations[0];
  const progress = Math.max(0, Math.min(100, summary.progress));
  const figures: Array<[string, number]> = [
    ["Available", summary.available],
    ...(summary.pendingCommitted ? [["Pending purchases", summary.pendingCommitted], ["After pending", summary.spendableAvailable]] as Array<[string, number]> : []),
    [`In ${account?.name ?? "its account"}`, account ? calculateAccountBalance(account, transactions) : 0],
    ["Held in the main account", summary.reservedInOperating],
  ];

  const archive = async () => {
    try {
      await archiveEnvelope(envelope.id);
      toast({ title: "Envelope archived", description: envelope.name });
      router.push("/budgets");
    } catch (error) {
      toast({ variant: "destructive", title: "The envelope was not archived", description: error instanceof Error ? error.message : "Try again." });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Link href="/budgets" className="text-link mb-1 inline-flex min-h-8 items-center text-sm">All envelopes</Link>
        <PageHeader
          title={envelope.name}
          meta={account ? <span>Held in <Link href={`/accounts/${account.id}`} className="text-link">{account.name}</Link></span> : <span>No account</span>}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setArchiving(true)}>Archive</Button>
              <Button variant="outline" size="sm" disabled={isReadOnly} onClick={() => setPurpose("unassign")}>Unassign</Button>
              <Button variant="outline" size="sm" disabled={isReadOnly} onClick={() => setPurpose("return-unused")}>Return unused</Button>
              <Button variant="outline" size="sm" disabled={isReadOnly} onClick={() => setPurpose("release-to-spend")}>Release</Button>
              <Button size="sm" disabled={isReadOnly} onClick={() => setPurpose("fund-envelope")}>Fund</Button>
            </div>
          }
        />
      </div>

      {latest?.status === "needs-review" ? (
        <p className="border-l-2 border-destructive pl-3">The last {account?.name} statement did not match Ledgerly. <Link href={`/accounts/${account?.id}`} className="text-link">Resolve it</Link> before relying on this balance.</p>
      ) : account && !latest ? (
        <p className="border-l-2 border-warning pl-3">{account.name} has never been checked against a statement. <Link href={`/accounts/${account.id}`} className="text-link">Reconcile it</Link></p>
      ) : null}

      <dl className="grid grid-cols-2 gap-x-10 gap-y-3 sm:flex sm:flex-wrap">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className={`text-lg font-semibold tabular-nums ${value < 0 ? "text-destructive" : ""}`}>{formatMoney(value)}</dd>
          </div>
        ))}
      </dl>
      {latest?.status === "reconciled" ? <p className="text-sm text-muted-foreground">{account?.name} matched its statement of {day(latest.statementDate)}.</p> : null}

      {envelope.targetAmount ? (
        <div className="max-w-xl">
          <div className="flex justify-between gap-4">
            <p>{Math.floor(progress)}% of the {formatMoney(envelope.targetAmount)} target{envelope.targetDate ? `, by ${format(new Date(envelope.targetDate), "MMMM d, yyyy")}` : ""}</p>
            <p className="text-muted-foreground">{summary.targetGap > 0 ? `${formatMoney(summary.targetGap)} to go` : "Met"}</p>
          </div>
          <div className="mt-1.5 h-1.5 bg-rule/40" role="progressbar" aria-label="Progress to the target" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(progress)}>
            <div className="h-full bg-primary" style={{ width: `${progress}%` }} />
          </div>
        </div>
      ) : null}

      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
        <History title="History" empty="Nothing has moved yet." rows={history} />
        <History title="Purchases" empty="No purchases use this envelope yet." rows={spending} />
      </div>

      <AlertDialog open={archiving} onOpenChange={setArchiving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {envelope.name}?</AlertDialogTitle>
            <AlertDialogDescription>Its history is kept, and its account and transactions do not change. You can restore it from the Envelopes page.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void archive()}>Archive envelope</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {purpose && initialValues ? (
        <NewTransferSheet
          isOpen
          onOpenChange={(open) => { if (!open) setPurpose(undefined); }}
          initialValues={initialValues}
          onTransferCreated={async (transfer) => {
            await addTransfer(transfer);
            toast({ title: "Transfer recorded", description: transfer.description });
          }}
        />
      ) : null}
    </div>
  );
}
