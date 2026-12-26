import { describe, expect, it } from "vitest";

import {
  aggregateBudgetsForView,
  budgetAnnualMinor,
  budgetMonthlyMinor,
  budgetUpdateMoneyFields,
  convertBudgetBasisMinor,
  distributeAnnualMinor,
  startBudgetDraft,
  switchBudgetDraftPeriod,
  typeBudgetDraftAmount,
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

describe("editing a saved budget", () => {
  const monthly = (amountMinor: number, overrides: Partial<Budget> = {}): Budget => ({
    id: "monthly", categoryId: "supplies", amount: amountMinor / 100, amountMinor, annualAmountMinor: amountMinor * 12, period: "monthly", year: 2027, ...overrides,
  });
  const save = (current: Budget, draft: ReturnType<typeof startBudgetDraft>) => budgetUpdateMoneyFields(current, {
    amountMinor: draft.amountMinor,
    period: draft.period,
    month: draft.period === "yearly" ? undefined : current.month,
    annualAmountMinor: draft.annualMinor,
  });
  const applied = (current: Budget, draft: ReturnType<typeof startBudgetDraft>): Budget => ({ ...current, ...save(current, draft), period: draft.period });

  it("changes nothing after any number of period switches", () => {
    for (const cents of [1, 11, 1_999, 33_333, 83_334, 1_000_000, 3_500_001, 99_999_999_999]) {
      for (const saved of [yearly(cents), monthly(cents), monthly(cents, { month: 3, annualAmountMinor: undefined })]) {
        let draft = startBudgetDraft(saved);
        for (let index = 0; index < 50; index += 1) draft = switchBudgetDraftPeriod(draft, draft.period === "yearly" ? "monthly" : "yearly");
        expect(draft).toEqual(startBudgetDraft(saved));
        expect(save(saved, draft)).toBeNull();
      }
    }
  });

  it("keeps the exact yearly allocation through repeated switching and saving", () => {
    let budget = yearly(1_000_000);
    for (let index = 0; index < 24; index += 1) {
      budget = applied(budget, switchBudgetDraftPeriod(startBudgetDraft(budget), budget.period === "yearly" ? "monthly" : "yearly"));
      expect(budgetAnnualMinor(budget)).toBe(1_000_000);
      // Saving again without a change must not turn 833.34 a month into 10,000.08 a year.
      expect(save(budget, startBudgetDraft(budget))).toBeNull();
    }
    expect(budget.amountMinor).toBe(1_000_000);
  });

  it("uses the new amount when the amount and the period both change", () => {
    const saved = monthly(10_000);
    const draft = switchBudgetDraftPeriod(typeBudgetDraftAmount(startBudgetDraft(saved), 20_000), "yearly");
    expect(save(saved, draft)).toMatchObject({ amountMinor: 240_000, annualAmountMinor: 240_000 });
    const typedAfter = typeBudgetDraftAmount(switchBudgetDraftPeriod(startBudgetDraft(yearly(3_500_000)), "monthly"), 300_000);
    expect(save(yearly(3_500_000), typedAfter)).toMatchObject({ amountMinor: 300_000, annualAmountMinor: 3_600_000 });
  });

  it("does not keep a stale yearly figure that contradicts the amount", () => {
    expect(budgetUpdateMoneyFields(yearly(3_500_000), { amountMinor: 300_000, period: "monthly" })).toMatchObject({ annualAmountMinor: 3_600_000 });
    expect(budgetUpdateMoneyFields(yearly(3_500_000), { amountMinor: 300_000, period: "monthly", annualAmountMinor: 3_500_000 })).toMatchObject({ annualAmountMinor: 3_600_000 });
  });

  it("adds twelve months up to the exact year when a yearly budget is kept as monthly", () => {
    const kept = monthly(291_667, { annualAmountMinor: 3_500_000 });
    const months = Array.from({ length: 12 }, (_, index) => budgetMonthlyMinor(kept, index + 1));
    expect(months.reduce((sum, value) => sum + value, 0)).toBe(3_500_000);
    expect(budgetMonthlyMinor(monthly(300_000), 7)).toBe(300_000);
  });

  it("treats one month's budget as its whole year", () => {
    const march = monthly(50_000, { month: 3, annualAmountMinor: 600_000 });
    expect(budgetAnnualMinor(march)).toBe(50_000);
    const money = save(march, typeBudgetDraftAmount(startBudgetDraft(march), 60_000));
    expect(money).toMatchObject({ amountMinor: 60_000 });
    expect(money).not.toHaveProperty("annualAmountMinor");
  });
});
