import { describe, expect, it } from "vitest";

import {
  aggregateBudgetsForView,
  budgetAnnualMinor,
  budgetMonthlyMinor,
  convertBudgetBasisMinor,
  distributeAnnualMinor,
} from "@/lib/budget-calculations";
import type { Budget } from "@/types";

const yearly = (amountMinor: number): Budget => ({
  id: "yearly",
  categoryId: "supplies",
  amount: amountMinor / 100,
  amountMinor,
  annualAmountMinor: amountMinor,
  period: "yearly",
  year: 2027,
});

describe("unified budget allocations", () => {
  it("converts monthly and yearly representations without floating point math", () => {
    const monthly: Budget = { id: "monthly", categoryId: "supplies", amount: 500, amountMinor: 50000, period: "monthly", year: 2027 };
    expect(budgetAnnualMinor(monthly)).toBe(600000);
    expect(budgetMonthlyMinor(yearly(1_200_000), 6)).toBe(100000);
    expect(convertBudgetBasisMinor(50000, "monthly", "yearly")).toEqual({ amountMinor: 600000, annualAmountMinor: 600000 });
    expect(convertBudgetBasisMinor(600000, "yearly", "monthly")).toEqual({ amountMinor: 50000, annualAmountMinor: 600000 });
  });

  it("distributes annual remainder cents and reconciles exactly", () => {
    const allocations = distributeAnnualMinor(10_000_00);
    expect(allocations.filter((amount) => amount === 83_334)).toHaveLength(4);
    expect(allocations.filter((amount) => amount === 83_333)).toHaveLength(8);
    expect(allocations.reduce((sum, amount) => sum + amount, 0)).toBe(1_000_000);
  });

  it("sums independent month-specific allocations for yearly views", () => {
    const budgets = [500, 600, 700].map((amount, index) => ({
      id: `month-${index + 1}`,
      categoryId: "supplies",
      amount,
      amountMinor: amount * 100,
      period: "monthly" as const,
      month: index + 1,
      year: 2027,
    }));
    expect(aggregateBudgetsForView(budgets, "yearly", 3)[0].amountMinor).toBe(180000);
    expect(aggregateBudgetsForView(budgets, "monthly", 2)[0].amountMinor).toBe(60000);
  });

  it("uses explicit annual records instead of double-counting overlapping recurring records", () => {
    const budgets: Budget[] = [
      { id: "monthly", categoryId: "supplies", amount: 500, amountMinor: 50000, period: "monthly", year: 2027 },
      yearly(1_200_000),
    ];
    const view = aggregateBudgetsForView(budgets, "yearly", 1)[0];
    expect(view.amountMinor).toBe(1_200_000);
    expect(view.conflict).toBe(true);
    expect(view.sourceBudgetIds).toEqual(["yearly"]);
  });
});

