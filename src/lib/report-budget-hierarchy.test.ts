import { describe, expect, it } from "vitest";

import { buildHierarchicalReportBudgetRows } from "./report-analytics";

describe("hierarchical Budget vs. Actual display rows", () => {
  it("creates calculated ancestors without adding them to the consolidated total", () => {
    const rows = buildHierarchicalReportBudgetRows([
      { budgetId: "electricity", categoryName: "Building > Utilities > Electricity", budget: 6500, actual: 500, subtreeActual: 500, remaining: 6000, percentUsed: 7.69, projected: 500 },
      { budgetId: "water", categoryName: "Building > Utilities > Water", budget: 1000, actual: 100, subtreeActual: 100, remaining: 900, percentUsed: 10, projected: 100 },
      { budgetId: "building", categoryName: "Building", budget: 12000, actual: 600, subtreeActual: 600, remaining: 11400, percentUsed: 5, projected: 600 },
    ]);
    const building = rows.find((row) => row.categoryName === "Building");
    const utilities = rows.find((row) => row.categoryName === "Utilities");
    expect(building?.budget).toBe(12000);
    expect(building?.actual).toBe(600);
    expect(utilities?.budget).toBe(7500);
    expect(utilities?.calculatedParent).toBe(true);
    expect(utilities?.hasChildren).toBe(true);
  });
});
