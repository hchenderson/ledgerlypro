import { describe, expect, it } from "vitest";

import { buildTransactionExportRows } from "./transaction-export";
import type { Transaction } from "@/types";

const purchase: Transaction = {
  id: "purchase",
  date: "2026-01-05",
  description: "Supplies",
  amount: 100,
  type: "expense",
  category: "Supplies",
  categoryId: "supplies",
  accountId: "checking",
};
const refund: Transaction = {
  ...purchase,
  id: "refund",
  date: "2026-01-10",
  amount: 40,
  type: "income",
  refundOfTransactionId: "purchase",
  refundStatus: "confirmed",
};
const rowsFor = (...transactions: Transaction[]) =>
  buildTransactionExportRows(transactions, () => "Checking");

describe("transaction export rows", () => {
  it("lists a confirmed refund as a negative expense", () => {
    const rows = rowsFor(purchase, refund);

    expect(rows.map((row) => [row.Type, row.Amount])).toEqual([
      ["expense", 100],
      ["expense", -40],
    ]);
    expect(rows.reduce((sum, row) => sum + row.Amount, 0)).toBe(60);
  });

  it("makes every line of a split refund negative", () => {
    const rows = rowsFor({
      ...refund,
      allocations: [
        { id: "a", category: "Supplies", categoryId: "supplies", amount: 25 },
        { id: "b", category: "Repairs", categoryId: "repairs", amount: 15 },
      ],
    });

    expect(rows.map((row) => row.Amount)).toEqual([-25, -15]);
  });

  it("leaves other rows as they were", () => {
    const rows = rowsFor(
      { ...purchase, id: "pay", type: "income", amount: 500 },
      { ...purchase, id: "out", type: "transfer", transferDirection: "out", amount: 75 },
      { ...refund, refundStatus: "exception" },
    );

    expect(rows.map((row) => [row.Type, row.Direction, row.Amount])).toEqual([
      ["income", "", 500],
      ["transfer", "out", 75],
      ["income", "", 40],
    ]);
  });
});
