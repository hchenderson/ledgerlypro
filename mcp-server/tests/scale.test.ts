import { expect, it } from "vitest";
import { connect } from "./helpers";
import { goldenDocuments, sourceOf } from "./fixtures";

it("handles 50,000 transactions with small answers and correct totals", async () => {
  const transactions = Array.from({ length: 50_000 }, (_, i) => {
    const date = `${2016 + (i % 11)}-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`;
    return { id: `t${i}`, date, ledgerDate: date, description: `Purchase ${i}`, amount: 1.01, amountMinor: 101, type: "expense", category: "Power", categoryId: "power", accountId: "bank", postingStatus: "posted" };
  });
  const { call, raw } = await connect({ source: sourceOf({ ...goldenDocuments, transactions }) });
  const expected = transactions.filter((t) => t.date.startsWith("2025")).length * 101;
  expect((await call("get_expense_summary", { period: "last_year" })).total.minor).toBe(expected);
  for (const name of ["get_transactions", "get_uncategorized_transactions", "get_cash_flow", "get_financial_report", "get_budget_vs_actual"]) {
    expect(JSON.stringify((await raw(name, name === "get_transactions" ? { limit: 100 } : {})).structuredContent).length, name).toBeLessThan(80_000);
  }
}, 30_000);
