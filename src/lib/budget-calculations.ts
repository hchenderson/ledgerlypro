import { minorToMajor, moneyMinor } from "@/lib/money";
import type { Budget } from "@/types";

export type BudgetViewBasis = "monthly" | "yearly";

export type BudgetViewAllocation = {
  budget: Budget;
  amountMinor: number;
  sourceBudgetIds: string[];
  conflict: boolean;
};

/**
 * Split an annual amount into twelve deterministic monthly cent allocations.
 * Remainder cents are assigned to the earliest months, so the result always
 * sums exactly to the authoritative annual amount.
 */
export function distributeAnnualMinor(annualMinor: number): number[] {
  if (!Number.isSafeInteger(annualMinor) || annualMinor < 0) {
    throw new Error("Annual budget amounts must be non-negative integer cents.");
  }
  const base = Math.floor(annualMinor / 12);
  const remainder = annualMinor % 12;
  return Array.from({ length: 12 }, (_, index) => base + (index < remainder ? 1 : 0));
}

export function budgetAnnualMinor(budget: Budget): number {
  // A budget for one month is its whole year, whatever else was stored with it.
  if (budget.period === "monthly" && budget.month !== undefined) return moneyMinor(budget);
  if (budget.annualAmountMinor !== undefined) return budget.annualAmountMinor;
  if (budget.period === "yearly") return moneyMinor(budget);
  if (budget.month !== undefined) return moneyMinor(budget);
  return moneyMinor(budget) * 12;
}

export function budgetMonthlyMinor(budget: Budget, month: number): number {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("Budget month must be between 1 and 12.");
  }
  if (budget.period === "yearly") {
    return distributeAnnualMinor(budgetAnnualMinor(budget))[month - 1];
  }
  if (budget.month !== undefined && budget.month !== month) return 0;
  const amount = moneyMinor(budget);
  if (budget.month !== undefined) return amount;
  // A yearly allocation kept as monthly: share its cents so the months add up to the year.
  const annual = budgetAnnualMinor(budget);
  if (annual !== amount * 12) {
    const months = distributeAnnualMinor(annual);
    if (months.includes(amount)) return months[month - 1];
  }
  return amount;
}

export function budgetViewMinor(
  budget: Budget,
  basis: BudgetViewBasis,
  month: number,
): number {
  return basis === "yearly" ? budgetAnnualMinor(budget) : budgetMonthlyMinor(budget, month);
}

/**
 * Resolves overlapping records for one category/year without double counting.
 * Month-specific records are authoritative for the selected month/year. When
 * both annual and recurring monthly records exist, the explicit annual record
 * wins; the conflict is surfaced to the caller.
 */
export function aggregateBudgetsForView(
  budgets: Budget[],
  basis: BudgetViewBasis,
  month: number,
): BudgetViewAllocation[] {
  const groups = new Map<string, Budget[]>();
  for (const budget of budgets) {
    const key = `${budget.categoryId}|${budget.year}`;
    const current = groups.get(key) ?? [];
    current.push(budget);
    groups.set(key, current);
  }

  return [...groups.values()].flatMap((group) => {
    const allMonthSpecific = group.filter((budget) => budget.period === "monthly" && budget.month !== undefined);
    const monthSpecific = allMonthSpecific.filter((budget) => budget.month === month);
    const yearly = group.filter((budget) => budget.period === "yearly");
    const recurringMonthly = group.filter((budget) => budget.period === "monthly" && budget.month === undefined);
    const selected = basis === "yearly" && allMonthSpecific.length > 0
      ? allMonthSpecific
      : monthSpecific.length > 0
        ? monthSpecific
      : yearly.length > 0
        ? yearly
        : recurringMonthly;
    if (selected.length === 0) return [];
    const amountMinor = basis === "yearly" && allMonthSpecific.length > 0
      ? selected.reduce((sum, budget) => sum + budgetAnnualMinor(budget), 0)
      : selected.reduce((sum, budget) => sum + budgetViewMinor(budget, basis, month), 0);
    const allStructures = [allMonthSpecific, yearly, recurringMonthly].filter((items) => items.length > 0);
    const conflict = allStructures.length > 1 || selected.length > 1;
    const representative = selected[0];
    return [{
      budget: {
        ...representative,
        amount: minorToMajor(amountMinor),
        amountMinor,
        period: basis,
        ...(basis === "monthly" ? { month } : { month: undefined }),
      },
      amountMinor,
      sourceBudgetIds: selected.map((budget) => budget.id),
      conflict,
    }];
  });
}

export function canonicalBudgetAllocationFields(
  amountMinor: number,
  period: Budget["period"],
  month?: number,
  annualAmountMinor?: number,
) {
  const annual = month !== undefined
    ? undefined
    : annualAmountMinor ?? (period === "yearly" ? amountMinor : amountMinor * 12);
  return {
    amountMinor,
    amount: minorToMajor(amountMinor),
    currency: "USD" as const,
    ...(annual === undefined ? {} : { annualAmountMinor: annual }),
  };
}

export function convertBudgetBasisMinor(
  amountMinor: number,
  from: BudgetViewBasis,
  to: BudgetViewBasis,
  annualAnchorMinor?: number,
): { amountMinor: number; annualAmountMinor: number } {
  const annual = annualAnchorMinor ?? (from === "yearly" ? amountMinor : amountMinor * 12);
  if (to === "yearly") return { amountMinor: annual, annualAmountMinor: annual };
  return {
    amountMinor: distributeAnnualMinor(annual)[0],
    annualAmountMinor: annual,
  };
}

/** A budget being edited. `annualMinor` is the allocation; `amountMinor` only shows it for the period. */
export type BudgetDraft = {
  saved?: Budget;
  amountMinor: number;
  period: BudgetViewBasis;
  annualMinor: number;
};

export function startBudgetDraft(saved: Budget): BudgetDraft {
  return { saved, amountMinor: moneyMinor(saved), period: saved.period, annualMinor: budgetAnnualMinor(saved) };
}

const isOneMonth = (budget?: Budget) => budget?.period === "monthly" && budget.month !== undefined;

/** Typing an amount is the only thing that changes the allocation. */
export function typeBudgetDraftAmount(draft: BudgetDraft, amountMinor: number): BudgetDraft {
  const { saved } = draft;
  if (saved && draft.period === saved.period && amountMinor === moneyMinor(saved)
    && convertBudgetBasisMinor(0, "yearly", saved.period, budgetAnnualMinor(saved)).amountMinor === amountMinor) {
    return startBudgetDraft(saved);
  }
  const annualMinor = draft.period === "yearly" || isOneMonth(draft.saved) ? amountMinor : amountMinor * 12;
  return { ...draft, amountMinor, annualMinor };
}

/** Switching the period shows the same allocation another way, so any number of switches is lossless. */
export function switchBudgetDraftPeriod(draft: BudgetDraft, period: BudgetViewBasis): BudgetDraft {
  if (period === draft.period) return draft;
  const { saved, annualMinor } = draft;
  if (saved && period === saved.period && annualMinor === budgetAnnualMinor(saved)) {
    return { ...draft, period, amountMinor: moneyMinor(saved) };
  }
  if (isOneMonth(saved)) return { ...draft, period, amountMinor: annualMinor };
  return { ...draft, period, amountMinor: convertBudgetBasisMinor(draft.amountMinor, draft.period, period, annualMinor).amountMinor };
}

/**
 * The money fields to save for an edited budget, or null when neither the
 * amount nor the period changed. The annual figure is kept only when the amount
 * really is that allocation shown for the period; otherwise the amount wins.
 */
export function budgetUpdateMoneyFields(
  current: Budget,
  next: { amountMinor: number; period: BudgetViewBasis; month?: number; annualAmountMinor?: number },
) {
  if (next.period === current.period && next.month === current.month && next.amountMinor === moneyMinor(current)
    && (next.annualAmountMinor === undefined || next.annualAmountMinor === budgetAnnualMinor(current))) {
    return null;
  }
  const month = next.period === "yearly" ? undefined : next.month;
  const shows = (annual: number) => next.period === "yearly"
    ? annual === next.amountMinor
    : distributeAnnualMinor(annual)[0] === next.amountMinor;
  const candidates = [next.annualAmountMinor, next.period === current.period ? undefined : budgetAnnualMinor(current)];
  const annual = candidates.find((value) => value !== undefined && shows(value));
  return canonicalBudgetAllocationFields(next.amountMinor, next.period, month, annual);
}
