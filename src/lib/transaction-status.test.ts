import { describe, expect, it } from "vitest";

import { matchesStatusFilter, summarizeLedger, transactionStatus } from "./transaction-status";
import type { Category, Transaction } from "@/types";

const entry = (id: string, values: Partial<Transaction> = {}): Transaction => ({
  id,
  date: "2026-11-02",
  ledgerDate: "2026-11-02",
  description: id,
  amount: 100,
  type: "expense",
  category: "Supplies",
  categoryId: "supplies",
  accountId: "checking",
  ...values,
}) as Transaction;

const categories = [
  { id: "supplies", name: "Supplies", type: "expense" },
  { id: "fees", name: "Fees", type: "expense" },
  { id: "giving", name: "Giving", type: "income" },
] as Category[];

const split = entry("split", {
  category: "Split",
  categoryId: undefined,
  allocations: [
    { id: "a", categoryId: "supplies", category: "Supplies", amount: 70 },
    { id: "b", categoryId: "fees", category: "Fees", amount: 30 },
  ],
} as Partial<Transaction>);

describe("transactionStatus", () => {
  it("separates what a person must fix from what the bank controls", () => {
    expect(transactionStatus(entry("a", { categorizationStatus: "needs-categorization" }))?.kind).toBe("attention");
    expect(transactionStatus(entry("b", { refundStatus: "exception" }))?.kind).toBe("attention");
    expect(transactionStatus(entry("c", { postingStatus: "pending" }))?.kind).toBe("bank");
    expect(transactionStatus(entry("d"))).toBeNull();
    expect(transactionStatus(split)).toBeNull();
  });

  it("keeps pending rows out of the attention filter", () => {
    const pending = entry("p", { postingStatus: "pending" });
    expect(matchesStatusFilter(pending, "attention")).toBe(false);
    expect(matchesStatusFilter(pending, "pending")).toBe(true);
    expect(matchesStatusFilter(pending, "all")).toBe(true);
  });
});

describe("summarizeLedger", () => {
  const rows = [
    split,
    entry("plain"),
    entry("gift", { type: "income", category: "Giving", categoryId: "giving", amount: 500 }),
    entry("refund", { type: "income", amount: 25, refundOfTransactionId: "plain", refundStatus: "confirmed" }),
    entry("pending", { postingStatus: "pending", amount: 999 }),
    entry("transfer", { type: "transfer", amount: 999 }),
  ];

  it("counts posted income and expenses, with refunds reducing expenses", () => {
    expect(summarizeLedger(rows, "all", categories)).toMatchObject({ income: 500, expenses: 175, net: 325 });
  });

  it("counts only the chosen category's share of a split", () => {
    expect(summarizeLedger([split], "supplies", categories).expenses).toBe(70);
  });
});
