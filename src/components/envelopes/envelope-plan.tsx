"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { endOfMonth, format, startOfMonth } from "date-fns";

import { AdjustmentDialog, ENVELOPE_TYPE_LABELS, EnvelopeDialog } from "@/components/envelopes/envelope-dialogs";
import { NewTransferSheet } from "@/components/new-transfer-sheet";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions, useTransactionData } from "@/hooks/use-transactions";
import { calculateAccountBalance } from "@/lib/accounts";
import { calculateUnassignedCash, envelopeTransferValues, suggestedEnvelopeFunding, type EnvelopeSummary } from "@/lib/envelopes";
import { formatMoney } from "@/lib/format-money";
import { transactionDateToDate } from "@/lib/ledger-date";
import { cn } from "@/lib/utils";
import type { Envelope, TransferPurpose } from "@/types";

const cell = "py-[var(--row-y)] pl-4 text-right tabular-nums";
const head = "py-2 pl-4 text-right text-sm font-medium text-muted-foreground";

export function EnvelopePlan() {
  const { activeYear, envelopeSettings } = useAuth();
  const { accounts, primaryAccountId } = useAccounts();
  const { envelopes, activeEnvelopes, restoreEnvelope, loading: envelopesLoading, getSummaries } = useEnvelopes();
  const { addTransfer } = useTransactionData();
  const { transactions, loading: transactionsLoading } = useAllTransactions({ respectAccountFilter: false });
  const { toast } = useToast();
  const [editor, setEditor] = useState<{ open: boolean; envelope?: Envelope }>({ open: false });
  const [correcting, setCorrecting] = useState<Envelope>();
  const [move, setMove] = useState<{ purpose: TransferPurpose; envelope: Envelope; related?: Envelope; amount?: number }>();

  const month = new Date().getMonth();
  const isReadOnly = activeYear < new Date().getFullYear();
  const period = useMemo(() => {
    const from = startOfMonth(new Date(activeYear, month, 1));
    return { from, to: endOfMonth(from) };
  }, [activeYear, month]);
  const periodTransactions = useMemo(
    () => transactions.filter((transaction) => transactionDateToDate(transaction) <= period.to),
    [period, transactions],
  );
  const summaries = useMemo(() => getSummaries(period), [getSummaries, period]);
  const balances = useMemo(
    () => new Map(accounts.map((account) => [account.id, calculateAccountBalance(account, periodTransactions)])),
    [accounts, periodTransactions],
  );
  const initialValues = useMemo(() => move ? envelopeTransferValues({ ...move, primaryAccountId }) : undefined, [move, primaryAccountId]);

  if (envelopesLoading || transactionsLoading) return <Skeleton className="h-96" />;

  const sum = (key: "available" | "pendingCommitted" | "spendableAvailable" | "funded" | "spent" | "reservedInOperating") =>
    summaries.reduce((total, summary) => total + summary[key], 0);
  const unassigned = calculateUnassignedCash({
    accounts,
    transactions: periodTransactions,
    summaries,
    minimumOperatingBalance: envelopeSettings.minimumOperatingBalance,
  });
  const paycheck = periodTransactions.find((transaction) =>
    transaction.type === "income" && transaction.accountId === primaryAccountId && transactionDateToDate(transaction) >= period.from)?.amount;
  const suggestion = (summary: EnvelopeSummary) => envelopeSettings.fundingSuggestions ? suggestedEnvelopeFunding(summary, paycheck) : 0;
  const overspent = summaries.find((summary) => summary.available < 0);
  const withMoney = summaries.find((summary) => summary.available > 0);
  const archived = envelopes.filter((envelope) => envelope.isArchived);
  const monthName = format(period.from, "MMMM");
  const pending = sum("pendingCommitted");

  const restore = async (envelope: Envelope) => {
    try {
      await restoreEnvelope(envelope.id);
      toast({ title: "Envelope restored", description: envelope.name });
    } catch (error) {
      toast({ variant: "destructive", title: "The envelope was not restored", description: error instanceof Error ? error.message : "Try again." });
    }
  };

  const note = (summary: EnvelopeSummary) => {
    if (summary.available < 0) return <span className="text-destructive">Overspent by {formatMoney(-summary.available)}</span>;
    const suggested = suggestion(summary);
    if (summary.targetGap > 0) return <>{formatMoney(summary.targetGap)} to reach {formatMoney(summary.envelope.targetAmount ?? 0)}{suggested > 0 ? `. Suggested now: ${formatMoney(suggested)}` : ""}</>;
    return summary.envelope.targetAmount ? "Target met" : ENVELOPE_TYPE_LABELS[summary.envelope.type];
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Envelopes"
        meta={<span>{monthName} {activeYear}</span>}
        actions={<Button size="sm" onClick={() => setEditor({ open: true })}>Add envelope</Button>}
      />
      {isReadOnly ? <p className="border-l-2 border-warning pl-3">You are viewing {activeYear}. Switch to the current year to move money.</p> : null}

      {activeEnvelopes.length === 0 ? (
        <p className="border-y border-rule py-8 text-muted-foreground">No envelopes yet. Each one uses an account of its own, so <Link href="/accounts" className="text-link text-foreground">check your accounts</Link> first, then add an envelope.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-10 gap-y-3 sm:flex sm:flex-wrap">
            {([
              ["Ready to assign", unassigned],
              ["In envelopes", sum("available")],
              ...(pending ? [["After pending purchases", sum("spendableAvailable")]] as Array<[string, number]> : []),
              ["Held in the main account", sum("reservedInOperating")],
            ] as Array<[string, number]>).map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className={cn("text-lg font-semibold tabular-nums", value < 0 && "text-destructive")}>{formatMoney(value)}</dd>
              </div>
            ))}
          </dl>
          {unassigned < 0 ? <p className="border-l-2 border-destructive pl-3">Your envelopes promise more than your cash accounts hold. Check the starting amounts, or reconcile the accounts behind them.</p> : null}
          {overspent && withMoney ? (
            <p className="flex flex-wrap items-center gap-x-4 gap-y-2 border-l-2 border-destructive pl-3">
              {overspent.envelope.name} is overspent.
              <Button size="sm" variant="outline" disabled={isReadOnly} onClick={() => setMove({ purpose: "reallocate", envelope: withMoney.envelope, related: overspent.envelope })}>Cover it from {withMoney.envelope.name}</Button>
            </p>
          ) : null}

          <table className="w-full text-[length:var(--table-text)]">
            <caption className="sr-only">Envelopes in {monthName}</caption>
            <thead>
              <tr className="border-b border-rule">
                <th scope="col" className="py-2 text-left text-sm font-medium text-muted-foreground">Envelope</th>
                <th scope="col" className={cn(head, "hidden lg:table-cell")}>In its account</th>
                <th scope="col" className={cn(head, "hidden md:table-cell")}>Added</th>
                <th scope="col" className={cn(head, "hidden md:table-cell")}>Spent</th>
                <th scope="col" className={head}>Available</th>
                <th scope="col" className="hidden md:table-cell"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {summaries.map((summary) => {
                const { envelope } = summary;
                const account = accounts.find((item) => item.id === envelope.backingAccountId);
                const actions = (
                  <div className="flex gap-2 md:justify-end">
                    <Button size="sm" variant="outline" disabled={isReadOnly} aria-label={`Fund ${envelope.name}`} onClick={() => setMove({ purpose: "fund-envelope", envelope, amount: suggestion(summary) })}>Fund</Button>
                    <Button size="sm" variant="outline" disabled={isReadOnly} aria-label={`Release money from ${envelope.name}`} onClick={() => setMove({ purpose: "release-to-spend", envelope })}>Release</Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button size="sm" variant="outline" aria-label={`More for ${envelope.name}`}>More</Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditor({ open: true, envelope })}>Edit</DropdownMenuItem>
                        <DropdownMenuItem disabled={isReadOnly} onSelect={() => setMove({ purpose: "return-unused", envelope })}>Return unused money</DropdownMenuItem>
                        <DropdownMenuItem disabled={isReadOnly} onSelect={() => setCorrecting(envelope)}>Correct the balance…</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                );
                return (
                  <tr key={envelope.id} className="border-b align-top md:align-middle">
                    <th scope="row" className="py-[var(--row-y)] text-left font-normal">
                      <span className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0" style={{ backgroundColor: envelope.color }} aria-hidden="true" />
                        <Link href={`/budgets/envelopes/${envelope.id}`} className="text-link font-medium">{envelope.name}</Link>
                      </span>
                      <span className="block text-sm text-muted-foreground">{note(summary)}</span>
                      <span className="mt-2 block md:hidden">{actions}</span>
                    </th>
                    <td className={cn(cell, "hidden lg:table-cell")}>
                      {account ? formatMoney(balances.get(account.id) ?? 0) : "No account"}
                      {account ? <span className="block text-sm text-muted-foreground">{account.name}</span> : null}
                    </td>
                    <td className={cn(cell, "hidden md:table-cell")}>{formatMoney(summary.funded)}</td>
                    <td className={cn(cell, "hidden md:table-cell")}>{formatMoney(summary.spent)}</td>
                    <td className={cn(cell, "font-semibold", summary.available < 0 && "text-destructive")}>
                      {formatMoney(summary.available)}
                      {summary.pendingCommitted > 0 ? <span className="block text-sm font-normal text-muted-foreground">{formatMoney(summary.pendingCommitted)} pending</span> : null}
                    </td>
                    <td className="hidden py-[var(--row-y)] pl-6 md:table-cell">{actions}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-foreground font-semibold">
                <th scope="row" className="py-[var(--row-y)] text-left">Total</th>
                <td className="hidden lg:table-cell" />
                <td className={cn(cell, "hidden md:table-cell")}>{formatMoney(sum("funded"))}</td>
                <td className={cn(cell, "hidden md:table-cell")}>{formatMoney(sum("spent"))}</td>
                <td className={cell}>{formatMoney(sum("available"))}</td>
                <td className="hidden md:table-cell" />
              </tr>
            </tfoot>
          </table>
          <p className="text-sm text-muted-foreground">Moving money between accounts is never income or spending. An envelope goes down when a purchase is assigned to it.</p>
        </>
      )}

      {archived.length > 0 ? (
        <details>
          <summary className="min-h-8 cursor-pointer font-semibold">Archived ({archived.length})</summary>
          <ul className="mt-2 border-t border-rule">
            {archived.map((envelope) => (
              <li key={envelope.id} className="flex items-center justify-between gap-4 border-b py-2">
                {envelope.name}
                <Button size="sm" variant="outline" aria-label={`Restore ${envelope.name}`} onClick={() => void restore(envelope)}>Restore</Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <EnvelopeDialog envelope={editor.envelope} balances={balances} open={editor.open} onOpenChange={(open) => setEditor((current) => ({ ...current, open }))} />
      <AdjustmentDialog envelope={correcting} onClose={() => setCorrecting(undefined)} />
      {move && initialValues ? (
        <NewTransferSheet
          isOpen
          onOpenChange={(open) => { if (!open) setMove(undefined); }}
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
