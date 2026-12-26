import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format-money";
import type { BudgetPortalBudgetSummary } from "@/lib/budget-portal-types";

const COLUMNS = "md:grid md:grid-cols-[minmax(0,1fr)_8rem_8rem_9rem_4.5rem] md:items-baseline md:gap-x-4";

const money = (minor: number) => formatMoney(minor / 100);

/** "$120.00 left", or "$30.00 over" when more was spent than budgeted. */
export function remainingLabel(remainingMinor: number) {
  return remainingMinor < 0 ? `${money(-remainingMinor)} over` : `${money(remainingMinor)} left`;
}

function monthName(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));
}

function budgetNotes(budget: BudgetPortalBudgetSummary) {
  const notes: string[] = [];
  if (budget.rollupKind === "calculated") notes.push("This amount is the total of the budgets inside it.");
  if (budget.rollupKind === "parent-limit") notes.push("This amount is a limit for everything inside it.");
  if (budget.rollupKind === "additive") notes.push("This amount is added to the budgets inside it.");
  if (budget.unallocatedMinor) notes.push(`${money(budget.unallocatedMinor)} is not given to a budget inside it.`);
  if (budget.overlapsOtherAssignedBudget) notes.push("It shares spending with another budget on this page.");
  return notes;
}

function BudgetDetails({ budget }: { budget: BudgetPortalBudgetSummary }) {
  const months = budget.monthBreakdown && budget.monthBreakdown.length > 1 ? budget.monthBreakdown : [];
  const categories = budget.categoryBreakdown.length > 1 ? budget.categoryBreakdown : [];
  const notes = budgetNotes(budget);
  if (!months.length && !categories.length && !notes.length) return null;

  return (
    <details className="-mb-2 mt-1 md:col-span-full">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center text-sm text-muted-foreground md:min-h-8 [&::-webkit-details-marker]:hidden">
        <span className="text-link">Details<span className="sr-only"> for {budget.name}</span></span>
      </summary>
      <div className="space-y-5 pb-3 md:max-w-2xl">
        {notes.length ? <p className="text-sm text-muted-foreground">{notes.join(" ")}</p> : null}
        {categories.length ? (
          <table className="w-full text-sm tabular-nums">
            <thead className="text-muted-foreground">
              <tr className="border-b border-rule"><th className="py-1.5 text-left font-normal">Category</th><th className="py-1.5 text-right font-normal">Spent</th></tr>
            </thead>
            <tbody>
              {categories.map((line) => (
                <tr key={`${line.categoryId}:${line.name}`} className="border-b">
                  <td className="py-1.5 pr-4">{line.name}</td>
                  <td className="py-1.5 text-right">{money(line.spendingMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {months.length ? (
          <table className="w-full text-sm tabular-nums">
            <thead className="text-muted-foreground">
              <tr className="border-b border-rule"><th className="py-1.5 text-left font-normal">Month</th><th className="py-1.5 text-right font-normal">Budgeted</th><th className="py-1.5 text-right font-normal">Spent</th></tr>
            </thead>
            <tbody>
              {months.map((month) => (
                <tr key={month.month} className="border-b">
                  <td className="py-1.5 pr-4">{monthName(month.month)}</td>
                  <td className="py-1.5 text-right">{money(month.budgetedMinor)}</td>
                  <td className="py-1.5 text-right">{money(month.spendingMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </details>
  );
}

/** What a leader may see: one row per budget, never added together because they can overlap. */
export function AssignedBudgetList({ budgets, periodLabel }: { budgets: BudgetPortalBudgetSummary[]; periodLabel?: string }) {
  // By full path, so a budget sits directly above the ones inside it.
  const ordered = [...budgets].sort((left, right) => left.name.localeCompare(right.name, "en-US", { numeric: true }));
  return (
    <div className="border-t border-rule tabular-nums">
      <div className={cn("hidden border-b border-rule py-2 text-sm text-muted-foreground", COLUMNS)} aria-hidden="true">
        <span>Budget</span>
        <span className="text-right">Budgeted</span>
        <span className="text-right">Spent</span>
        <span className="text-right">Remaining</span>
        <span className="text-right">Used</span>
      </div>
      <ul>
        {ordered.map((budget) => {
          const used = budget.percentageUsed;
          return (
            <li key={budget.id} className={cn("border-b py-3", COLUMNS)}>
              <div className="flex items-baseline justify-between gap-4 md:block">
                <h2 className="min-w-0 break-words font-semibold">{budget.name}</h2>
                <span className={cn("shrink-0 text-lg font-semibold md:hidden", budget.overBudget && "text-destructive")}>
                  {remainingLabel(budget.remainingMinor)}
                </span>
              </div>
              <p className="mt-0.5 flex justify-between gap-4 text-sm text-muted-foreground md:hidden">
                <span>{money(budget.spendingMinor)} spent of {money(budget.budgetedMinor)}</span>
                <span>{used === null ? "No amount set" : `${used.toFixed(0)}%`}</span>
              </p>
              <span className="mt-2 block h-1.5 w-full bg-rule/40 md:hidden" aria-hidden="true">
                <span
                  className={cn("block h-full", budget.overBudget ? "bg-destructive" : "bg-primary")}
                  style={{ width: `${Math.max(0, Math.min(used ?? 0, 100))}%` }}
                />
              </span>
              <span className="hidden text-right md:block"><span className="sr-only">Budgeted </span>{money(budget.budgetedMinor)}</span>
              <span className="hidden text-right md:block"><span className="sr-only">Spent </span>{money(budget.spendingMinor)}</span>
              <span className={cn("hidden text-right font-semibold md:block", budget.overBudget && "text-destructive")}>{remainingLabel(budget.remainingMinor)}</span>
              <span className="hidden text-right md:block">{used === null ? "–" : `${used.toFixed(0)}%`}<span className="sr-only"> used</span></span>
              {budget.periodLabel !== periodLabel ? <p className="mt-1 text-sm text-muted-foreground md:col-span-full">{budget.periodLabel}</p> : null}
              {budget.overallocatedMinor ? (
                <p className="mt-1 text-sm text-warning md:col-span-full">The budgets inside this one add up to {money(budget.overallocatedMinor)} more than it.</p>
              ) : null}
              <BudgetDetails budget={budget} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
