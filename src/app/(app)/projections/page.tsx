"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { format, parseISO } from "date-fns";

import { RecurringCommitmentsList } from "@/components/dashboard/recurring-commitments-list";
import { FeatureGate } from "@/components/feature-gate";
import { AskForecast } from "@/components/forecast/ask-forecast";
import { PageHeader } from "@/components/page-header";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccounts } from "@/hooks/use-accounts";
import { useForwardForecast } from "@/hooks/use-forward-forecast";
import { formatWholeMoney } from "@/lib/format-money";
import { cn } from "@/lib/utils";

const ForecastBalanceChart = dynamic(
  () => import("@/components/forecast/forecast-balance-chart").then((module) => module.ForecastBalanceChart),
  { ssr: false, loading: () => <Skeleton className="h-64 w-full" /> },
);

const HORIZONS = [["30", "30 days"], ["60", "60 days"], ["90", "90 days"]] as const;

function ForecastPageContent() {
  const [horizon, setHorizon] = useState<(typeof HORIZONS)[number][0]>("90");
  const forecast = useForwardForecast(Number(horizon));
  const { allAccountsSelected, selectedAccountIds, getAccountName } = useAccounts();
  const { contract, components, diagnostics, openingBalance, projectedEndingBalance, series, totals } = forecast;
  const empty = !forecast.loading && forecast.historicalActuals.length === 0 && forecast.recurringFuture.length === 0;

  const points = useMemo(() => series.map((point) => ({
    date: point.date,
    balance: openingBalance + point.cumulativeNet,
    range: [
      openingBalance + Math.min(point.cumulativeNet_p25, point.cumulativeNet_p75, point.cumulativeNet),
      openingBalance + Math.max(point.cumulativeNet_p25, point.cumulativeNet_p75, point.cumulativeNet),
    ] as [number, number],
  })), [openingBalance, series]);
  const lowest = points.reduce<(typeof points)[number] | null>((low, point) => (!low || point.balance < low.balance ? point : low), null);
  const end = points.at(-1);

  const months = useMemo(() => {
    const byMonth = new Map<string, { label: string; income: number; expenses: number; balance: number }>();
    for (const point of series) {
      const date = parseISO(point.date);
      const key = format(date, "yyyy-MM");
      const row = byMonth.get(key) ?? { label: format(date, "MMMM yyyy"), income: 0, expenses: 0, balance: 0 };
      row.income += point.income;
      row.expenses += point.expense;
      row.balance = openingBalance + point.cumulativeNet;
      byMonth.set(key, row);
    }
    return [...byMonth.values()];
  }, [openingBalance, series]);

  const estimated = {
    income: components.merchantEstimated.income + components.categoryEstimated.income + components.residualEstimated.income,
    expenses: components.merchantEstimated.expenses + components.categoryEstimated.expenses + components.residualEstimated.expenses,
  };
  const statement: Array<[string, number, boolean?]> = [
    [`Balance on ${format(contract.start, "MMM d")}`, openingBalance, true],
    ["Scheduled income", components.scheduled.income],
    ["Estimated income", estimated.income],
    ["Scheduled spending", -components.scheduled.expenses],
    ["Estimated spending", -estimated.expenses],
    [`Projected balance on ${format(contract.endInclusive, "MMM d")}`, projectedEndingBalance, true],
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Forecast"
        meta={
          <>
            <span>{format(contract.start, "MMM d, yyyy")} to {format(contract.endInclusive, "MMM d, yyyy")}</span>
            <span>{allAccountsSelected ? "All accounts" : selectedAccountIds.map(getAccountName).join(", ")}</span>
          </>
        }
        actions={<Segmented label="How far ahead" value={horizon} options={HORIZONS} onChange={setHorizon} />}
      />

      {forecast.error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">Some of your books could not load, so this forecast may be incomplete. {forecast.error.message}</p> : null}
      {diagnostics.recurringOverlapNeedsReview ? (
        <p className="border-l-2 border-warning pl-3">A transaction linked to a recurring item changed or was removed, so that item is expected again. <Link href="/recurring" className="text-link">Review matches</Link></p>
      ) : null}
      {!forecast.loading && !empty && lowest && lowest.balance < 0 ? (
        <p className="border-l-2 border-destructive pl-3">The balance is projected to fall below zero, reaching {formatWholeMoney(lowest.balance)} on {format(parseISO(lowest.date), "MMMM d")}.</p>
      ) : null}

      {forecast.loading ? <Skeleton className="h-96" /> : empty ? (
        <p className="border-y border-rule py-8 text-muted-foreground">A forecast needs some history. <Link href="/transactions" className="text-link text-foreground">Add transactions</Link> or <Link href="/recurring" className="text-link text-foreground">set up recurring items</Link>.</p>
      ) : (
        <>
          <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
            <section aria-label="Forecast summary">
              <table className="w-full text-[length:var(--table-text)]">
                <tbody>
                  {statement.map(([label, value, strong], index) => (
                    <tr key={label} className={cn("border-b", index === statement.length - 1 && "border-t border-b-0 border-t-foreground", strong && "font-semibold")}>
                      <th scope="row" className={cn("py-[var(--row-y)] text-left", strong ? "font-semibold" : "font-normal")}>{label}</th>
                      <td className="py-[var(--row-y)] text-right tabular-nums">{formatWholeMoney(value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {end ? <p className="mt-3 text-sm">Your past weeks vary enough that {formatWholeMoney(end.range[0])} to {formatWholeMoney(end.range[1])} would not be unusual.</p> : null}
              {lowest && lowest.balance >= 0 ? <p className="mt-2 text-sm">Lowest point: {formatWholeMoney(lowest.balance)} on {format(parseISO(lowest.date), "MMMM d")}.</p> : null}
            </section>
            <section aria-labelledby="forecast-balance" className="min-w-0">
              <h2 id="forecast-balance" className="mb-3 font-semibold">Projected balance</h2>
              <ForecastBalanceChart data={points} label={`Projected balance from ${formatWholeMoney(openingBalance)} to ${formatWholeMoney(projectedEndingBalance)} over ${horizon} days`} />
              <p className="mt-2 text-sm text-muted-foreground">The shaded area shows how much past weeks have varied. It is a guide, not a promise.</p>
            </section>
          </div>

          <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
            <section aria-labelledby="forecast-months">
              <h2 id="forecast-months" className="mb-2 font-semibold">By month</h2>
              <table className="w-full text-[length:var(--table-text)]">
                <thead>
                  <tr className="border-b border-rule text-sm text-muted-foreground">
                    <th scope="col" className="py-2 text-left font-medium">Month</th>
                    <th scope="col" className="py-2 text-right font-medium">Income</th>
                    <th scope="col" className="py-2 text-right font-medium">Spending</th>
                    <th scope="col" className="py-2 text-right font-medium">Ends at</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((month) => (
                    <tr key={month.label} className="border-b">
                      <th scope="row" className="py-[var(--row-y)] text-left font-normal">{month.label}</th>
                      <td className="py-[var(--row-y)] text-right tabular-nums">{formatWholeMoney(month.income)}</td>
                      <td className="py-[var(--row-y)] text-right tabular-nums">{formatWholeMoney(month.expenses)}</td>
                      <td className="py-[var(--row-y)] text-right font-medium tabular-nums">{formatWholeMoney(month.balance)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-foreground font-semibold">
                    <th scope="row" className="py-[var(--row-y)] text-left">Total</th>
                    <td className="py-[var(--row-y)] text-right tabular-nums">{formatWholeMoney(totals.income)}</td>
                    <td className="py-[var(--row-y)] text-right tabular-nums">{formatWholeMoney(totals.expenses)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
              <p className="mt-2 text-sm text-muted-foreground">The first and last months count only the days inside this forecast.</p>
            </section>
            <section aria-labelledby="forecast-scheduled">
              <div className="mb-2 flex items-baseline justify-between gap-4">
                <h2 id="forecast-scheduled" className="font-semibold">Scheduled in the next 30 days</h2>
                <Link href="/recurring" className="text-link shrink-0 text-sm">Edit recurring items</Link>
              </div>
              <div className="border-t border-rule"><RecurringCommitmentsList recurringFuture={forecast.recurringFuture} start={contract.start} /></div>
            </section>
          </div>

          <details className="max-w-3xl">
            <summary className="min-h-8 cursor-pointer font-semibold">How this is calculated</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              <li>Scheduled amounts come from your recurring items.</li>
              <li>Estimated amounts come from the last {contract.lookbackWeeks} weeks of posted transactions, through {format(new Date(contract.historyEndExclusive.getTime() - 1), "MMMM d, yyyy")}.</li>
              <li>Transfers change account balances. They are never counted as income or spending.</li>
              {diagnostics.excludedReconciledActualLines > 0 ? <li>{diagnostics.excludedReconciledActualLines} confirmed recurring payment{diagnostics.excludedReconciledActualLines === 1 ? " was" : "s were"} left out of the estimates, so nothing is counted twice.</li> : null}
              {diagnostics.fallbackUsed ? <li>Some activity does not repeat often enough to predict on its own, so it is estimated as one combined amount.</li> : null}
            </ul>
          </details>

          <AskForecast forecast={forecast} />
        </>
      )}
    </div>
  );
}

export default function ForecastPage() {
  return (
    <FeatureGate>
      <ForecastPageContent />
    </FeatureGate>
  );
}
