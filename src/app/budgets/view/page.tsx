"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { AlertCircle, CheckCircle2, Clock3, ChevronLeft, ChevronRight, LogOut, RefreshCw, Target, WifiOff } from "lucide-react";
import Link from "next/link";

import { LedgerlyBrand } from "@/components/icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  authenticatedBudgetPortalFetch,
  budgetPortalAuth,
  prepareBudgetPortalAuth,
} from "@/lib/budget-portal-client";
import type { BudgetPortalSummaryResponse } from "@/lib/budget-portal-types";
import { addReportingMonths } from "@/lib/reporting-period";

function currency(minor: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(minor / 100);
}

function dateTime(value: string | null) {
  if (!value) return "Unknown";
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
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
  const requestInFlight = useRef(false);

  const refresh = useCallback(async (manual = false) => {
    if (requestInFlight.current || !budgetPortalAuth.currentUser) return;
    requestInFlight.current = true;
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
      if (!response.ok) {
        if (response.status === 401) {
          setSummary(null);
          await signOut(budgetPortalAuth);
        }
        throw new Error(data.error || "Budget information could not be loaded.");
      }
      setSummary(data);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Budget information could not be loaded.");
    } finally {
      requestInFlight.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, [endMonth, periodPreset, startMonth, viewBasis]);

  useEffect(() => {
    let unsubscribe = () => {};
    void prepareBudgetPortalAuth().then(() => {
      unsubscribe = onAuthStateChanged(budgetPortalAuth, (user) => {
        setSessionReady(true);
        if (user) void refresh();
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
    return <main className="flex min-h-dvh items-center justify-center bg-brand-mint p-6"><p className="text-muted-foreground">Loading your budget access…</p></main>;
  }

  if (!budgetPortalAuth.currentUser || !summary) {
    return (
      <main className="brand-grid flex min-h-dvh items-center justify-center bg-brand-mint p-4">
        <Card className="w-full max-w-md">
          <CardHeader><LedgerlyBrand className="mb-4" /><CardTitle>Budget access needed</CardTitle><CardDescription>{error || "Request a new one-time code from the Ledgerly sign-in page."}</CardDescription></CardHeader>
          <CardContent><Button asChild className="w-full"><Link href="/signin?budget=1">Return to sign in</Link></Button></CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-brand-mint/60 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <header className="sticky top-0 z-10 border-b bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <LedgerlyBrand />
          <div className="flex items-center gap-2">
            <Button aria-label="Refresh" variant="outline" size="sm" className="h-10 gap-2" onClick={() => void refresh(true)} disabled={refreshing}>
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} /> <span className="hidden sm:inline">Refresh</span>
            </Button>
            <Button variant="ghost" size="sm" className="h-10 gap-2" onClick={() => void logout()}><LogOut className="h-4 w-4" /> Sign out</Button>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        <div>
          <p className="text-sm font-medium text-primary">Read-only Budget Portal</p>
          <h1 className="mt-1 font-headline text-2xl font-bold sm:text-3xl">{summary.viewer.displayName ? `${summary.viewer.displayName}'s budgets` : "Your assigned budgets"}</h1>
          <p className="mt-2 text-sm text-muted-foreground">Recorded spending reflects finalized ledger activity. You cannot view transactions or change financial data here.</p>
        </div>

        <div className="flex w-fit rounded-lg border bg-card p-1" role="group" aria-label="Budget view basis">
          {(["monthly", "yearly"] as const).map((basis) => <Button key={basis} variant={viewBasis === basis ? "default" : "ghost"} size="sm" className="min-h-10" onClick={() => setViewBasis(basis)}>{basis === "monthly" ? "Monthly" : "Yearly"}</Button>)}
        </div>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-lg">Reporting period</CardTitle><CardDescription>Review only the months covered by the selected period. This does not change approved budgets.</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="grid gap-1 text-sm font-medium">Preset<select className="h-10 rounded-md border bg-background px-3 font-normal" value={periodPreset} onChange={(event) => setPeriodPreset(event.target.value)}><option value="current-month">Current month</option><option value="previous-month">Previous month</option><option value="current-quarter">Current quarter</option><option value="previous-quarter">Previous quarter</option><option value="year-to-date">Year to date</option><option value="full-year">Full calendar year</option><option value="previous-year">Previous calendar year</option><option value="custom">Custom month range</option></select></label>
              {periodPreset === "custom" ? <>
                <label className="grid gap-1 text-sm font-medium">Start month<input type="month" className="h-10 rounded-md border bg-background px-3 font-normal" value={startMonth} onChange={(event) => setStartMonth(event.target.value)} /></label>
                <label className="grid gap-1 text-sm font-medium">End month<input type="month" className="h-10 rounded-md border bg-background px-3 font-normal" value={endMonth} min={startMonth} onChange={(event) => setEndMonth(event.target.value)} /></label>
              </> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Button variant="outline" size="sm" disabled={!summary.period} onClick={() => stepMonth(-1)} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button><span aria-live="polite">{summary?.period?.label ?? "Loading period"}</span><Button variant="outline" size="sm" disabled={!summary.period} onClick={() => stepMonth(1)} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button></div>
          </CardContent>
        </Card>

        {error ? <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Refresh failed</AlertTitle><AlertDescription>{error} The last loaded figures remain visible.</AlertDescription></Alert> : null}
        {summary.notice ? <Alert><AlertCircle className="h-4 w-4" /><AlertTitle>Overlapping budget cards</AlertTitle><AlertDescription>{summary.notice}</AlertDescription></Alert> : null}
        {summary.unavailableAssignments > 0 ? <Alert><AlertCircle className="h-4 w-4" /><AlertTitle>Assignment changed</AlertTitle><AlertDescription>{summary.unavailableAssignments} assigned budget is no longer available. Ask the owner to update your access.</AlertDescription></Alert> : null}

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-lg">Data freshness</CardTitle><CardDescription>A recent calculation is not the same as a complete bank sync or owner review.</CardDescription></CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border p-3"><div className="flex items-center gap-2 font-medium"><Clock3 className="h-4 w-4" /> Summary updated</div><p className="mt-1 text-muted-foreground">{dateTime(summary.freshness.summaryUpdatedAt)}</p></div>
            <div className="rounded-xl border p-3"><div className="flex items-center gap-2 font-medium">{summary.freshness.bankCoverage === "failed" ? <WifiOff className="h-4 w-4 text-destructive" /> : <RefreshCw className="h-4 w-4" />} Bank activity synced</div><p className="mt-1 text-muted-foreground">{dateTime(summary.freshness.bankActivitySyncedAt)} · {summary.freshness.bankCoverage}</p></div>
            <div className="rounded-xl border p-3"><div className="flex items-center gap-2 font-medium"><CheckCircle2 className="h-4 w-4" /> Reviewed through</div><p className="mt-1 text-muted-foreground">{summary.freshness.reviewedThrough || "Not set"} · Entire ledger</p></div>
            <div className="rounded-xl border p-3"><div className="flex items-center gap-2 font-medium"><Target className="h-4 w-4" /> Financial activity</div><p className="mt-1 text-muted-foreground">{summary.freshness.latestTransactionDate ? `Transactions through ${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${summary.freshness.latestTransactionDate}T12:00:00Z`))}` : "No posted activity in this scope"}</p></div>
          </CardContent>
        </Card>

        {summary.budgets.length === 0 ? (
          <Card className="py-8 text-center"><CardHeader><Target className="mx-auto h-10 w-10 text-muted-foreground" /><CardTitle>No budgets are assigned</CardTitle><CardDescription>The owner may have revoked access, deleted a budget, or not completed an assignment.</CardDescription></CardHeader></Card>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {summary.budgets.map((budget) => (
              <Card key={budget.id} className={budget.overBudget ? "border-destructive/60" : ""}>
                <CardHeader>
                  <div className="flex items-start justify-between gap-3"><div><CardTitle className="break-words text-xl">{budget.name}</CardTitle><CardDescription>{budget.periodLabel} · {budget.period === "monthly" ? "Monthly" : "Yearly"} budget{budget.rollupKind === "parent-limit" ? " · Parent limit" : budget.rollupKind === "calculated" ? " · Calculated total" : budget.rollupKind === "additive" ? " · Additional allocation" : ""}</CardDescription></div>{budget.overBudget ? <Badge variant="destructive">Over budget</Badge> : budget.overallocatedMinor ? <Badge variant="outline">Overallocated</Badge> : null}</div>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="grid grid-cols-3 gap-2">
                    <div><p className="text-xs text-muted-foreground">Budgeted</p><p className="mt-1 font-semibold">{currency(budget.budgetedMinor)}</p></div>
                    <div><p className="text-xs text-muted-foreground">Recorded</p><p className="mt-1 font-semibold">{currency(budget.spendingMinor)}</p></div>
                    <div><p className="text-xs text-muted-foreground">Remaining</p><p className={`mt-1 font-semibold ${budget.overBudget ? "text-destructive" : ""}`}>{currency(budget.remainingMinor)}</p></div>
                  </div>
                  <div><div className="mb-2 flex justify-between text-sm"><span>Used</span><span>{budget.percentageUsed === null ? "No budget amount" : `${budget.percentageUsed.toFixed(1)}%`}</span></div><Progress value={Math.max(0, Math.min(100, budget.percentageUsed ?? 0))} className={budget.overBudget ? "[&>div]:bg-destructive" : ""} /></div>
                  {budget.unallocatedMinor ? <p className="text-xs text-muted-foreground">Unallocated: {currency(budget.unallocatedMinor)}</p> : null}
                  {budget.overallocatedMinor ? <p className="text-xs font-medium text-destructive">Child allocations exceed this limit by {currency(budget.overallocatedMinor)}</p> : null}
                  {budget.monthBreakdown && budget.monthBreakdown.length > 1 ? <details className="border-t pt-4"><summary className="cursor-pointer text-sm font-medium">Show month-by-month detail</summary><div className="mt-3 space-y-2">{budget.monthBreakdown.map((month) => <div key={month.month} className="grid grid-cols-3 gap-2 text-xs"><span className="text-muted-foreground">{new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${month.month}-01T12:00:00Z`))}</span><span className="text-right">{currency(month.budgetedMinor)} budget</span><span className="text-right">{currency(month.spendingMinor)} spent</span></div>)}</div></details> : null}
                  {budget.categoryBreakdown.length > 1 ? <div className="space-y-2 border-t pt-4"><p className="text-sm font-medium">Authorized category breakdown</p>{budget.categoryBreakdown.map((line) => <div key={`${line.categoryId}:${line.name}`} className="flex justify-between gap-4 text-sm"><span className="truncate text-muted-foreground">{line.name}</span><span>{currency(line.spendingMinor)}</span></div>)}</div> : null}
                  {budget.overlapsOtherAssignedBudget ? <p className="text-xs text-muted-foreground">This card overlaps another assigned parent or child budget. Do not add the cards together.</p> : null}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
