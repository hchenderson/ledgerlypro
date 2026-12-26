"use client";

import { useState } from "react";
import { format } from "date-fns";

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
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useAccounts } from "@/hooks/use-accounts";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useToast } from "@/hooks/use-toast";
import { useTransactionData } from "@/hooks/use-transactions";
import { formatMoney } from "@/lib/format-money";
import { transactionDateToDate } from "@/lib/ledger-date";
import type { TransferCandidate } from "@/lib/transfer-matching";
import type { Envelope, TransferPurpose } from "@/types";

interface TransferClassificationOption {
  value: TransferPurpose;
  label: string;
  envelopeId?: string;
  relatedEnvelopeId?: string;
}

function transferClassificationOptions(
  candidate: TransferCandidate,
  primaryAccountId: string | null,
  envelopes: Envelope[],
): TransferClassificationOption[] {
  const options: TransferClassificationOption[] = [{ value: "ordinary", label: "Only moved money between accounts" }];
  const source = envelopes.find((envelope) => envelope.backingAccountId === candidate.outgoing.accountId);
  const destination = envelopes.find((envelope) => envelope.backingAccountId === candidate.incoming.accountId);

  if (candidate.outgoing.accountId === primaryAccountId && destination) {
    options.push(
      { value: "fund-envelope", label: `Fund ${destination.name}`, envelopeId: destination.id },
      { value: "return-unused", label: `Return unused ${destination.name} money`, envelopeId: destination.id },
    );
  } else if (source && candidate.incoming.accountId === primaryAccountId) {
    options.push(
      { value: "release-to-spend", label: `Release ${source.name} money to spend`, envelopeId: source.id },
      { value: "unassign", label: `Unassign money from ${source.name}`, envelopeId: source.id },
    );
  } else if (source && destination) {
    options.push({
      value: "reallocate",
      label: `Move ${source.name} to ${destination.name}`,
      envelopeId: source.id,
      relatedEnvelopeId: destination.id,
    });
  }
  return options;
}

/** Equal withdrawals and deposits that may be one movement of money. Nothing links until it is confirmed. */
export function PotentialTransfers({ candidates }: { candidates: TransferCandidate[] }) {
  const { getAccountName, primaryAccountId } = useAccounts();
  const { activeEnvelopes } = useEnvelopes();
  const { linkTransactionsAsTransfer } = useTransactionData();
  const { toast } = useToast();
  const [reviewing, setReviewing] = useState<TransferCandidate | null>(null);
  const [purpose, setPurpose] = useState<TransferPurpose>("ordinary");
  const [linkingId, setLinkingId] = useState<string | null>(null);

  if (candidates.length === 0) return null;
  const options = reviewing ? transferClassificationOptions(reviewing, primaryAccountId, activeEnvelopes) : [];

  const link = async (candidate: TransferCandidate, choice: TransferClassificationOption) => {
    setLinkingId(candidate.id);
    try {
      await linkTransactionsAsTransfer({
        outgoingTransactionId: candidate.outgoing.id,
        incomingTransactionId: candidate.incoming.id,
        description: `Transfer from ${getAccountName(candidate.outgoing.accountId)} to ${getAccountName(candidate.incoming.accountId)}`,
        purpose: choice.value,
        envelopeId: choice.envelopeId,
        relatedEnvelopeId: choice.relatedEnvelopeId,
      });
      toast({ title: "Linked as a transfer", description: "These entries no longer count as income or spending." });
    } catch (error) {
      toast({ variant: "destructive", title: "These entries could not be linked", description: error instanceof Error ? error.message : "Refresh and try again." });
    } finally {
      setLinkingId(null);
    }
  };

  return (
    <section aria-labelledby="potential-transfers">
      <h2 id="potential-transfers" className="font-semibold">Possible transfers ({candidates.length})</h2>
      <p className="mb-2 mt-1 text-sm text-muted-foreground">Equal amounts left one account and reached another within three days. Until linked, each side counts as income or spending.</p>
      <ul className="border-t border-rule">
        {candidates.map((candidate) => (
          <li key={candidate.id} className="flex items-center justify-between gap-4 border-b py-2.5">
            <div className="min-w-0">
              <p>
                <span className="font-semibold tabular-nums">{formatMoney(candidate.amount)}</span>{" "}
                from {getAccountName(candidate.outgoing.accountId)} to {getAccountName(candidate.incoming.accountId)}
              </p>
              <p className="truncate text-sm text-muted-foreground">
                {format(transactionDateToDate(candidate.outgoing), "MMM d, yyyy")}, {candidate.outgoing.description} and {candidate.incoming.description}
                {candidate.confidence === "high" ? "" : ". Less certain match"}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="shrink-0"
              disabled={linkingId !== null}
              onClick={() => { setPurpose("ordinary"); setReviewing(candidate); }}
            >
              {linkingId === candidate.id ? "Linking…" : "Review"}
            </Button>
          </li>
        ))}
      </ul>

      <AlertDialog open={Boolean(reviewing)} onOpenChange={(open) => { if (!open) setReviewing(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Link these as one transfer?</AlertDialogTitle>
            <AlertDialogDescription>
              {reviewing ? `The ${formatMoney(reviewing.amount)} withdrawal from ${getAccountName(reviewing.outgoing.accountId)} and the deposit to ${getAccountName(reviewing.incoming.accountId)} will stop counting as income, spending or budget activity. Account balances stay the same.` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {options.length > 1 ? (
            <div className="space-y-1.5">
              <Label htmlFor="transfer-purpose">What did this transfer do?</Label>
              <NativeSelect id="transfer-purpose" value={purpose} onChange={(event) => setPurpose(event.target.value as TransferPurpose)}>
                {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </NativeSelect>
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (reviewing) void link(reviewing, options.find((option) => option.value === purpose) ?? options[0]); }}>
              Link as transfer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
