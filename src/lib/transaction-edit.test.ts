import { describe, expect, it } from "vitest";

import { transactionEditWrite } from "@/lib/transaction-edit";
import type { Transaction } from "@/types";

const bank = {
  id: "t", date: "2026-12-10T12:00:00.000Z", ledgerDate: "2026-12-10", description: "Hardware", amount: 19.99, amountMinor: 1999,
  type: "expense", category: "Uncategorized", source: "plaid", provider: "plaid",
} as Transaction;

describe("saving an edited transaction", () => {
  it("leaves the bank's date and amount alone when they did not change", () => {
    const { values, changesBankFields } = transactionEditWrite(bank, { ...bank, date: "2026-12-10", category: "Repairs" });
    expect(changesBankFields).toBe(false);
    expect(values).toMatchObject({ id: "t", category: "Repairs" });
    for (const field of ["date", "ledgerDate", "amount", "amountMinor"]) expect(values).not.toHaveProperty(field);
  });

  it("does not add the newer date and cents fields to an older bank entry", () => {
    const { ledgerDate: _day, amountMinor: _cents, ...older } = bank;
    const { values } = transactionEditWrite(older as Transaction, { ...bank, date: "2026-12-10" });
    expect(values).not.toHaveProperty("ledgerDate");
    expect(values).not.toHaveProperty("amountMinor");
  });

  it("still sends a changed bank date or amount, and every manual entry in full", () => {
    expect(transactionEditWrite(bank, { ...bank, date: "2026-12-11", ledgerDate: "2026-12-11" })).toMatchObject({ changesBankFields: true, values: { date: "2026-12-11", ledgerDate: "2026-12-11" } });
    expect(transactionEditWrite(bank, { ...bank, amount: 20, amountMinor: 2000 })).toMatchObject({ changesBankFields: true, values: { amountMinor: 2000 } });
    const manual = { ...bank, source: "actual", provider: undefined } as Transaction;
    expect(transactionEditWrite(manual, { ...manual, date: "2026-12-10" }).values).toMatchObject({ date: "2026-12-10", amount: 19.99 });
  });

  it("removes the empty category of a split", () => {
    const { values, removeCategoryId } = transactionEditWrite(bank, { ...bank, categoryId: "" });
    expect(removeCategoryId).toBe(true);
    expect(values).not.toHaveProperty("categoryId");
  });
});
