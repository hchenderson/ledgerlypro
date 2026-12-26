"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

import { AssignedBudgetList } from "@/components/budget-portal/assigned-budget-list";
import { LedgerlyBrand } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import {
  authenticatedBudgetPortalFetch,
  budgetPortalAuth,
  prepareBudgetPortalAuth,
} from "@/lib/budget-portal-client";
import type { BudgetPortalFreshness, BudgetPortalSummaryResponse } from "@/lib/budget-portal-types";
import { formatFinancialFreshness } from "@/lib/financial-freshness";
import { addReportingMonths } from "@/lib/reporting-period";

const PRESETS = [
  ["current-month", "This month"],
  ["previous-month", "Last month"],
  ["current-quarter", "This quarter"],
  ["previous-quarter", "Last quarter"],
  ["year-to-date", "Year to date"],
  ["full-year", "Full year"],
  ["previous-year", "Last year"],
  ["custom", "Other months"],
] as const;

const BANK_COVERAGE: Record<BudgetPortalFreshness["bankCoverage"], string> = {
  current: "all accounts",
  stale: "not recent",
  partial: "some accounts did not update",
  failed: "the last update failed",
  unknown: "coverage unknown",
};

const fieldClass =
  "h-11 min-w-0 rounded-md border border-input bg-card px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-9 md:text-sm";

function dateTime(value: string) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function ledgerDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
}

export default function BudgetPortalPage() {
  const [summary, setSummary] = useState<BudgetPortalSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewBasis, setViewBasis] = useState<"monthly" | "yearly">("monthly");
  const [periodPreset, setPeriodPreset] = useState("current-month");
  const [startMonth, setStartMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });
  const [endMonth, setEndMonth] = useState(startMonth);
  // Only the newest request may change the page, so a slow answer for one
  // period cannot replace the period chosen after it.
  const latestRequest = useRef(0);

  const refresh = useCallback(async (manual = false) => {
    if (!budgetPortalAuth.currentUser) return;
    const request = ++latestRequest.current;
    if (manual) setRefreshing(true);
    setError(null);
    try {
      const params = new URLSearchParams({ basis: viewBasis, preset: periodPreset });
      if (periodPreset === "custom") {
        params.set("startMonth", startMonth);
        params.set("endMonth", endMonth);
      }
      const response = await authenticatedBudgetPortalFetch(`/api/budget-portal/summary?${params.toString()}`, { cache: "no-store" });
      const data = await response.json() as BudgetPortalSummaryResponse & { error?: string };
      if (request !== latestRequest.current) return;
      if (!response.ok) {
        if (response.status === 401) {
          setSummary(null);
          await signOut(budgetPortalAuth);
        }
        throw new Error(data.error || "Budget information could not be loaded.");
      }
      setSummary(data);
    } catch (refreshError) {
      if (request !== latestRequest.current) return;
      setError(refreshError instanceof Error ? refreshError.message : "Budget information could not be loaded.");
    } finally {
      if (request === latestRequest.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [endMonth, periodPreset, startMonth, viewBasis]);

  useEffect(() => {
    let unsubscribe = () => {};
    void prepareBudgetPortalAuth().then(() => {
      unsubscribe = onAuthStateChanged(budgetPortalAuth, (user) => {
        setSessionReady(true);
        if (user) void refresh(true);
        else setLoading(false);
      });
    });
    return () => unsubscribe();
  }, [refresh]);

  useEffect(() => {
    if (!summary) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [refresh, summary]);

  // Step from the period on screen. A preset such as "Previous quarter" does not
  // touch the custom month fields, so stepping from those would jump elsewhere.
  const stepMonth = (direction: -1 | 1) => {
    if (!summary?.period) return;
    const next = addReportingMonths(
      direction === -1 ? summary.period.startMonth : summary.period.endMonth,
      direction,
    );
    setStartMonth(next);
    setEndMonth(next);
    setPeriodPreset("custom");
  };

  const logout = async () => {
    setSummary(null);
    await signOut(budgetPortalAuth);
  };

  if (!sessionReady || loading) {
    return <main className="p-6 text-muted-foreground" role="status">Loading your budgets…</main>;
  }

  if (!budgetPortalAuth.currentUser || !summary) {
    return (
      <main className="mx-auto min-h-dvh max-w-md px-4 pt-10 sm:pt-20">
        <LedgerlyBrand className="mb-10" />
        <h1 className="text-[1.375rem] font-semibold">Budget access needed</h1>
        <p className="mb-6 mt-2 text-muted-foreground">{error || "Get a new one-time code from the sign-in page to see your budgets."}</p>
        <Button asChild className="h-11 w-full sm:w-auto"><Link href="/signin?budget=1">Return to sign in</Link></Button>
      </main>
    );
  }

  const { freshness } = summary;
  const reviewed = freshness.reviewedThrough ? ledgerDate(freshness.reviewedThrough) : null;

  return (
    <main className="min-h-dvh pb-[max(2rem,env(safe-area-inset-bottom))]">
      <header className="border-b pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <LedgerlyBrand markClassName="h-8 w-8" />
          <div className="flex items-center gap-1">
            <Button variant="ghost" className="px-3 font-normal" onClick={() => void refresh(true)} disabled={refreshing}>Refresh</Button>
            <Button variant="ghost" className="px-3 font-normal" onClick={() => void logout()}>Sign out</Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-6 sm:py-7">
        <PageHeader
          title={summary.viewer.displayName ? `${summary.viewer.displayName}’s budgets` : "Your budgets"}
          meta={<span>{formatFinancialFreshness(freshness.latestTransactionDate, "No posted spending in these months")}</span>}
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex w-full items-center justify-between sm:w-auto sm:justify-start">
            <Button variant="ghost" size="icon" className="w-11 md:w-9" disabled={!summary.period} onClick={() => stepMonth(-1)} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
            <span className="text-center font-semibold sm:min-w-32" aria-live="polite">{summary.period?.label}</span>
            <Button variant="ghost" size="icon" className="w-11 md:w-9" disabled={!summary.period} onClick={() => stepMonth(1)} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
          </div>
          <select className={`${fieldClass} flex-1 sm:flex-none`} aria-label="Period" value={periodPreset} onChange={(event) => setPeriodPreset(event.target.value)}>
            {PRESETS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <Segmented label="Show amounts by" value={viewBasis} options={[["monthly", "Monthly"], ["yearly", "Yearly"]] as const} onChange={setViewBasis} />
          {periodPreset === "custom" ? (
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <input type="month" aria-label="First month" className={`${fieldClass} flex-1`} value={startMonth} onChange={(event) => { const next = event.target.value; if (!next) return; setStartMonth(next); if (next > endMonth) setEndMonth(next); }} />
              <span className="text-sm text-muted-foreground">to</span>
              <input type="month" aria-label="Last month" className={`${fieldClass} flex-1`} value={endMonth} min={startMonth} onChange={(event) => { if (event.target.value) setEndMonth(event.target.value); }} />
            </div>
          ) : null}
        </div>

        {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">{error} These are the last figures that loaded.</p> : null}
        {freshness.bankCoverage === "failed" || freshness.bankCoverage === "partial" ? (
          <p className="border-l-2 border-warning pl-3">Recent bank activity may be missing: {BANK_COVERAGE[freshness.bankCoverage]}.</p>
        ) : null}
        {summary.unavailableAssignments > 0 ? (
          <p className="border-l-2 border-warning pl-3">
            {summary.unavailableAssignments === 1 ? "One budget you were given is" : `${summary.unavailableAssignments} budgets you were given are`} no longer available. Ask the person who invited you to update your access.
          </p>
        ) : null}

        {summary.budgets.length === 0 ? (
          <p className="border-y border-rule py-8 text-muted-foreground">No budgets are shared with you right now. Ask the person who invited you to check your access.</p>
        ) : (
          <div aria-busy={refreshing} className={refreshing ? "opacity-60" : undefined}>
            <AssignedBudgetList budgets={summary.budgets} periodLabel={summary.period?.label} />
          </div>
        )}
        {summary.notice ? <p className="text-sm text-muted-foreground">{summary.notice}</p> : null}

        <section aria-labelledby="figures-heading" className="pt-4 text-sm">
          <h2 id="figures-heading" className="border-b border-rule pb-2 font-semibold">How current these figures are</h2>
          <dl>
            {([
              ["Reviewed by the bookkeeper", reviewed ? `Through ${reviewed}` : "No review date set"],
              ["Bank activity", freshness.bankActivitySyncedAt ? `${dateTime(freshness.bankActivitySyncedAt)}, ${BANK_COVERAGE[freshness.bankCoverage]}` : "No bank connection on record"],
              ["This page", `Updated ${dateTime(freshness.summaryUpdatedAt)}`],
            ] as const).map(([label, value]) => (
              <div key={label} className="flex flex-wrap justify-between gap-x-6 border-b py-2">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-muted-foreground">Spending counts posted transactions only. You can view these budgets but not change them.</p>
        </section>
      </div>
    </main>
  );
}
