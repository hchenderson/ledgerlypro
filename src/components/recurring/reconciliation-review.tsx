"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { formatMoney } from "@/lib/format-money";
import type { RecurringMatchCandidate } from "@/lib/recurring-reconciliation";
import type { RecurringOccurrence } from "@/types";

type SafeTransaction = {
  id: string;
  date: string;
  amount: number;
  type: "income" | "expense" | "transfer";
  description: string;
  merchantName?: string;
  accountId?: string;
  postingStatus?: string;
  recurringOccurrenceId?: string;
};

type ReviewResponse = {
  occurrences: RecurringOccurrence[];
  candidates: RecurringMatchCandidate[];
  transactions: SafeTransaction[];
  migration: {
    persistedOccurrences: number;
    compatibleLegacyOccurrences: number;
    prefixOnlyRecordsRequiringReview: Array<{
      id: string;
      date: string;
      description: string;
      amount: number;
    }>;
  };
};

/** Due and posted dates are calendar days, so they are read without a time zone. */
const ledgerDay = (value: string) => new Date(`${value.slice(0, 10)}T12:00:00`);

export function RecurringReconciliationReview() {
  const { user } = useAuth();
  const [data, setData] = useState<ReviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [workingKey, setWorkingKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const response = await authenticatedFetch(user, "/api/recurring/reconcile");
      const body = (await response.json()) as ReviewResponse & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "The matches could not be loaded.");
      setData(body);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "The matches could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const transact = async (
    action: "confirm" | "unlink" | "dismiss" | "undo-dismiss" | "skip",
    occurrence: RecurringOccurrence,
    transactionId?: string,
  ) => {
    if (!user) return;
    const occurrenceId = occurrence.id;
    const key = `${action}:${occurrenceId}:${transactionId ?? ""}`;
    setWorkingKey(key);
    setError(null);
    try {
      const response = await authenticatedFetch(user, "/api/recurring/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          occurrenceId,
          transactionId,
          legacyTransactionId: occurrence.legacyTransactionId,
          operationId: crypto.randomUUID(),
        }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "That change could not be saved.");
      await load();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "That change could not be saved.");
    } finally {
      setWorkingKey(null);
    }
  };

  const transactionById = useMemo(
    () => new Map((data?.transactions ?? []).map((transaction) => [transaction.id, transaction])),
    [data?.transactions],
  );
  const occurrenceById = useMemo(
    () => new Map((data?.occurrences ?? []).map((occurrence) => [occurrence.id, occurrence])),
    [data?.occurrences],
  );
  const reviewCandidates = data?.candidates ?? [];
  const linked = (data?.occurrences ?? []).flatMap((occurrence) =>
    occurrence.matches
      .filter((match) => match.status === "confirmed")
      .map((match) => ({ occurrence, match })),
  );
  const exceptions = (data?.occurrences ?? []).filter(
    (occurrence) => occurrence.status === "exception",
  );

  const legacy = data?.migration.compatibleLegacyOccurrences ?? 0;
  const unclear = data?.migration.prefixOnlyRecordsRequiringReview.length ?? 0;

  return (
    <section aria-labelledby="recurring-matches" className="space-y-3">
      <div>
        <h2 id="recurring-matches" className="font-semibold">Matches to confirm{reviewCandidates.length ? ` (${reviewCandidates.length})` : ""}</h2>
        <p className="mt-1 text-sm text-muted-foreground">Confirming a match tells the forecast that this payment has already happened.</p>
      </div>
      {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">{error}</p> : null}
      {exceptions.map((occurrence) => (
        <p key={occurrence.id} className="border-l-2 border-warning pl-3">
          {occurrence.description} is back in the forecast with {formatMoney(occurrence.remainingAmount)} still expected. {occurrence.exceptionReason ?? "The transaction it was linked to can no longer be used."}
        </p>
      ))}
      {loading && !data ? <p role="status" className="text-muted-foreground">Checking posted transactions…</p> : null}
      {!loading && !error && reviewCandidates.length === 0 && exceptions.length === 0 ? <p className="border-y border-rule py-5 text-muted-foreground">Nothing to confirm.</p> : null}

      {reviewCandidates.length > 0 ? (
        <ul className="border-t border-rule">
          {reviewCandidates.map((candidate) => {
            const occurrence = occurrenceById.get(candidate.occurrenceId);
            const transaction = transactionById.get(candidate.transactionId);
            if (!occurrence || !transaction) return null;
            const key = `${occurrence.id}:${transaction.id}`;
            return (
              <li key={key} className="flex flex-col gap-2 border-b py-3 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
                <div className="min-w-0">
                  <p>
                    <span className="font-medium">{occurrence.description}</span>, {formatMoney(occurrence.expectedAmount)} due {format(ledgerDay(occurrence.originalDueDate), "MMM d, yyyy")}
                    {occurrence.status === "partially-fulfilled" ? `, ${formatMoney(occurrence.remainingAmount)} still expected` : ""}
                  </p>
                  <p>{transaction.merchantName ?? transaction.description}, {formatMoney(transaction.amount)} posted {format(ledgerDay(transaction.date), "MMM d")}</p>
                  <p className="text-sm text-muted-foreground">
                    {candidate.ambiguous ? <span className="text-destructive">More than one transaction could match. </span> : null}
                    {candidate.reasons.join("; ")}.
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button size="sm" onClick={() => void transact("confirm", occurrence, transaction.id)} disabled={workingKey !== null}>{workingKey === `confirm:${key}` ? "Confirming…" : "Confirm"}</Button>
                  <Button size="sm" variant="outline" onClick={() => void transact("dismiss", occurrence, transaction.id)} disabled={workingKey !== null}>Not a match</Button>
                  <Button size="sm" variant="outline" onClick={() => void transact("skip", occurrence)} disabled={workingKey !== null}>Skip this one</Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {linked.length > 0 ? (
        <details>
          <summary className="min-h-8 cursor-pointer">Confirmed links ({linked.length})</summary>
          <ul className="mt-1 border-t border-rule">
            {linked.map(({ occurrence, match }) => (
              <li key={`${occurrence.id}:${match.transactionId}`} className="flex items-center justify-between gap-4 border-b py-2.5">
                <div className="min-w-0">
                  <p className="truncate">{occurrence.description}, matched to {transactionById.get(match.transactionId)?.description ?? "an older transaction"}</p>
                  <p className="text-sm text-muted-foreground">{formatMoney(match.amount)} posted, {formatMoney(occurrence.expectedAmount)} expected</p>
                </div>
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => void transact("unlink", occurrence, match.transactionId)} disabled={workingKey !== null}>Undo link</Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {legacy + unclear > 0 ? (
        <p className="border-l-2 border-warning pl-3 text-sm">
          {legacy > 0 ? `${legacy} older recurring entr${legacy === 1 ? "y" : "ies"} can be matched here. ` : ""}
          {unclear > 0 ? `${unclear} older entr${unclear === 1 ? "y is" : "ies are"} only labeled “(Recurring)”, so Ledgerly left ${unclear === 1 ? "it" : "them"} unchanged.` : ""}
        </p>
      ) : null}
    </section>
  );
}
