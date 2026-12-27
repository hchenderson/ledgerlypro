import { beforeAll, describe, expect, it } from "vitest";

import type { DocumentSource, RawDocument, ReadableCollection } from "../src/data/reader";
import { connect } from "./helpers";

/**
 * A small ledger worked out by hand. The expected numbers below are typed in,
 * not calculated, so they do not depend on any Ledgerly code.
 */
const tx = (id: string, date: string, amountMinor: number, type: string, extra: Record<string, unknown> = {}): RawDocument =>
  ({ id, date, ledgerDate: date, description: id, amount: amountMinor / 100, amountMinor, type, category: "", accountId: "bank", postingStatus: "posted", source: "actual", ...extra });

export const goldenDocuments: Partial<Record<ReadableCollection, RawDocument[]>> = {
  accounts: [
    { id: "bank", name: "Bank", type: "checking", classification: "asset", openingBalance: 1000, openingBalanceMinor: 100_000, isDefault: true },
    { id: "save", name: "Save", type: "savings", classification: "asset", openingBalance: 500, openingBalanceMinor: 50_000 },
    { id: "card", name: "Card", type: "credit", classification: "liability", openingBalance: -20, openingBalanceMinor: -2_000 },
  ],
  categories: [
    { id: "pay", name: "Pay", type: "income" },
    { id: "home", name: "Home", type: "expense", subCategories: [{ id: "power", name: "Power" }, { id: "repairs", name: "Repairs" }] },
    { id: "fun", name: "Fun", type: "expense" },
  ],
  budgets: [
    { id: "b1", categoryId: "home", amount: 1000, amountMinor: 100_000, period: "yearly", year: 2026 },
    { id: "b2", categoryId: "power", amount: 100, amountMinor: 10_000, period: "monthly", year: 2026 },
    { id: "b3", categoryId: "fun", amount: 50, amountMinor: 5_000, period: "monthly", year: 2026 },
  ],
  transactions: [
    tx("pay-jun", "2026-06-30", 200_000, "income", { categoryId: "pay" }),
    tx("pay-jul", "2026-07-01", 300_010, "income", { categoryId: "pay" }),
    tx("power-jul", "2026-07-31", 10_033, "expense", { categoryId: "power" }),
    tx("repair", "2026-07-15", 8_000, "expense", { categoryId: "repairs" }),
    tx("repair-refund", "2026-08-03", 3_000, "income", { categoryId: "repairs", refundOfTransactionId: "repair", refundStatus: "confirmed" }),
    tx("fun-card", "2026-08-01", 6_001, "expense", { categoryId: "fun", accountId: "card" }),
    tx("split", "2026-08-02", 1_001, "expense", { allocations: [
      { id: "1", amount: 3.34, amountMinor: 334, category: "Power", categoryId: "power" },
      { id: "2", amount: 6.67, amountMinor: 667, category: "Fun", categoryId: "fun" },
    ] }),
    tx("move-out", "2026-08-04", 25_000, "transfer", { transferId: "m", transferDirection: "out" }),
    tx("move-in", "2026-08-04", 25_000, "transfer", { transferId: "m", transferDirection: "in", accountId: "save" }),
    tx("pending", "2026-08-05", 99_999, "expense", { categoryId: "fun", postingStatus: "pending" }),
    // 03:30 UTC on 1 August is still 31 July in New York.
    { id: "legacy", date: "2026-08-01T03:30:00.000Z", description: "legacy", amount: 0.1, type: "expense", category: "Fun", categoryId: "fun" },
  ],
  recurringTransactions: [{ id: "r", description: "Month end", amount: 10, amountMinor: 1_000, type: "expense", frequency: "monthly", startDate: "2026-01-31T12:00:00.000Z", category: "Fun", categoryId: "fun" }],
};

export const sourceOf = (documents: Partial<Record<ReadableCollection, RawDocument[]>>, zone?: string): DocumentSource => ({
  kind: "synthetic",
  collection: async (_uid, name, limit) => structuredClone(documents[name] ?? []).slice(0, limit),
  reportingTimeZone: async () => zone,
});

describe("hand-calculated ledger", () => {
  let call: Awaited<ReturnType<typeof connect>>["call"];
  beforeAll(async () => { ({ call } = await connect({ source: sourceOf(goldenDocuments) })); });

  it("adds opening balances, transfers and refunds into balances", async () => {
    const result = await call("get_account_balances");
    // 1000.00 + 2000.00 + 3000.10 - 100.33 - 80.00 + 30.00 - 10.01 - 250.00 - 0.10
    expect(result.accounts.map((a: any) => [a.id, a.balance.minor])).toEqual([["bank", 558_966], ["save", 75_000], ["card", -8_001]]);
    expect(result.accounts[2].amount_owed.minor).toBe(8_001);
    expect(result.cash_on_hand.minor).toBe(633_966);
    expect(result.after_cards.minor).toBe(625_965);
  });

  it("gives the balance at the end of a past day", async () => {
    const at = async (as_of: string) => (await call("get_account_balances", { as_of })).accounts[0].balance.minor;
    expect(await at("2026-06-29")).toBe(100_000);
    expect(await at("2026-06-30")).toBe(300_000);
    expect(await at("2026-07-01")).toBe(600_010);
    expect(await at("2026-07-31")).toBe(581_967);
  });

  it("counts a refund as less spending and leaves out transfers and pending entries", async () => {
    const august = await call("get_expense_summary", { detail: "category" });
    // 60.01 + 10.01 - 30.00
    expect(august.total.minor).toBe(4_002);
    expect(august.refunds_deducted.minor).toBe(3_000);
    expect(august.transaction_count).toBe(3);
    expect(august.pending_not_included).toMatchObject({ count: 1, amount: { minor: 99_999 } });
    expect(Object.fromEntries(august.categories.map((c: any) => [c.category, c.amount.minor]))).toEqual({ Fun: 6_668, "Home > Power": 334, "Home > Repairs": -3_000 });
    expect((await call("get_income_summary")).total.minor).toBe(0);
  });

  it("keeps the first and last day of a month in that month", async () => {
    const july = await call("get_cash_flow", { period: "last_month" });
    expect([july.income.minor, july.expenses.minor, july.net.minor]).toEqual([300_010, 18_043, 281_967]);
    const june = await call("get_cash_flow", { start_date: "2026-06-01", end_date: "2026-06-30" });
    expect(june.income.minor).toBe(200_000);
  });

  it("does not add a parent budget to its children", async () => {
    const month = await call("get_budget_vs_actual", { period: "last_month" });
    const rows = Object.fromEntries(month.categories.map((c: any) => [c.id, c]));
    // Home is $1000 a year: 83.34 in each of the first four months, 83.33 after.
    expect(rows.home).toMatchObject({ budgeted: { minor: 8_333 }, actual: { minor: 18_033 }, status: "over", budget_source: "covers_children" });
    expect(rows.home.children_exceed_limit_by.minor).toBe(1_667);
    expect(rows.power).toMatchObject({ budgeted: { minor: 10_000 }, actual: { minor: 10_033 }, status: "over" });
    expect(rows.fun).toMatchObject({ budgeted: { minor: 5_000 }, actual: { minor: 10 } });
    expect(month.totals.budgeted.minor).toBe(13_333);
    expect(month.totals.actual.minor).toBe(18_043);
  });

  it("converts monthly and yearly budgets without losing a cent", async () => {
    const year = await call("get_budget_vs_actual", { period: "this_year" });
    expect(year.totals.budgeted.minor).toBe(160_000);
    const months = await Promise.all(Array.from({ length: 12 }, (_, i) => call("get_budget_vs_actual", { start_month: `2026-${String(i + 1).padStart(2, "0")}` })));
    const home = months.map((m) => m.categories.find((c: any) => c.id === "home").budgeted.minor);
    expect(home).toEqual([8_334, 8_334, 8_334, 8_334, 8_333, 8_333, 8_333, 8_333, 8_333, 8_333, 8_333, 8_333]);
    expect(months.reduce((sum, m) => sum + m.totals.budgeted.minor, 0)).toBe(160_000);
    expect(months.reduce((sum, m) => sum + m.totals.actual.minor, 0)).toBe(year.totals.actual.minor);
  });

  it("puts a month-end bill on the last day of shorter months", async () => {
    const result = await call("get_recurring_transactions", { days_ahead: 80 });
    expect(result.upcoming.map((r: any) => r.due_date)).toEqual(["2026-08-31", "2026-09-30", "2026-10-31"]);
    expect(result.upcoming_expenses.minor).toBe(3_000);
  });

  it("uses the owner's time zone for older timestamps", async () => {
    const { call: tokyo } = await connect({ source: sourceOf(goldenDocuments, "Asia/Tokyo") });
    expect((await call("get_transaction_details", { transaction_id: "legacy" })).transaction.date).toBe("2026-07-31");
    expect((await tokyo("get_transaction_details", { transaction_id: "legacy" })).transaction.date).toBe("2026-08-01");
    expect((await tokyo("get_accounts")).meta.today).toBe("2026-08-13");
  });

  it("reports records it cannot read instead of guessing", async () => {
    const { call: broken } = await connect({ source: sourceOf({ ...goldenDocuments, transactions: [
      ...goldenDocuments.transactions!, tx("bad-date", "2026-02-31", 1, "expense"), { ...tx("euro", "2026-08-01", 5, "expense"), currency: "EUR" },
    ] }) });
    const result = await broken("get_expense_summary");
    expect(result.total.minor).toBe(4_002);
    expect(result.meta.warnings[0]).toMatch(/^2 transactions records could not be read/);
  });
});
