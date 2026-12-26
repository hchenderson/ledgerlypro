import { describe, expect, it } from "vitest";

import { assessBudgetAllocation, assessBudgetAllocations } from "@/lib/budget-allocation-assessment";
import type { Budget } from "@/types";

const budget = (amountMinor: number, period: Budget["period"], overrides: Partial<Budget> = {}): Budget => ({
  id: "one", categoryId: "building", amount: amountMinor / 100, amountMinor, period, year: 2026, ...overrides,
});

describe("budget allocation assessment", () => {
  it("passes budgets whose fields agree, including legacy ones", () => {
    expect(assessBudgetAllocations([
      budget(3_500_000, "yearly"),
      budget(3_500_000, "yearly", { annualAmountMinor: 3_500_000 }),
      budget(50_000, "monthly"),
      budget(50_000, "monthly", { annualAmountMinor: 600_000 }),
      budget(50_000, "monthly", { month: 3 }),
      { id: "legacy", categoryId: "building", amount: 1200, period: "yearly", year: 2025 },
    ])).toEqual([]);
  });

  it("recognizes each mark the defect leaves", () => {
    // A $35,000 yearly budget saved from the monthly view without a change.
    expect(assessBudgetAllocation(budget(291_667, "monthly", { annualAmountMinor: 3_500_000 }))).toMatchObject({ finding: "saved-as-monthly-share", possibleAnnualMinor: [3_500_000] });
    // Changed to $3,000 there: the old yearly figure stayed.
    expect(assessBudgetAllocation(budget(300_000, "monthly", { annualAmountMinor: 3_500_000 }))).toMatchObject({ finding: "contradicts-yearly-figure", possibleAnnualMinor: [3_600_000, 3_500_000] });
    // A monthly budget changed in the yearly view.
    expect(assessBudgetAllocation(budget(150_000, "yearly", { annualAmountMinor: 120_000 }))).toMatchObject({ finding: "contradicts-yearly-figure" });
    // Saved a second time from the monthly view.
    expect(assessBudgetAllocation(budget(291_667, "monthly", { annualAmountMinor: 3_500_004 }))).toMatchObject({ finding: "possible-cent-drift", possibleAnnualMinor: [3_500_004, 3_500_000] });
    expect(assessBudgetAllocation(budget(60_000, "monthly", { month: 3, annualAmountMinor: 720_000 }))).toMatchObject({ finding: "month-with-yearly-figure" });
  });
});
