import { describe, expect, it } from "vitest";

import type { BudgetTableRow } from "@/lib/budget-table";
import type { Account, Category, Transaction } from "@/types";
import {
  buildAttentionItems,
  buildCashPosition,
  buildFullMonths,
  buildMonthComparison,
  findUnbudgetedSpending,
} from "./home-summary";

const filters = { includedCategoryKeys: [], excludedCategoryKeys: [] };
const categories = [
  { id: "food", name: "Food", type: "expense", subCategories: [{ id: "snacks", name: "Snacks" }] },
  { id: "cars", name: "Cars", type: "expense" },
  { id: "pay", name: "Pay", type: "income" },
] as unknown as Category[];

const account = (id: string, openingBalance: number, extra: Partial<Account> = {}) =>
  ({
    id,
    name: id,
    type: "checking",
    classification: "asset",
    openingBalance,
    currency: "USD",
    createdAt: "2026-01-01",
    ...extra,
  }) as Account;

const entry = (
  id: string,
  date: string,
  amount: number,
  type: "income" | "expense",
  extra: Partial<Transaction> = {},
) =>
  ({
    id,
    date,
    ledgerDate: date,
    amount,
    type,
    description: id,
    category: type === "income" ? "Pay" : "Food",
    categoryId: type === "income" ? "pay" : "food",
    accountId: "checking",
    ...extra,
  }) as Transaction;

const row = (extra: Partial<BudgetTableRow>) =>
  ({
    categoryId: "food",
    leafName: "Food",
    effectiveAllocationMinor: 10000,
    remainingMinor: 5000,
    spent: 50,
    isCalculated: false,
    ...extra,
  }) as BudgetTableRow;

describe("buildCashPosition", () => {
  const accounts = [
    account("checking", 100),
    account("card", -40, { type: "credit", classification: "liability" }),
    account("closed", 0, { isArchived: true }),
  ];

  it("separates cash from what is owed on cards", () => {
    const cash = buildCashPosition(
      accounts,
      [entry("a", "2026-03-01", 25.1, "income"), entry("b", "2026-03-02", 10.05, "expense", { accountId: "card" })],
      [],
      "2026-03-31",
    );
    expect(cash.cashOnHand).toBe(125.1);
    expect(cash.afterCards).toBe(75.05);
    expect(cash.accounts.map(({ id }) => id)).toEqual(["checking", "card"]);
  });

  it("ignores activity after the date and shows entries whose account is gone", () => {
    const cash = buildCashPosition(
      accounts,
      [entry("later", "2026-04-01", 500, "income"), entry("lost", "2026-03-01", 7, "expense", { accountId: "deleted" })],
      [],
      "2026-03-31",
    );
    expect(cash.unassigned).toBe(-7);
    expect(cash.cashOnHand).toBe(93);
  });

  it("limits the total to the selected accounts", () => {
    expect(buildCashPosition(accounts, [], ["card"], "2026-03-31").afterCards).toBe(-40);
  });
});

describe("buildMonthComparison", () => {
  const transactions = [
    entry("jan-early", "2026-01-05", 100, "income"),
    entry("jan-late", "2026-01-20", 900, "income"),
    entry("feb", "2026-02-09", 120, "income"),
    entry("feb-spend", "2026-02-02", 30, "expense"),
  ];

  it("compares an open month with the same days before it", () => {
    const month = buildMonthComparison(transactions, "2026-02-09", "2026-02-12", categories, filters);
    expect(month).toMatchObject({
      title: "This month so far",
      currentLabel: "Feb 1 to 9",
      previousLabel: "Jan 1 to 9",
      current: { income: 120, expenses: 30, net: 90 },
      previous: { income: 100, expenses: 0, net: 100 },
    });
    expect(month.note).toContain("February is still open");
  });

  it("compares a finished month whole, across a year boundary", () => {
    const month = buildMonthComparison(transactions, "2026-01-20", "2026-02-12", categories, filters);
    expect(month).toMatchObject({
      title: "January 2026",
      currentLabel: "Jan 2026",
      previousLabel: "Dec 2025",
      current: { income: 1000 },
      note: null,
    });
  });

  it("does not run past the end of a shorter month", () => {
    const month = buildMonthComparison(transactions, "2026-03-30", "2026-03-30", categories, filters);
    expect(month.previousLabel).toBe("Feb 1 to 28");
  });
});

it("buildFullMonths leaves out the open month and keeps empty months", () => {
  const months = buildFullMonths(
    [entry("open", "2026-02-01", 5, "income"), entry("jan", "2026-01-31", 8, "income")],
    "2026-02-12",
    categories,
    filters,
  );
  expect(months).toHaveLength(12);
  expect(months[0].key).toBe("2025-02");
  expect(months[11]).toMatchObject({ key: "2026-01", income: 8 });
  expect(months[10].income).toBe(0);
});

it("findUnbudgetedSpending rolls children up to a top-level category", () => {
  const spending = [
    entry("a", "2026-01-01", 10, "expense", { categoryId: "snacks", category: "Snacks" }),
    entry("b", "2026-01-02", 20, "expense", { categoryId: "cars", category: "Cars" }),
  ];
  expect(findUnbudgetedSpending(spending, categories, [row({})])).toEqual([
    { categoryId: "cars", name: "Cars", amount: 20 },
  ]);
});

describe("buildAttentionItems", () => {
  const build = (transactions: Transaction[], budgetRows: BudgetTableRow[] = []) =>
    buildAttentionItems({ transactions, budgetRows, unbudgeted: [], year: 2026 });

  it("counts every uncategorized transaction and names the oldest", () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      entry(`t${index}`, `2026-01-${String(index + 1).padStart(2, "0")}`, 1, "expense", {
        categorizationStatus: "needs-categorization",
      }),
    );
    expect(build(many)[0]).toMatchObject({
      title: "30 transactions need a category",
      detail: "Oldest Jan 1, 2026",
      amount: 30,
    });
  });

  it("tells overspending apart from lines that exceed their limit", () => {
    const items = build([], [
      row({ remainingMinor: -2500, spent: 125 }),
      row({ categoryId: "parent", leafName: "Parent", isCalculated: true, remainingMinor: -2500 }),
      row({
        categoryId: "office",
        leafName: "Office",
        overallocatedMinor: 1200,
        explicitAllocationMinor: 18000,
        calculatedChildAllocationMinor: 19200,
      }),
    ]);
    expect(items.map(({ id }) => id)).toEqual(["over-food", "lines-office"]);
  });

  it("does not list removed bank entries as pending", () => {
    expect(
      build([
        entry("p", "2026-01-01", 9, "expense", { postingStatus: "pending" }),
        entry("r", "2026-01-01", 9, "expense", { postingStatus: "removed" }),
      ]).map(({ title }) => title),
    ).toEqual(["1 transaction is still pending at the bank"]);
  });
});
