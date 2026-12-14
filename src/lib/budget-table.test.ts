import { describe, expect, it } from "vitest";
import { buildBudgetTableRows, defaultExpandedCategoryIds, filterBudgetTableRows, visibleBudgetTableRows } from "@/lib/budget-table";

const rows = buildBudgetTableRows([
  { id: "building", categoryId: "building", categoryName: "01 Building", categoryType: "expense", amount: 35000, amountMinor: 3500000, effectiveAllocationMinor: 3500000, remaining: 35000, spent: 0, progress: 0, year: 2026, period: "yearly", depth: 0, parentCategoryId: null, sourceBudgetIds: ["b1"], rollupKind: "parent-limit", totalSpendingMinor: 0, remainingMinor: 3500000 } as never,
  { id: "general", categoryId: "general", categoryName: "01 Building > General", categoryType: "expense", amount: 23000, amountMinor: 2300000, effectiveAllocationMinor: 2300000, remaining: 23000, spent: 0, progress: 0, year: 2026, period: "yearly", depth: 1, parentCategoryId: "building", sourceBudgetIds: ["b2"], rollupKind: "parent-limit", totalSpendingMinor: 0, remainingMinor: 2300000 } as never,
  { id: "supplies", categoryId: "supplies", categoryName: "01 Building > General > General Supplies", categoryType: "expense", amount: 1500, amountMinor: 150000, effectiveAllocationMinor: 150000, remaining: 1500, spent: 0, progress: 0, year: 2026, period: "yearly", depth: 2, parentCategoryId: "general", sourceBudgetIds: ["b3"], rollupKind: "explicit", totalSpendingMinor: 0, remainingMinor: 150000 } as never,
] );

describe("budget table hierarchy", () => {
  it("shows leaf-first context and collapsed roots by default", () => {
    expect(rows[2].leafName).toBe("General Supplies");
    expect(rows[2].contextLabel).toContain("General");
    expect([...defaultExpandedCategoryIds(rows)]).toEqual(["building"]);
    expect(visibleBudgetTableRows(rows, new Set(["building", "general"])).map((row) => row.categoryId)).toEqual(["building", "general", "supplies"]);
  });

  it("keeps ancestor context when a nested search matches", () => {
    const filtered = filterBudgetTableRows(rows, "supplies", "all");
    expect(filtered.map((row) => row.categoryId)).toEqual(["building", "general", "supplies"]);
  });
});
