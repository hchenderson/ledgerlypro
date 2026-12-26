import { describe, expect, it } from "vitest";

import { activeNavigationHref, NAVIGATION } from "./navigation";

describe("activeNavigationHref", () => {
  it.each([
    ["/dashboard", "/dashboard"],
    ["/transactions/review", "/transactions"],
    ["/accounts/checking", "/accounts"],
    ["/budgets/envelopes/one", "/budgets"],
    ["/reports/eoy", "/reports"],
    ["/compare", "/reports"],
    ["/settings", "/settings"],
    ["/settings/budget-access", "/settings/budget-access"],
    ["/chat", null],
  ])("%s belongs to %s", (pathname, expected) => {
    expect(activeNavigationHref(pathname)).toBe(expected);
  });

  it("has no receipts destination", () => {
    expect(JSON.stringify(NAVIGATION)).not.toMatch(/receipt/i);
  });
});
