"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { endOfYear, format, startOfYear } from "date-fns";

import { AccountDialog } from "@/components/accounts/account-dialog";
import { ReconciliationDialog } from "@/components/accounts/reconciliation-dialog";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAccountReconciliations } from "@/hooks/use-account-reconciliations";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions } from "@/hooks/use-transactions";
import {
  ACCOUNT_TYPE_LABELS,
  buildAccountBalanceTimeline,
  buildAccountLedger,
  calculateAccountBalanceAsOf,
  ledgerBalanceToStatementBalance,
  type AccountLedgerEntry,
} from "@/lib/accounts";
import { formatMoney } from "@/lib/format-money";
import { calendarDateToLedgerDate, transactionDateToDate, transactionLedgerDate } from "@/lib/ledger-date";
import { cn } from "@/lib/utils";
import type { Account, Transaction } from "@/types";

const LEDGER_PAGE_SIZE = 50;

const AccountBalanceChart = dynamic(
  () => import("@/components/accounts/account-balance-chart").then((module) => module.AccountBalanceChart),
  { ssr: false, loading: () => <Skeleton className="h-56 w-full" /> },
);

const day = (ledgerDate: string) => format(new Date(`${ledgerDate}T12:00:00`), "MMM d, yyyy");

function isIncoming(transaction: Transaction) {
  return transaction.type === "income" || (transaction.type === "transfer" && transaction.transferDirection === "in");
}

export default function AccountDetailPage() {
  const { accountId } = useParams<{ accountId: string }>();
  const { accounts, loading: accountsLoading, archiveAccount, restoreAccount } = useAccounts();
  const { activeYear } = useAuth();
  const { transactions, loading: transactionsLoading, error: transactionsError } = useAllTransactions({ respectAccountFilter: false });
  const { reconciliations, loading: reconciliationsLoading, error: reconciliationsError, saveReconciliation } = useAccountReconciliations(accountId);
  const { toast } = useToast();
  const [reconciling, setReconciling] = useState(false);
  const [editing, setEditing] = useState(false);
  const [lookupDate, setLookupDate] = useState("");
  const account = accounts.find((candidate) => candidate.id === accountId);

  const period = useMemo(() => {
    const start = startOfYear(new Date(activeYear, 0, 1));
    const now = new Date();
    return { start, end: activeYear === now.getFullYear() ? now : endOfYear(start) };
  }, [activeYear]);

  useEffect(() => setLookupDate(format(period.end, "yyyy-MM-dd")), [period]);

  const entries = useMemo(() => {
    if (!account) return [];
    const from = calendarDateToLedgerDate(period.start);
    const to = calendarDateToLedgerDate(period.end);
    return buildAccountLedger(account, transactions).filter(({ transaction }) => {
      const date = transactionLedgerDate(transaction);
      return date >= from && date <= to;
    });
  }, [account, period, transactions]);

  const activity = useMemo(() => {
    const sums = { income: 0, expenses: 0, transfersIn: 0, transfersOut: 0 };
    for (const { transaction } of entries) {
      const amount = Math.abs(transaction.amount);
      if (transaction.type === "income") sums.income += amount;
      else if (transaction.type === "expense") sums.expenses += amount;
      else if (transaction.transferDirection === "in") sums.transfersIn += amount;
      else sums.transfersOut += amount;
    }
    return sums;
  }, [entries]);

  const chartData = useMemo(() => {
    if (!account) return [];
    return buildAccountBalanceTimeline(account, transactions, period.start, period.end).map((point) => ({
      ...point,
      balance: ledgerBalanceToStatementBalance(account, point.balance),
      label: format(new Date(`${point.date}T12:00:00`), "MMM d"),
    }));
  }, [account, period, transactions]);

  if (accountsLoading || transactionsLoading || reconciliationsLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64" />
        <Skeleton className="h-96" />
      </div>
    );
  }

  if (!account) {
    return (
      <div className="space-y-5">
        <PageHeader title="Account not found" />
        <p>It may have been removed. <Link href="/accounts" className="text-link">See all accounts</Link></p>
      </div>
    );
  }

  const liability = account.classification === "liability";
  const balanceName = liability ? "Amount owed" : "Balance";
  const balanceOn = (date: string | Date) => ledgerBalanceToStatementBalance(account, calculateAccountBalanceAsOf(account, transactions, date));
  const latest = reconciliations[0];
  const figures = [
    [`${balanceName} on ${format(period.end, "MMM d")}`, formatMoney(balanceOn(period.end))],
    ["Income", formatMoney(activity.income)],
    ["Spending", formatMoney(activity.expenses)],
    ["Transfers in", formatMoney(activity.transfersIn)],
    ["Transfers out", formatMoney(activity.transfersOut)],
  ];

  const setArchived = async (archive: boolean) => {
    try {
      await (archive ? archiveAccount(account.id) : restoreAccount(account.id));
      toast({ title: archive ? "Account archived" : "Account restored", description: archive ? "Its history stays in reports, and its balance stays in net worth." : account.name });
    } catch (error) {
      toast({ variant: "destructive", title: archive ? "The account was not archived" : "The account was not restored", description: error instanceof Error ? error.message : "Try again." });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Link href="/accounts" className="text-link mb-1 inline-flex min-h-8 items-center text-sm">All accounts</Link>
        <PageHeader
          title={account.name}
          meta={
            <span>
              {[ACCOUNT_TYPE_LABELS[account.type], account.institution, account.lastFour ? `ending ${account.lastFour}` : null, account.isArchived ? "archived" : null].filter(Boolean).join(", ")}
            </span>
          }
          actions={
            <div className="flex flex-wrap gap-2">
              {account.isArchived ? (
                <Button variant="outline" size="sm" onClick={() => void setArchived(false)}>Restore</Button>
              ) : account.isDefault ? null : (
                <Button variant="outline" size="sm" onClick={() => void setArchived(true)}>Archive</Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>Edit</Button>
              <Button size="sm" onClick={() => setReconciling(true)}>Reconcile</Button>
            </div>
          }
        />
      </div>

      {transactionsError || reconciliationsError ? (
        <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">Some of this account could not load. Refresh before relying on these balances.</p>
      ) : null}
      {latest?.status === "needs-review" ? (
        <p className="border-l-2 border-destructive pl-3">
          The {day(latest.statementDate)} statement is off by {formatMoney(Math.abs(latest.difference))}. Correct the entries below, then reconcile again.
        </p>
      ) : null}
      {account.openingBalanceEstimated ? (
        <p className="border-l-2 border-warning pl-3">The opening balance is estimated from imported history. Edit the account to confirm the real figure.</p>
      ) : null}

      <dl className="grid grid-cols-2 gap-x-8 gap-y-3 sm:flex sm:flex-wrap">
        {figures.map(([label, value]) => (
          <div key={label} className="first:col-span-2">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="balance-history" className="min-w-0">
          <h2 id="balance-history" className="mb-3 font-semibold">{balanceName} during {activeYear}</h2>
          {chartData.length > 1 ? (
            <AccountBalanceChart data={chartData} accountName={account.name} activeYear={activeYear} isLiability={liability} />
          ) : (
            <p className="border-y border-rule py-8 text-muted-foreground">No activity in {activeYear}.</p>
          )}
        </section>
        <div className="space-y-6">
          <section aria-labelledby="lookup-heading">
            <h2 id="lookup-heading" className="mb-2 font-semibold">{balanceName} on a date</h2>
            <div className="flex items-center gap-4">
              <Input type="date" aria-labelledby="lookup-heading" className="max-w-44" value={lookupDate} onChange={(event) => setLookupDate(event.target.value)} />
              <output className="font-semibold tabular-nums">{lookupDate ? formatMoney(balanceOn(lookupDate)) : "Pick a date"}</output>
            </div>
            <p className="mt-1.5 text-sm text-muted-foreground">End of day. Pending entries are left out.</p>
          </section>
          <section aria-labelledby="checks-heading">
            <h2 id="checks-heading" className="mb-2 font-semibold">Statement checks</h2>
            {reconciliations.length === 0 ? (
              <p className="text-sm text-muted-foreground">None yet. Reconciling when each statement arrives catches missing and repeated entries early.</p>
            ) : (
              <ul className="border-t border-rule text-sm">
                {reconciliations.slice(0, 8).map((check) => (
                  <li key={check.id} className="border-b py-2">
                    <div className="flex justify-between gap-3">
                      <span>{day(check.statementDate)}</span>
                      <span className="tabular-nums">{formatMoney(ledgerBalanceToStatementBalance(account, check.statementBalance))}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-muted-foreground">
                      <span className="min-w-0 truncate">{check.note || `${check.transactionCount} entries`}</span>
                      <span className={cn("shrink-0", check.status !== "reconciled" && "text-destructive")}>
                        {check.status === "reconciled" ? "Matched" : `Off by ${formatMoney(Math.abs(check.difference))}`}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <AccountLedger account={account} entries={entries} year={activeYear} />

      <AccountDialog account={account} open={editing} onOpenChange={setEditing} />
      <ReconciliationDialog account={account} transactions={transactions} activeYear={activeYear} open={reconciling} onOpenChange={setReconciling} onSave={saveReconciliation} />
    </div>
  );
}

function AccountLedger({ account, entries, year }: { account: Account; entries: AccountLedgerEntry[]; year: number }) {
  const [search, setSearch] = useState("");
  const [type, setType] = useState("all");
  const [visible, setVisible] = useState(LEDGER_PAGE_SIZE);
  const query = search.trim().toLocaleLowerCase();
  const matches = useMemo(() => entries.filter(({ transaction }) =>
    (type === "all" || transaction.type === type)
    && (!query || `${transaction.description} ${transaction.category}`.toLocaleLowerCase().includes(query))), [entries, query, type]);

  const categoryText = (transaction: Transaction) =>
    transaction.type === "transfer" ? (transaction.transferDirection === "in" ? "Transfer in" : "Transfer out") : transaction.category;

  return (
    <section aria-labelledby="ledger-heading">
      <div className="mb-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 id="ledger-heading" className="font-semibold">Entries in {year} ({matches.length.toLocaleString("en-US")})</h2>
        <div className="flex gap-2">
          <Label htmlFor="ledger-search" className="sr-only">Search entries</Label>
          <Input id="ledger-search" type="search" placeholder="Search entries" className="sm:w-60" value={search} onChange={(event) => { setSearch(event.target.value); setVisible(LEDGER_PAGE_SIZE); }} />
          <NativeSelect aria-label="Entry type" className="w-36" value={type} onChange={(event) => { setType(event.target.value); setVisible(LEDGER_PAGE_SIZE); }}>
            <option value="all">All types</option>
            <option value="income">Income</option>
            <option value="expense">Spending</option>
            <option value="transfer">Transfers</option>
          </NativeSelect>
        </div>
      </div>
      {matches.length === 0 ? (
        <p className="border-y border-rule py-8 text-muted-foreground">{entries.length ? "No entries match." : `No entries in ${year}.`}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16 pl-0 md:w-32">Date</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="hidden md:table-cell">Category</TableHead>
              <TableHead className="pr-0 text-right md:pr-2.5">Amount</TableHead>
              <TableHead className="hidden whitespace-nowrap pr-0 text-right md:table-cell">{account.classification === "liability" ? "Owed after" : "Balance after"}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {matches.slice(0, visible).map(({ transaction, runningBalance }) => {
              const after = formatMoney(ledgerBalanceToStatementBalance(account, runningBalance));
              const date = transactionDateToDate(transaction);
              return (
                <TableRow key={transaction.id}>
                  <TableCell className="whitespace-nowrap pl-0 align-top md:align-middle"><span className="md:hidden">{format(date, "MMM d")}</span><span className="hidden md:inline">{format(date, "MMM d, yyyy")}</span></TableCell>
                  <TableCell className="w-full max-w-0 md:max-w-xs">
                    <span className="block truncate">{transaction.description}</span>
                    <span className="block truncate text-sm text-muted-foreground md:hidden">{categoryText(transaction)}</span>
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap md:table-cell">{categoryText(transaction)}</TableCell>
                  <TableCell className="whitespace-nowrap pr-0 text-right align-top tabular-nums md:pr-2.5 md:align-middle">
                    <span className={isIncoming(transaction) ? "text-positive" : undefined}>{isIncoming(transaction) ? "+" : "−"}{formatMoney(Math.abs(transaction.amount))}</span>
                    <span className="block text-sm text-muted-foreground md:hidden">{after}</span>
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap pr-0 text-right tabular-nums md:table-cell">{after}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {visible < matches.length ? <Button variant="outline" size="sm" className="mt-4" onClick={() => setVisible((count) => count + LEDGER_PAGE_SIZE)}>Show more entries</Button> : null}
    </section>
  );
}
