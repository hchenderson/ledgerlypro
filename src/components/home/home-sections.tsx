"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { useAccounts } from "@/hooks/use-accounts";
import type { BudgetTableRow } from "@/lib/budget-table";
import { isTransactionReviewable } from "@/lib/categorization";
import { formatMoney, formatMoneyChange, formatWholeMoney } from "@/lib/format-money";
import type {
  AttentionItem,
  CashPosition,
  MonthComparison,
  PeriodTotals,
  UnbudgetedSpending,
} from "@/lib/home-summary";
import { transactionDateToDate } from "@/lib/ledger-date";
import { minorToMajor } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Transaction } from "@/types";

const cell = "py-[var(--row-y)]";
const head = "pb-1.5 text-right text-sm font-medium text-muted-foreground first:text-left";

export function Section({
  title,
  aside,
  children,
  className,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = `home-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section aria-labelledby={id} className={cn("min-w-0", className)}>
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <h2 id={id} className="text-base font-semibold">{title}</h2>
        {aside ? <div className="shrink-0 text-[0.9375rem] text-muted-foreground">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function CashSection({ cash, scope }: { cash: CashPosition; scope: string | null }) {
  return (
    <div data-testid="posted-cash" data-value={cash.afterCards}>
      <Section title="Cash on hand" aside={scope}>
        <p className="text-[2rem] font-semibold leading-tight tabular-nums">{formatMoney(cash.cashOnHand)}</p>
        <table className="mt-3 w-full text-[length:var(--table-text)]">
          <caption className="sr-only">Balance of each account</caption>
          <tbody>
            {cash.accounts.map((account) => (
              <tr key={account.id} className="border-b last:border-b-0">
                <th scope="row" className={cn(cell, "pr-3 text-left font-normal")}>
                  <Link href={`/accounts/${account.id}`} className="text-link">{account.name}</Link>
                </th>
                <td className={cn(cell, "whitespace-nowrap text-right")}>{formatMoney(account.balance)}</td>
              </tr>
            ))}
            {cash.unassigned !== 0 ? (
              <tr>
                <th scope="row" className={cn(cell, "pr-3 text-left font-normal text-warning")}>
                  Entries without an account
                </th>
                <td className={cn(cell, "whitespace-nowrap text-right")}>{formatMoney(cash.unassigned)}</td>
              </tr>
            ) : null}
          </tbody>
          {cash.hasLiabilities ? (
            <tfoot>
              <tr className="border-t border-foreground font-semibold">
                <th scope="row" className={cn(cell, "pr-3 text-left font-semibold")}>After credit cards</th>
                <td className={cn(cell, "whitespace-nowrap text-right")}>{formatMoney(cash.afterCards)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </Section>
    </div>
  );
}

export function MonthSection({
  month,
  year,
  yearTotals,
  savingsRate,
}: {
  month: MonthComparison | null;
  year: number;
  yearTotals: PeriodTotals | null;
  savingsRate: number | null;
}) {
  const rows = [
    ["Income", "income"],
    ["Expenses", "expenses"],
    ["Net", "net"],
  ] as const;
  return (
    <Section title={month?.title ?? `${year} so far`}>
      <table className="w-full text-[length:var(--table-text)]">
        <thead>
          <tr className="border-b border-rule">
            <th className={head}><span className="sr-only">Measure</span></th>
            {month ? (
              <>
                <th className={cn(head, "pl-2")}>{month.currentLabel}</th>
                <th className={cn(head, "pl-2")}>{month.previousLabel}</th>
                <th className={cn(head, "pl-2")}>Change</th>
              </>
            ) : null}
            {yearTotals ? <th className={cn(head, "pl-2", month && "hidden sm:table-cell")}>{year} to date</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, key]) => (
            <tr key={key} className={cn(key === "net" ? "font-semibold" : "border-b")}>
              <th scope="row" className={cn(cell, "text-left", key === "net" ? "font-semibold" : "font-normal")}>{label}</th>
              {month ? (
                <>
                  <td className={cn(cell, "pl-2 text-right")}>{formatWholeMoney(month.current[key])}</td>
                  <td className={cn(cell, "pl-2 text-right text-muted-foreground")}>{formatWholeMoney(month.previous[key])}</td>
                  <td className={cn(cell, "pl-2 text-right")}>{formatMoneyChange(month.current[key] - month.previous[key])}</td>
                </>
              ) : null}
              {yearTotals ? (
                <td className={cn(cell, "pl-2 text-right", month && "hidden sm:table-cell")}>{formatWholeMoney(yearTotals[key])}</td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {month && yearTotals ? (
        <p className="mt-2 text-[0.9375rem] sm:hidden">
          {year} to date: {formatWholeMoney(yearTotals.income)} in, {formatWholeMoney(yearTotals.expenses)} out, {formatWholeMoney(yearTotals.net)} net.
        </p>
      ) : null}
      {month?.note ? <p className="mt-2 text-[0.9375rem] text-muted-foreground">{month.note}</p> : null}
      {savingsRate !== null ? (
        <p className="mt-1 text-[0.9375rem] text-muted-foreground">
          {savingsRate >= 0
            ? `${savingsRate.toFixed(0)}% of ${year} income is unspent.`
            : `${year} spending is ${Math.abs(savingsRate).toFixed(0)}% more than income.`}
        </p>
      ) : null}
    </Section>
  );
}

const ATTENTION_PREVIEW = 8;

export function AttentionSection({ items }: { items: AttentionItem[] }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? items : items.slice(0, ATTENTION_PREVIEW);
  return (
    <Section
      title="Needs attention"
      aside={items.length > 0 ? `${items.length} item${items.length === 1 ? "" : "s"}` : null}
    >
      {items.length === 0 ? (
        <p className="text-[0.9375rem] text-muted-foreground">Nothing is waiting on you.</p>
      ) : (
        <ul className="border-t">
          {shown.map((item) => (
            <li key={item.id} className="border-b last:border-b-0">
              <Link
                href={item.href}
                className="-mx-2 flex items-center gap-3 rounded-sm px-2 py-[var(--row-y)] text-[length:var(--table-text)] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
                  <span className="font-medium">{item.title}</span>
                  {item.detail ? <span className="text-sm text-muted-foreground">{item.detail}</span> : null}
                </span>
                {item.amount !== null ? <span className="tabular-nums">{formatWholeMoney(item.amount)}</span> : null}
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {items.length > ATTENTION_PREVIEW ? (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className="text-link mt-2 min-h-11 text-[0.9375rem] md:min-h-0"
        >
          {showAll ? "Show fewer" : `Show all ${items.length}`}
        </button>
      ) : null}
    </Section>
  );
}

function Meter({ percent }: { percent: number }) {
  return (
    <span className="block h-1.5 w-full bg-border" aria-hidden="true">
      <span
        className={cn("block h-full", percent > 100 ? "bg-destructive" : "bg-primary")}
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </span>
  );
}

export function BudgetSection({
  title,
  rows,
  unbudgeted = [],
  showTotal = false,
}: {
  title: string;
  rows: BudgetTableRow[];
  unbudgeted?: UnbudgetedSpending[];
  showTotal?: boolean;
}) {
  const allocated = rows.reduce((sum, row) => sum + row.effectiveAllocationMinor, 0);
  const remaining = rows.reduce((sum, row) => sum + row.remainingMinor, 0);
  const line = (key: string, name: string, remainingMinor: number, allocationMinor: number, total = false) => {
    const percent = allocationMinor > 0 ? ((allocationMinor - remainingMinor) / allocationMinor) * 100 : 0;
    return (
      <tr key={key} className={cn(total ? "border-t border-foreground font-semibold" : "border-b last:border-b-0")}>
        <th scope="row" className={cn(cell, "pr-3 text-left", total ? "font-semibold" : "font-normal")}>{name}</th>
        <td className={cn(cell, "whitespace-nowrap text-right", remainingMinor < 0 && "text-destructive")}>
          {remainingMinor < 0
            ? `${formatWholeMoney(minorToMajor(-remainingMinor))} over`
            : formatWholeMoney(minorToMajor(remainingMinor))}
        </td>
        <td className={cn(cell, "w-20 pl-4 sm:w-28")}><Meter percent={percent} /></td>
        <td className={cn(cell, "w-14 pl-2 text-right")}>{percent.toFixed(0)}%</td>
      </tr>
    );
  };

  return (
    <Section title={title} aside={<Link href="/budgets" className="text-link text-foreground">Open budgets</Link>}>
      {rows.length === 0 && unbudgeted.length === 0 ? (
        <p className="text-[0.9375rem] text-muted-foreground">No budgets are set for this year.</p>
      ) : (
        <table className="w-full text-[length:var(--table-text)]">
          <thead>
            <tr className="border-b border-rule">
              <th className={head}>Category</th>
              <th className={head}>Remaining</th>
              <th className={head} colSpan={2}>Used</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => line(row.categoryId, row.leafName, row.remainingMinor, row.effectiveAllocationMinor))}
            {unbudgeted.map((category) => (
              <tr key={category.categoryId} className="border-b last:border-b-0">
                <th scope="row" className={cn(cell, "pr-3 text-left font-normal")}>{category.name}</th>
                <td className={cn(cell, "whitespace-nowrap text-right text-warning")}>No budget</td>
                <td className={cn(cell, "whitespace-nowrap pl-4 text-right")} colSpan={2}>{formatWholeMoney(category.amount)} spent</td>
              </tr>
            ))}
          </tbody>
          {showTotal && rows.length > 0 ? <tfoot>{line("total", "Total budgeted", remaining, allocated, true)}</tfoot> : null}
        </table>
      )}
    </Section>
  );
}

export function LatestTransactions({ transactions }: { transactions: Transaction[] }) {
  const { getAccountName } = useAccounts();
  return (
    <Section
      title="Latest transactions"
      aside={<Link href="/transactions" className="text-link text-foreground">All transactions</Link>}
    >
      {transactions.length === 0 ? (
        <p className="text-[0.9375rem] text-muted-foreground">No transactions are posted yet.</p>
      ) : (
        <table className="w-full table-fixed text-[length:var(--table-text)]">
          <thead>
            <tr className="border-b border-rule">
              <th className={cn(head, "w-16")}>Date</th>
              <th className={cn(head, "text-left")}>Description</th>
              <th className={cn(head, "hidden w-[26%] text-left md:table-cell")}>Category</th>
              <th className={cn(head, "hidden w-[20%] text-left lg:table-cell")}>Account</th>
              <th className={cn(head, "w-28")}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {transactions.map((transaction) => {
              const incoming =
                transaction.type === "income" ||
                (transaction.type === "transfer" && transaction.transferDirection === "in");
              const needsCategory = isTransactionReviewable(transaction);
              const category = needsCategory
                ? "Needs a category"
                : transaction.allocations?.length
                  ? `Split ${transaction.allocations.length} ways`
                  : transaction.category;
              return (
                <tr key={transaction.id} className="border-b last:border-b-0">
                  <td className={cn(cell, "whitespace-nowrap align-top text-muted-foreground")}>
                    {transactionDateToDate(transaction).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                  </td>
                  <td className={cn(cell, "pr-3 align-top")}>
                    <span className="block truncate">{transaction.description}</span>
                    <span className={cn("block truncate text-sm md:hidden", needsCategory ? "text-warning" : "text-muted-foreground")}>{category}</span>
                  </td>
                  <td className={cn(cell, "hidden truncate pr-3 align-top md:table-cell", needsCategory ? "text-warning" : "text-muted-foreground")}>{category}</td>
                  <td className={cn(cell, "hidden truncate pr-3 align-top text-muted-foreground lg:table-cell")}>{getAccountName(transaction.accountId)}</td>
                  <td className={cn(cell, "whitespace-nowrap text-right align-top", incoming && "text-positive")}>
                    {incoming ? "+" : "−"}{formatMoney(Math.abs(transaction.amount))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Section>
  );
}
