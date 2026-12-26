"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";

import { Button } from "@/components/ui/button";
import { useAccounts } from "@/hooks/use-accounts";
import { useBankDuplicates } from "@/hooks/use-bank-duplicates";
import { useToast } from "@/hooks/use-toast";
import { formatMoney } from "@/lib/format-money";
import { transactionDateToDate } from "@/lib/ledger-date";
import type { Transaction } from "@/types";

const day = (transaction: Transaction) => format(transactionDateToDate(transaction), "MMM d, yyyy");

/** The route answers for at most this many at a time. */
const MOST_AT_ONCE = 100;

export function BankDuplicates({ transactions }: { transactions: Transaction[] }) {
  const { duplicates, error, resolve } = useBankDuplicates();
  const { getAccountName } = useAccounts();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const byId = useMemo(() => new Map(transactions.map((transaction) => [transaction.id, transaction])), [transactions]);

  const answer = async (ids: string[], choice: "same" | "separate") => {
    setSaving(true);
    try {
      for (let index = 0; index < ids.length; index += MOST_AT_ONCE) await resolve(ids.slice(index, index + MOST_AT_ONCE), choice);
      toast({ title: choice === "same" ? "Left out. Your own entry stays as it is" : "Added to your books" });
    } catch (failure) {
      toast({ variant: "destructive", title: "Your answer was not saved", description: failure instanceof Error ? failure.message : "Try again." });
    } finally {
      setSaving(false);
    }
  };

  if (error) return <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">Possible duplicates could not load. Refresh the page to try again.</p>;
  if (duplicates.length === 0) return null;
  // Only ones whose match is still in the books can be answered all at once.
  const matched = duplicates.filter((duplicate) => byId.has(duplicate.matchedTransactionId));

  return (
    <section aria-labelledby="duplicates-heading">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="duplicates-heading" className="font-semibold">Possibly already in your books</h2>
        {matched.length > 1 ? <button type="button" className="text-link min-h-11 text-sm md:min-h-8" disabled={saving} onClick={() => void answer(matched.map((duplicate) => duplicate.transactionId), "same")}>All {matched.length} are the same entries</button> : null}
      </div>
      <ul className="border-t border-rule">
        {duplicates.map(({ transactionId, matchedTransactionId, transaction }) => {
          const match = byId.get(matchedTransactionId);
          return (
            <li key={transactionId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 border-b py-3 md:grid-cols-[minmax(0,1fr)_8rem_auto]">
              <div className="min-w-0">
                <p className="truncate font-medium">{transaction.description}</p>
                <p className="text-sm text-muted-foreground">From the bank: {day(transaction)}, {getAccountName(transaction.accountId)}</p>
                <p className="text-sm text-muted-foreground">{match ? `In your books: ${match.description}, ${day(match)}` : "The entry it matched is no longer in your books."}</p>
              </div>
              <p className={`text-right tabular-nums ${transaction.type === "income" ? "text-positive" : ""}`}>{transaction.type === "income" ? "+" : "−"}{formatMoney(Math.abs(transaction.amount))}</p>
              <div className="col-span-2 flex gap-2 md:col-span-1">
                <Button variant="outline" size="sm" disabled={saving} aria-label={match ? `${transaction.description} is the same entry` : `Leave out ${transaction.description}`} onClick={() => void answer([transactionId], "same")}>{match ? "Same entry" : "Leave out"}</Button>
                <Button variant="outline" size="sm" disabled={saving} aria-label={`Add ${transaction.description} as a separate entry`} onClick={() => void answer([transactionId], "separate")}>Add it</Button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-sm text-muted-foreground">These do not count in balances or budgets unless you add them.</p>
    </section>
  );
}
