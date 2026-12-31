import { describe, expect, it } from "vitest";

import { computeEOYReport } from "./eoy";
import type { Category, Transaction } from "@/types";

const transactions: Transaction[] = [
  {
    id: "income",
    date: "2025-01-05T12:00:00.000Z",
    description: "Legacy income",
    amount: -1_000,
    type: "income",
    category: "Salary",
  },
  {
    id: "expense",
    date: "2025-01-06T12:00:00.000Z",
    description: "Legacy expense",
    amount: -250,
    type: "expense",
    category: "Uncategorized",
  },
  {
    id: "transfer-out",
    date: "2025-01-07T12:00:00.000Z",
    description: "Move money",
    amount: 100,
    type: "transfer",
    category: "Transfer",
    transferDirection: "out",
  },
];

describe("computeEOYReport", () => {
  it("reconciles cash flow and keeps account transfers balance-only", () => {
    const report = computeEOYReport(transactions, [], 2025);

    expect(report.totalIncome).toBe(1_000);
    expect(report.totalExpenses).toBe(250);
    expect(report.net).toBe(750);
    expect(report.monthly[0]).toMatchObject({
      income: 1_000,
      expenses: 250,
      net: 750,
      transferNet: -100,
      balanceChange: 650,
    });
  });

  it("uses stable category IDs and reconciles renamed, duplicate, unresolved, and uncategorized rows", () => {
    const categoryTree: Category[] = [
      {
        id: "operations",
        name: "Operations",
        type: "expense",
        subCategories: [{ id: "ops-meals", name: "Meals" }],
      },
      {
        id: "ministry",
        name: "Ministry",
        type: "expense",
        subCategories: [{ id: "ministry-meals", name: "Meals" }],
      },
    ];
    const report = computeEOYReport(
      [
        { ...transactions[1], id: "renamed", amount: 100, categoryId: "ops-meals", category: "Old meals name" },
        { ...transactions[1], id: "duplicate-name", amount: 200, categoryId: "ministry-meals", category: "Meals" },
        { ...transactions[1], id: "deleted", amount: 50, categoryId: "deleted-category", category: "Former program" },
        { ...transactions[1], id: "uncategorized", amount: 25, category: "Uncategorized" },
      ],
      categoryTree,
      2025,
    );

    expect(report.totalExpenses).toBe(375);
    expect(report.categories.map((row) => [row.key, row.name, row.total])).toEqual(
      expect.arrayContaining([
        ["expense:ops-meals", "Operations > Meals", 100],
        ["expense:ministry-meals", "Ministry > Meals", 200],
        ["expense:unresolved-id:deleted-category", "Unresolved · Former program", 50],
        ["expense:uncategorized", "Uncategorized", 25],
      ]),
    );
    expect(report.categories.reduce((sum, row) => sum + row.total, 0)).toBe(375);
    expect(report.categories.reduce((sum, row) => sum + row.percentageOfTotal, 0)).toBeCloseTo(100);
  });
});

describe("computeEOYReport with the Reports filters", () => {
  const categoryTree: Category[] = [
    { id: "giving", name: "Giving", type: "income" },
    { id: "operations", name: "Operations", type: "expense", subCategories: [{ id: "supplies", name: "Supplies" }] },
    { id: "missions", name: "Missions", type: "expense" },
  ];
  const line = (id: string, date: string, amount: number, extras: Partial<Transaction>): Transaction => ({
    id, date: `${date}T12:00:00.000Z`, description: id, amount, type: "expense", category: "Uncategorized", accountId: "checking", ...extras,
  });
  const ledger: Transaction[] = [
    line("gift", "2025-02-10", 1_000, { type: "income", categoryId: "giving" }),
    line("paper", "2025-02-11", 100, { categoryId: "supplies" }),
    line("trip", "2025-08-01", 300, { categoryId: "missions" }),
    line("pending", "2025-08-02", 40, { categoryId: "supplies", postingStatus: "pending" }),
    line("savings", "2025-08-03", 25, { categoryId: "supplies", accountId: "savings" }),
    line("primary", "2025-08-04", 5, { categoryId: "supplies", accountId: undefined }),
    line("next-year", "2026-01-05", 70, { categoryId: "supplies" }),
  ];

  it("keeps whole branches of included and excluded categories", () => {
    const only = computeEOYReport(ledger, categoryTree, 2025, { filters: { includedCategoryKeys: ["expense:operations"] } });
    expect(only).toMatchObject({ totalIncome: 0, totalExpenses: 130 });
    const without = computeEOYReport(ledger, categoryTree, 2025, { filters: { excludedCategoryKeys: ["expense:operations"] } });
    expect(without).toMatchObject({ totalIncome: 1_000, totalExpenses: 300 });
  });

  it("filters by type and account, counting entries without an account in the primary one", () => {
    expect(computeEOYReport(ledger, categoryTree, 2025, { filters: { transactionTypes: ["income"] } }))
      .toMatchObject({ totalIncome: 1_000, totalExpenses: 0 });
    expect(computeEOYReport(ledger, categoryTree, 2025, { filters: { accountIds: ["checking"] }, defaultAccountId: "checking" }).totalExpenses)
      .toBe(405);
    expect(computeEOYReport(ledger, categoryTree, 2025, { filters: { accountIds: ["savings"] }, defaultAccountId: "checking" }).totalExpenses)
      .toBe(25);
  });

  it("counts pending entries when asked without moving the balance", () => {
    const report = computeEOYReport(ledger, categoryTree, 2025, { filters: { includePending: true } });
    expect(report.totalExpenses).toBe(470);
    expect(report.monthly[7]).toMatchObject({ expenses: 370, balanceChange: -330 });
  });

  it("lists only the months in the chosen dates, across a year end too", () => {
    const half = computeEOYReport(ledger, categoryTree, 2025, { range: { from: new Date(2025, 6, 1), to: new Date(2025, 11, 31) } });
    expect(half.monthly.map((month) => month.label)).toEqual(["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
    expect(half).toMatchObject({ totalIncome: 0, totalExpenses: 330 });
    const across = computeEOYReport(ledger, categoryTree, 2025, { range: { from: new Date(2025, 7, 1), to: new Date(2026, 0, 31) } });
    expect(across.monthly.map((month) => [month.label, month.expenses]).filter(([, expenses]) => expenses)).toEqual([["Aug 2025", 330], ["Jan 2026", 70]]);
  });
});
