import { describe, expect, it } from "vitest";

import { formatFinancialFreshness, latestTransactionLedgerDate } from "./financial-freshness";
import type { Transaction } from "@/types";

const tx = (id: string, ledgerDate: string, overrides: Partial<Transaction> = {}): Transaction => ({
  id, date: ledgerDate, ledgerDate, description: id, amount: 10, amountMinor: 1000,
  currency: "USD", type: "expense", category: "Operations", categoryId: "ops", accountId: "checking",
  postingStatus: "posted", source: "actual", ...overrides,
});

describe("financial freshness", () => {
  it("uses the newest posted accounting date, not the current date or array order", () => {
    expect(latestTransactionLedgerDate([tx("new", "2026-11-30"), tx("old", "2026-10-01")])).toBe("2026-11-30");
    expect(formatFinancialFreshness("2026-11-30")).toBe("Transactions through November 30, 2026");
  });

  it("respects account, category, and reporting-period scope", () => {
    const rows = [tx("account-a", "2026-11-30"), tx("account-b", "2026-12-05", { accountId: "savings" }), tx("other-category", "2026-12-10", { categoryId: "other" })];
    expect(latestTransactionLedgerDate(rows, { accountIds: ["checking"], categoryIds: ["ops"], from: "2026-01-01", to: "2026-12-01" })).toBe("2026-11-30");
    expect(latestTransactionLedgerDate(rows, { accountIds: ["missing"] })).toBeNull();
  });
});
