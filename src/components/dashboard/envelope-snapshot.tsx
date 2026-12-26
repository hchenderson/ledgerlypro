"use client";

import Link from "next/link";

import { Section } from "@/components/home/home-sections";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useEnvelopes } from "@/hooks/use-envelopes";
import { useAllTransactions } from "@/hooks/use-transactions";
import { calculateUnassignedCash } from "@/lib/envelopes";
import { formatMoney } from "@/lib/format-money";
import { cn } from "@/lib/utils";

export function EnvelopeSnapshot() {
  const { budgetingMode, envelopeSettings } = useAuth();
  const { accounts } = useAccounts();
  const { activeEnvelopes, getSummaries, loading } = useEnvelopes();
  const { transactions, loading: transactionsLoading } = useAllTransactions({ enabled: budgetingMode !== "tracking", respectAccountFilter: false });
  if (budgetingMode === "tracking" || loading || transactionsLoading) return null;

  const summaries = getSummaries();
  const unassigned = calculateUnassignedCash({ accounts, transactions, summaries, minimumOperatingBalance: envelopeSettings.minimumOperatingBalance });
  const cell = "py-[var(--row-y)]";

  return (
    <Section title="Envelopes" aside={<Link href="/budgets" className="text-link text-foreground">Open envelopes</Link>}>
      {activeEnvelopes.length === 0 ? <p className="text-muted-foreground">No envelopes yet.</p> : (
        <table className="w-full max-w-2xl text-[length:var(--table-text)]">
          <caption className="sr-only">Money available in each envelope</caption>
          <tbody>
            {summaries.map((summary) => (
              <tr key={summary.envelope.id} className="border-b">
                <th scope="row" className={cn(cell, "text-left font-normal")}><Link href={`/budgets/envelopes/${summary.envelope.id}`} className="text-link">{summary.envelope.name}</Link></th>
                <td className={cn(cell, "pl-4 text-right text-sm text-muted-foreground")}>{summary.available < 0 ? "Overspent" : summary.targetGap > 0 ? `${formatMoney(summary.targetGap)} to target` : ""}</td>
                <td className={cn(cell, "pl-4 text-right tabular-nums", summary.available < 0 && "text-destructive")}>{formatMoney(summary.available)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-foreground font-semibold">
              <th scope="row" colSpan={2} className={cn(cell, "text-left")}>Ready to assign</th>
              <td className={cn(cell, "pl-4 text-right tabular-nums", unassigned < 0 && "text-destructive")}>{formatMoney(unassigned)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </Section>
  );
}
