import { describe, expect, it } from "vitest";
import { chunkBudgetIds, deletionConfirmationPhrase, deletionTargetBudgets, sameBudgetIdSet } from "@/lib/budget-deletion";

const budgets = [
  { id: "a", year: 2026 } as never,
  { id: "b", year: 2027 } as never,
  { id: "c", year: 2026 } as never,
];

describe("budget deletion safety", () => {
  it("scopes selected and year deletion without touching other years", () => {
    expect(deletionTargetBudgets(budgets, "selected", ["c"]).map((budget) => budget.id)).toEqual(["c"]);
    expect(deletionTargetBudgets(budgets, "year", [], 2026).map((budget) => budget.id)).toEqual(["a", "c"]);
  });
  it("requires explicit phrases and bounded chunks", () => {
    expect(deletionConfirmationPhrase("all")).toBe("DELETE ALL BUDGETS");
    expect(deletionConfirmationPhrase("year", 2026)).toBe("DELETE BUDGETS FOR 2026");
    expect(chunkBudgetIds(Array.from({ length: 801 }, (_, index) => String(index))).map((chunk) => chunk.length)).toEqual([400, 400, 1]);
    expect(sameBudgetIdSet(["a", "b"], ["b", "a"])).toBe(true);
  });
});
