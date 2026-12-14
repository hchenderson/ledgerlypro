import { describe, expect, it } from "vitest";

import { reportingPeriodForPreset, reportingPeriodForSelection } from "./reporting-period";

describe("reporting periods", () => {
  it("creates timezone-independent quarter and year ranges", () => {
    expect(reportingPeriodForPreset("current-quarter", "2026-12-13").startMonth).toBe("2026-10");
    expect(reportingPeriodForPreset("current-quarter", "2026-12-13").endMonth).toBe("2026-12");
    expect(reportingPeriodForPreset("previous-year", "2026-01-04").from).toBe("2025-01-01");
    expect(reportingPeriodForPreset("previous-year", "2026-01-04").to).toBe("2025-12-31");
  });

  it("supports consecutive custom months without changing stored budgets", () => {
    const period = reportingPeriodForSelection({ preset: "custom", referenceDate: "2026-12-13", startMonth: "2026-01", endMonth: "2026-03" });
    expect(period.months.map((month) => month.key)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(period.from).toBe("2026-01-01");
    expect(period.to).toBe("2026-03-31");
  });
});
