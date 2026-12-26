"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { format } from "date-fns";

import { ACCOUNT_ROLE_LABELS, AccountDialog } from "@/components/accounts/account-dialog";
import { PotentialTransfers } from "@/components/accounts/potential-transfers";
import { PageHeader } from "@/components/page-header";
import { PlaidConnections } from "@/components/plaid/plaid-connections";
import { PlaidLinkButton } from "@/components/plaid/plaid-link-button";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAccountReconciliations } from "@/hooks/use-account-reconciliations";
import { useAccounts } from "@/hooks/use-accounts";
import { useAllTransactions } from "@/hooks/use-transactions";
import { ACCOUNT_TYPE_LABELS, calculateAccountBalance, ledgerBalanceToStatementBalance } from "@/lib/accounts";
import { formatFinancialFreshness, latestTransactionLedgerDate } from "@/lib/financial-freshness";
import { formatMoney } from "@/lib/format-money";
import { findTransferCandidates } from "@/lib/transfer-matching";
import { cn } from "@/lib/utils";
import type { Account, AccountReconciliation } from "@/types";

function accountFacts(account: Account) {
  return [
    ACCOUNT_TYPE_LABELS[account.type],
    account.institution,
    account.lastFour ? `ending ${account.lastFour}` : null,
    account.isArchived ? "archived" : null,
  ].filter(Boolean).join(", ");
}

function ReconciledStatus({ latest }: { latest?: AccountReconciliation }) {
  if (!latest) return <span className="text-muted-foreground">Never reconciled</span>;
  if (latest.status !== "reconciled") {
    return <span className="text-destructive">Off by {formatMoney(Math.abs(latest.difference))} on {format(new Date(`${latest.statementDate}T12:00:00`), "MMM d, yyyy")}</span>;
  }
  return <>Reconciled through {format(new Date(`${latest.statementDate}T12:00:00`), "MMM d, yyyy")}</>;
}

export default function AccountsPage() {
  const { accounts, activeAccounts, loading: accountsLoading } = useAccounts();
  const { transactions, loading: transactionsLoading } = useAllTransactions({ respectAccountFilter: false });
  const { reconciliations, loading: reconciliationsLoading } = useAccountReconciliations();
  const [editing, setEditing] = useState<Account>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const loading = accountsLoading || transactionsLoading || reconciliationsLoading;

  const groups = useMemo(() => {
    const rows = accounts.map((account) => ({ account, balance: calculateAccountBalance(account, transactions) }));
    // Archived accounts keep counting toward the totals, so they stay listed.
    const rank = (account: Account) => (account.isDefault ? 0 : account.isArchived ? 2 : 1);
    rows.sort((a, b) => rank(a.account) - rank(b.account));
    const make = (label: string, total: string, liability: boolean) => {
      const members = rows.filter((row) => (row.account.classification === "liability") === liability);
      return { label, total, rows: members, sum: members.reduce((sum, row) => sum + row.balance, 0) * (liability ? -1 : 1) };
    };
    return [make("Assets", "Total assets", false), make("Debt", "Total debt", true)];
  }, [accounts, transactions]);
  const netWorth = groups[0].sum - groups[1].sum;

  const latestByAccount = useMemo(() => {
    const latest = new Map<string, AccountReconciliation>();
    for (const item of reconciliations) if (!latest.has(item.accountId)) latest.set(item.accountId, item);
    return latest;
  }, [reconciliations]);

  const candidates = useMemo(
    () => (activeAccounts.length > 1 ? findTransferCandidates(transactions, { limit: 6 }) : []),
    [activeAccounts.length, transactions],
  );
  const estimated = activeAccounts.filter((account) => account.openingBalanceEstimated);
  const hasBankBalances = accounts.some((account) => account.plaidAccountId);
  const openDialog = (account?: Account) => { setEditing(account); setDialogOpen(true); };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounts"
        meta={loading ? null : <span>{formatFinancialFreshness(latestTransactionLedgerDate(transactions))}</span>}
        actions={
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <PlaidLinkButton variant="outline" size="sm" resumeOAuth />
            <Button size="sm" onClick={() => openDialog()}>Add account</Button>
          </div>
        }
      />

      {!loading && estimated.length > 0 ? (
        <p className="border-l-2 border-warning pl-3">
          {estimated.length === 1 ? `The opening balance of ${estimated[0].name} is` : `The opening balances of ${estimated.map((account) => account.name).join(", ")} are`} estimated from imported history. Edit the account to confirm the real figure.
        </p>
      ) : null}

      {loading ? <Skeleton className="h-80" /> : accounts.length === 0 ? (
        <p className="border-y border-rule py-8 text-muted-foreground">No accounts yet. Add one, or connect your bank to import them.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-0">Account</TableHead>
              <TableHead className="hidden md:table-cell">Type</TableHead>
              <TableHead className="hidden md:table-cell">Statement check</TableHead>
              {hasBankBalances ? <TableHead className="hidden text-right lg:table-cell">Bank balance</TableHead> : null}
              <TableHead className="pr-0 text-right md:pr-2.5">Balance</TableHead>
              <TableHead className="hidden w-16 md:table-cell"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          {groups.filter((group) => group.rows.length > 0).map((group) => (
            <TableBody key={group.label}>
              <TableRow className="hover:bg-transparent">
                <th scope="colgroup" colSpan={hasBankBalances ? 6 : 5} className="pb-1.5 pt-5 text-left font-semibold">{group.label}</th>
              </TableRow>
              {group.rows.map(({ account, balance }) => {
                const shown = ledgerBalanceToStatementBalance(account, balance);
                const bank = account.institutionCurrentBalance;
                const gap = bank == null ? 0 : Math.round((bank - shown) * 100) / 100;
                const latest = latestByAccount.get(account.id);
                return (
                  <TableRow key={account.id} className={cn(account.isArchived && "text-muted-foreground")}>
                    <TableCell className="pl-0">
                      <Link href={`/accounts/${account.id}`} className="text-link inline-flex min-h-8 items-center font-medium">{account.name}</Link>
                      <span className="block text-sm text-muted-foreground md:hidden">{accountFacts(account)}</span>
                      <span className="block text-sm md:hidden"><ReconciledStatus latest={latest} /></span>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {accountFacts(account)}
                      {account.role && account.role !== "standard" && account.role !== "debt" ? <span className="block text-sm text-muted-foreground">{ACCOUNT_ROLE_LABELS[account.role]}</span> : null}
                    </TableCell>
                    <TableCell className="hidden md:table-cell"><ReconciledStatus latest={latest} /></TableCell>
                    {hasBankBalances ? (
                      <TableCell className="hidden text-right tabular-nums lg:table-cell">
                        {!account.plaidAccountId ? <span className="text-muted-foreground">Not connected</span> : bank == null ? <span className="text-muted-foreground">Not reported</span> : (
                          <>
                            {formatMoney(bank)}
                            <span className="block text-sm text-muted-foreground">
                              {gap === 0 ? "Matches" : `${formatMoney(Math.abs(gap))} ${gap > 0 ? "more" : "less"} than Ledgerly`}
                              {account.institutionBalanceUpdatedAt ? `, ${format(new Date(account.institutionBalanceUpdatedAt), "MMM d, h:mm a")}` : ""}
                            </span>
                          </>
                        )}
                      </TableCell>
                    ) : null}
                    <TableCell className="whitespace-nowrap pr-0 text-right align-top tabular-nums md:pr-2.5 md:align-middle">
                      <span className="inline-flex min-h-8 items-center">{formatMoney(shown)}</span>
                    </TableCell>
                    <TableCell className="hidden pr-0 text-right md:table-cell">
                      <button type="button" className="text-link min-h-8" aria-label={`Edit ${account.name}`} onClick={() => openDialog(account)}>Edit</button>
                    </TableCell>
                  </TableRow>
                );
              })}
              <TotalRow label={group.total} value={group.sum} bank={hasBankBalances} />
            </TableBody>
          ))}
          <TableFooter>
            <TotalRow label="Net worth" value={netWorth} bank={hasBankBalances} />
          </TableFooter>
        </Table>
      )}

      {loading ? null : <PotentialTransfers candidates={candidates} />}
      <PlaidConnections />

      <AccountDialog account={editing} open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}

/** Lines the total up under the balances whichever columns are showing. */
function TotalRow({ label, value, bank }: { label: string; value: number; bank: boolean }) {
  return (
    <TableRow className="border-t border-rule font-semibold hover:bg-transparent">
      <TableCell className="pl-0">{label}</TableCell>
      <TableCell className="hidden md:table-cell" />
      <TableCell className="hidden md:table-cell" />
      {bank ? <TableCell className="hidden lg:table-cell" /> : null}
      <TableCell className="whitespace-nowrap pr-0 text-right tabular-nums md:pr-2.5">{formatMoney(value)}</TableCell>
      <TableCell className="hidden md:table-cell" />
    </TableRow>
  );
}
