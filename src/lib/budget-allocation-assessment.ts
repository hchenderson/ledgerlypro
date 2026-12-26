import { distributeAnnualMinor } from "@/lib/budget-calculations";
import { moneyMinor } from "@/lib/money";
import type { Budget } from "@/types";

/**
 * Finds saved budgets that carry the marks of the period editing defect, where
 * the Budgets page saved the amount converted for the view instead of the
 * budget's own amount. Reads only; it proposes nothing and changes nothing.
 */
export type BudgetAllocationFinding =
  /** The amount and the yearly figure cannot both be right. */
  | "contradicts-yearly-figure"
  /** A yearly budget rewritten as a monthly share: right for the year, up to 11 cents off by month. */
  | "saved-as-monthly-share"
  /** Twelve times the amount misses a whole-dollar year by a few cents, as a second save would leave it. */
  | "possible-cent-drift"
  /** One month's budget that also stores a different yearly figure. */
  | "month-with-yearly-figure";

export type AssessedBudget = {
  budget: Budget;
  finding: BudgetAllocationFinding;
  /** Yearly totals the stored fields could mean, in cents. Which one was intended needs a person. */
  possibleAnnualMinor: number[];
};

export function assessBudgetAllocation(budget: Budget): AssessedBudget | null {
  const amount = moneyMinor(budget);
  const annual = budget.annualAmountMinor;
  const found = (finding: BudgetAllocationFinding, ...values: number[]): AssessedBudget => ({
    budget, finding, possibleAnnualMinor: [...new Set(values)],
  });

  if (budget.period === "yearly") {
    return annual === undefined || annual === amount ? null : found("contradicts-yearly-figure", amount, annual);
  }
  if (budget.month !== undefined) {
    return annual === undefined || annual === amount ? null : found("month-with-yearly-figure", amount, annual);
  }
  const implied = amount * 12;
  if (annual !== undefined && annual !== implied) {
    return distributeAnnualMinor(annual).includes(amount)
      ? found("saved-as-monthly-share", annual)
      : found("contradicts-yearly-figure", implied, annual);
  }
  const wholeDollars = Math.round(implied / 100) * 100;
  return implied !== wholeDollars && distributeAnnualMinor(wholeDollars).includes(amount)
    ? found("possible-cent-drift", implied, wholeDollars)
    : null;
}

export function assessBudgetAllocations(budgets: Budget[]): AssessedBudget[] {
  return budgets.flatMap((budget) => assessBudgetAllocation(budget) ?? []);
}
