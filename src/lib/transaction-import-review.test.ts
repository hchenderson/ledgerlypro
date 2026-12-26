import { describe, expect, it } from "vitest";

import type { Category, Transaction } from "@/types";
import { prepareTransactionImport } from "./transaction-import";
import {
  buildImportRows,
  describeDuplicate,
  editImportRow,
  importTransactionsFromReview,
  neededFallbacks,
  parseImportAmount,
  reviewImportRows,
} from "./transaction-import-review";

const mapping = { date: "Date", description: "Description", credit: "Credit", debit: "Debit", category: "Category" };
const categories = [
  { id: "giving", name: "Giving", type: "income", icon: "x" },
  { id: "ops", name: "Operations", type: "expense", icon: "x", subCategories: [{ id: "electric", name: "Electric", icon: "x" }] },
] as Category[];
const line = (Date = "", Description = "", Credit = "", Debit = "", Category = "") => ({ Date, Description, Credit, Debit, Category });
const review = (records: Record<string, unknown>[], existing: Transaction[] = []) =>
  reviewImportRows(buildImportRows(records, mapping, categories), "checking", existing);

describe("parseImportAmount", () => {
  it.each([
    ["1,234.50", 123450], ["$1,234.50", 123450], ["-$54.20", -5420], ["$-54.20", -5420],
    ["(54.20)", -5420], ["($1,054.20)", -105420], ["54.20-", -5420], ["−54.20", -5420],
    ["+12", 1200], [".5", 50], ["12.", 1200], [" 7.1 ", 710], ["0.00", 0],
  ])("reads %s", (text, minor) => expect(parseImportAmount(text)).toBe(minor));

  it.each(["54.2O", "218.405", "1.234,50", "12,34", "--5", "-(5)", "(5)-", "12 CR", "abc", "", "$", "1e3"])(
    "refuses %s instead of guessing", (text) => expect(() => parseImportAmount(text)).toThrow(),
  );
});

describe("transaction import review", () => {
  it("accounts for every line of the file except blank ones", () => {
    const rows = review([
      line("10/12/2026", "Electric autopay", "", "412.18", "electric"),
      line("", "", "", ""),
      line("", "No date", "", "75.00"),
      line("13/10/2026", "Day first", "", "350.00"),
      line("10/13/2026", "", "", "20"),
      line("10/13/2026", "Letter O", "", "54.2O"),
      line("10/13/2026", "Three decimals", "", "218.405"),
      line("10/13/2026", "Nothing", "", ""),
      line("10/13/2026", "Zero", "0.00", ""),
      line("10/13/2026", "Both", "5.00", "6.00"),
      line("10/11/2026", "Sunday offering", "3,184.00", "", "Giving"),
    ]);
    expect(rows.map((row) => [row.row.rowNumber, row.status])).toEqual([
      [1, "ready"], [3, "fix"], [4, "fix"], [5, "fix"], [6, "fix"], [7, "fix"], [8, "fix"], [9, "fix"], [10, "fix"], [11, "ready"],
    ]);
    expect(rows[1].problems.date).toBe("Date is missing.");
    expect(rows[4].row.amount).toBe("-54.2O");
    expect(rows[8].problems.amount).toContain("money in (5.00)");
    expect(rows[0]).toMatchObject({ type: "expense", amountMinor: 41218, ledgerDate: "2026-10-12", row: { categoryId: "electric" } });
    expect(rows[9]).toMatchObject({ type: "income", amountMinor: 318400, row: { categoryId: "giving" } });
  });

  it("supports a single signed amount column", () => {
    const single = { ...mapping, credit: "Amount", debit: "Amount" };
    const rows = buildImportRows([
      { Date: "10/1/2026", Description: "In", Amount: "20" },
      { Date: "10/1/2026", Description: "Out", Amount: "-20" },
    ], single, categories);
    expect(rows.map((row) => row.amount)).toEqual(["20.00", "-20.00"]);
  });

  it("flags a line with extra columns until its amount is confirmed", () => {
    const [row] = buildImportRows([{ ...line("10/1/2026", "Shifted", "", "1"), __parsed_extra: ["234.50"] }], mapping, categories);
    expect(reviewImportRows([row], "checking", [])[0].status).toBe("fix");
    expect(reviewImportRows([editImportRow(row, { amount: "-1234.50" })], "checking", [])[0].status).toBe("ready");
  });

  it("becomes ready once a person corrects it", () => {
    const [row] = buildImportRows([line("13/10/2026", "Bus deposit", "", "35O")], mapping, categories);
    const fixed = editImportRow(editImportRow(row, { date: "10/13/2026" }), { amount: "-350" });
    expect(reviewImportRows([fixed], "checking", [])[0]).toMatchObject({ status: "ready", amountMinor: 35000, type: "expense" });
  });

  it("drops a category that no longer fits when the sign changes", () => {
    const [row] = buildImportRows([line("10/1/2026", "Offering", "10", "", "Giving")], mapping, categories);
    expect(row.categoryId).toBe("giving");
    expect(editImportRow(row, { amount: "-10" }).categoryId).toBeUndefined();
  });

  it("names what each duplicate matches and lets a person add it anyway", () => {
    const saved = { id: "1", date: "2026-10-09", description: "Natural gas", amount: 120.85, type: "expense", category: "x", accountId: "checking" } as Transaction;
    const records = [
      line("10/09/2026", "NATURAL  GAS", "", "120.85"),
      line("10/10/2026", "Coffee", "", "5"),
      line("10/10/2026", "Coffee", "", "5"),
    ];
    const rows = review(records, [saved]);
    expect(rows.map((row) => row.status)).toEqual(["duplicate", "ready", "duplicate"]);
    expect(describeDuplicate(rows[0].duplicateOf!)).toBe("Matches Oct 9, 2026");
    expect(describeDuplicate(rows[2].duplicateOf!)).toBe("Same as row 2");

    const allowed = reviewImportRows(rows.map(({ row }, index) => ({ ...row, addAnyway: index === 2 })), "checking", [saved]);
    const prepared = importTransactionsFromReview(allowed, "checking", () => undefined, { expense: { id: "u", name: "Uncategorized" } });
    expect(prepared.transactions).toHaveLength(2);
    expect([...prepared.allowedDuplicates]).toEqual([1]);
    expect(prepareTransactionImport(prepared.transactions, [saved], prepared.allowedDuplicates).transactions).toHaveLength(2);
    expect(prepareTransactionImport(prepared.transactions, [saved]).transactions).toHaveLength(1);
  });

  it("asks for a fallback category only for rows that will be added", () => {
    const rows = review([line("10/1/2026", "A", "", "5", "Office"), line("", "B", "5", "")]);
    expect(rows[0].row.unmatchedCategory).toBe("Office");
    expect(neededFallbacks(rows)).toEqual(["expense"]);
  });
});
