import { describe, expect, it } from "vitest";

import { buildHierarchicalReportBudgetRows, fillReportPeriods } from "./report-analytics";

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

  it("counts a grandchild once in a calculated ancestor and projects a parent from its lines", () => {
    const rows = buildHierarchicalReportBudgetRows([
      { budgetId: "utilities", categoryName: "Church > Building > Utilities", budget: 23000, actual: 9000, subtreeActual: 9000, remaining: 14000, percentUsed: 39, projected: 20000 },
      { budgetId: "repairs", categoryName: "Church > Building > Repairs", budget: 12000, actual: 4000, subtreeActual: 4000, remaining: 8000, percentUsed: 33, projected: 11000 },
      { budgetId: "building", categoryName: "Church > Building", budget: 35000, actual: 500, subtreeActual: 13500, remaining: 34500, percentUsed: 1, projected: 1000 },
    ]);
    const at = (path: string) => rows.find((row) => row.path === path);
    expect(at("Church > Building")).toMatchObject({ budget: 35000, actual: 13500, projected: 32000 });
    expect(at("Church")).toMatchObject({ budget: 35000, actual: 13500, projected: 32000 });
  });
});

describe("report periods", () => {
  it("fills quiet days without changing the ones with activity", () => {
    const range = { from: new Date(2026, 11, 4), to: new Date(2026, 11, 7) };
    const active = { key: new Date(2026, 11, 5).toISOString(), name: "Dec 5", income: 10, expense: 4, net: 6 };
    const points = fillReportPeriods([active], range, "day");
    expect(points.map((point) => point.name)).toEqual(["Dec 4", "Dec 5", "Dec 6", "Dec 7"]);
    expect(points[1]).toEqual(active);
  });
});
