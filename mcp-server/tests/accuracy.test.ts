import { beforeAll, describe, expect, it } from "vitest";

import { calculateBudgetDetails } from "@/lib/budget-analytics";
import { buildBudgetTableRows } from "@/lib/budget-table";
import { buildCashPosition } from "@/lib/home-summary";
import { calculateQuarterlyReportMetrics } from "@/lib/quarterly-report";
import type { Account, Budget, Category, Transaction } from "@/types";

import type { RawDocument } from "../src/data/reader";
import { connect, owner, TODAY } from "./helpers";

const cents = (major: number) => Math.round(major * 100);

/** A second, separate calculation written straight from the raw records. */
type Line = { date: string; type: string; minor: number; categoryId?: string; accountId: string };
const raw = owner.transactions! as (RawDocument & Record<string, any>)[];
const zoned = (value: string) => value.length === 10 ? value
  : new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
const lines: Line[] = raw
  .filter((t) => t.type !== "transfer" && !["pending", "removed"].includes(t.postingStatus) && !t.possibleTransfer && !t.recurringExpectationOnly)
  .flatMap((t) => (t.allocations ?? [t]).map((part: any) => {
    const refund = t.refundStatus === "confirmed";
    const minor = part.amountMinor ?? cents(part.amount);
    return { date: zoned(t.ledgerDate ?? t.date), type: refund ? "expense" : t.type, minor: refund ? -minor : minor, categoryId: part.categoryId, accountId: t.accountId };
  }));
const sum = (type: string, from: string, to: string, keep: (line: Line) => boolean = () => true) =>
  lines.filter((l) => l.type === type && l.date >= from && l.date <= to && keep(l)).reduce((total, l) => total + l.minor, 0);

const ledger = {
  accounts: owner.accounts as unknown as Account[],
  categories: owner.categories as unknown as Category[],
  budgets: owner.budgets as unknown as Budget[],
  transactions: raw.map((t) => ({ ...t, date: zoned(t.ledgerDate ?? t.date), ledgerDate: zoned(t.ledgerDate ?? t.date) })) as unknown as Transaction[],
};

const RANGES: [string, string, string][] = [
  ["this_month", "2026-08-01", "2026-08-31"], ["last_month", "2026-07-01", "2026-07-31"], ["this_quarter", "2026-07-01", "2026-09-30"],
  ["last_quarter", "2026-04-01", "2026-06-30"], ["year_to_date", "2026-01-01", TODAY], ["this_year", "2026-01-01", "2026-12-31"], ["last_year", "2025-01-01", "2025-12-31"],
];

describe("made-up books", () => {
  let call: Awaited<ReturnType<typeof connect>>["call"];
  beforeAll(async () => { ({ call } = await connect()); });

  it.each(RANGES)("%s totals match a separate calculation", async (period, from, to) => {
    const [income, expense, flow, report] = await Promise.all([
      call("get_income_summary", { period }), call("get_expense_summary", { period, detail: "category" }), call("get_cash_flow", { period }), call("get_financial_report", { period }),
    ]);
    expect(income.period).toMatchObject({ start_date: from, end_date: to });
    const expected = [sum("income", from, to), sum("expense", from, to)];
    expect([income.total.minor, expense.total.minor]).toEqual(expected);
    expect([flow.income.minor, flow.expenses.minor]).toEqual(expected);
    expect([report.income.minor, report.expenses.minor]).toEqual(expected);
    expect(flow.by_interval.reduce((t: number, r: any) => t + r.net.minor, 0)).toBe(flow.net.minor);
    expect(expense.categories.reduce((t: number, r: any) => t + r.amount.minor, 0)).toBe(expected[1]);
    for (const row of expense.categories.filter((r: any) => r.category_id && r.category_id !== "deleted-category")) {
      expect(row.amount.minor).toBe(sum("expense", from, to, (l) => l.categoryId === row.category_id));
    }
  });

  it("explains every change in account balances", async () => {
    for (const [period] of RANGES) {
      const flow = await call("get_cash_flow", { period });
      const change = flow.accounts.reduce((t: number, a: any) => t + a.change.minor, 0);
      expect(change).toBe(flow.net.minor + flow.transfers.net.minor + flow.other_balance_changes.minor);
    }
  });

  it("filters by account and by parent category", async () => {
    const card = await call("get_expense_summary", { period: "this_year", account_ids: ["card"] });
    expect(card.total.minor).toBe(sum("expense", "2026-01-01", "2026-12-31", (l) => l.accountId === "card"));
    const under = new Set(["facilities", "rent", "utilities", "electric", "water", "insurance"]);
    const facilities = await call("get_expense_summary", { period: "this_year", category_ids: ["facilities"] });
    expect(facilities.total.minor).toBe(sum("expense", "2026-01-01", "2026-12-31", (l) => under.has(l.categoryId!)));
  });

  it("compares two months", async () => {
    const result = await call("get_expense_summary", { period: "last_month", compare_to: "custom", compare_start_date: "2026-03-01", compare_end_date: "2026-03-31" });
    expect(result.comparison.total.minor).toBe(sum("expense", "2026-03-01", "2026-03-31"));
    expect(result.comparison.change.minor).toBe(sum("expense", "2026-07-01", "2026-07-31") - sum("expense", "2026-03-01", "2026-03-31"));
    const previous = await call("get_expense_summary", { period: "last_quarter", compare_to: "previous_period" });
    expect(previous.comparison.period).toMatchObject({ start_date: "2026-01-01", end_date: "2026-03-31" });
    const soFar = await call("get_expense_summary", { period: "year_to_date", compare_to: "previous_period" });
    expect(soFar.comparison.period).toMatchObject({ start_date: "2025-01-01", end_date: "2025-08-12" });
    expect(soFar.comparison.total.minor).toBe(sum("expense", "2025-01-01", "2025-08-12"));
    const year = await call("get_expense_summary", { start_date: "2025-02-01", end_date: "2025-02-28", compare_to: "previous_year" });
    expect(year.comparison.period).toMatchObject({ start_date: "2024-02-01", end_date: "2024-02-29" });
  });

  it("matches Ledgerly's Home page cash", async () => {
    const result = await call("get_account_balances");
    const home = buildCashPosition(ledger.accounts, ledger.transactions, [], TODAY);
    expect([result.cash_on_hand.minor, result.after_cards.minor]).toEqual([cents(home.cashOnHand), cents(home.afterCards)]);
  });

  it.each(["monthly", "yearly"] as const)("matches the %s Budgets page, row by row", async (viewBasis) => {
    const page = buildBudgetTableRows(calculateBudgetDetails({
      activeBudgets: ledger.budgets.filter((b) => b.year === 2026), comparisonBudgets: [], transactions: ledger.transactions,
      categories: ledger.categories, forDate: new Date(2026, 7, 1), comparisonYear: undefined, viewBasis,
    }, 2025));
    const result = await call("get_budget_vs_actual", { period: viewBasis === "monthly" ? "this_month" : "this_year" });
    const rows = new Map(result.categories.map((r: any) => [r.id, r]));
    expect(page.length).toBeGreaterThan(5);
    for (const row of page) {
      const mine = rows.get(row.categoryId) as any;
      expect([row.categoryId, mine.budgeted.minor, mine.actual.minor]).toEqual([row.categoryId, row.effectiveAllocationMinor, row.totalSpendingMinor]);
    }
    const roots = page.filter((row) => !row.parentCategoryId);
    expect(result.totals.budgeted.minor).toBe(roots.reduce((t, r) => t + r.effectiveAllocationMinor, 0));
    expect(result.totals.actual.minor).toBe(roots.reduce((t, r) => t + (r.totalSpendingMinor ?? 0), 0));
  });

  it("matches Ledgerly's quarterly report", async () => {
    const result = await call("get_financial_report", { quarter: "2026-Q2" });
    const metrics = calculateQuarterlyReportMetrics({
      transactions: ledger.transactions, categories: ledger.categories, budgets: ledger.budgets, goals: [], reportYear: 2026,
      range: { from: new Date(2026, 3, 1, 12), to: new Date(2026, 5, 30, 12) }, defaultAccountId: "operating",
    });
    expect([result.income.minor, result.expenses.minor, result.net.minor]).toEqual([cents(metrics.totalIncome), cents(metrics.totalExpenses), cents(metrics.netIncome)]);
    expect(result.transaction_count).toBe(metrics.transactionCount);
    expect(result.average_monthly_net.minor).toBe(cents(metrics.kpis.averageMonthlyNet));
    expect(result.budget.budgeted.minor).toBe(cents(metrics.budgetComparisonTotals.budget));
    expect(result.budget.actual.minor).toBe(cents(metrics.budgetComparisonTotals.actual));
    expect(result.expenses_by_category.map((r: any) => r.amount.minor)).toEqual(metrics.expenseCategories.map((r) => cents(r.total)));
  });

  it.each(["last_month", "last_quarter", "this_quarter", "last_year"])("budget and report tools agree for %s", async (period) => {
    const [budget, report] = await Promise.all([call("get_budget_vs_actual", { period }), call("get_financial_report", { period })]);
    expect(report.budget.budgeted.minor).toBe(budget.totals.budgeted.minor);
    expect(report.budget.actual.minor).toBe(budget.totals.actual.minor + budget.totals.actual_not_in_any_category.minor);
  });

  it("pages through every transaction once, in order", async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    let last = "9999";
    do {
      const result = await call("get_transactions", { limit: 40, ...(cursor ? { cursor } : {}) });
      for (const row of result.transactions) {
        expect(row.date <= last).toBe(true);
        last = row.date;
        seen.push(row.id);
      }
      cursor = result.paging.next_cursor ?? undefined;
      if (!cursor) expect(seen.length).toBe(result.paging.total_matching);
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).not.toContain("removed-1");
    expect(seen).not.toContain("expected-rent");
  });

  it("searches, filters and sorts transactions", async () => {
    const found = await call("get_transactions", { search: "maple PROPERTIES", types: ["expense"], period: "this_year", sort_by: "amount", sort_order: "asc" });
    expect(found.paging.total_matching).toBe(8);
    const youth = await call("get_transactions", { category_ids: ["youth"], period: "last_month" });
    expect(youth.transactions.map((t: any) => t.id).sort()).toEqual(["supply-run-2026-07", "youth-2026-07"]);
    const range = await call("get_transactions", { min_amount_minor: 900_000, max_amount_minor: 1_000_000, period: "last_month" });
    expect(range.transactions.map((t: any) => t.id)).toEqual(["payroll-2026-07"]);
    expect((await call("get_transactions", { status: "pending" })).transactions.map((t: any) => t.id)).toEqual(["pending-1"]);
  });

  it("shows a category's share of split purchases", async () => {
    const range = { start_date: "2026-01-01", end_date: "2026-08-12" };
    for (const category_ids of [["operations"], ["youth"], ["operations", "office-supplies"], ["operations", "youth"]]) {
      const [list, total] = await Promise.all([
        call("get_transactions", { ...range, category_ids, status: "posted", limit: 100 }), call("get_expense_summary", { ...range, category_ids }),
      ]);
      expect(list.paging.next_cursor).toBeNull();
      expect(list.transactions.some((t: any) => t.is_split)).toBe(true);
      expect(list.transactions.reduce((t: number, r: any) => t + (r.is_refund ? -1 : 1) * r.amount_in_categories.minor, 0)).toBe(total.total.minor);
    }
    const [split] = (await call("get_transactions", { period: "last_month", category_ids: ["operations"], search: "office depot" })).transactions;
    expect(split.amount.minor).toBe(30_001);
    expect(split.amount_in_categories.minor).toBeLessThan(30_001);
    expect((await call("get_transactions", { period: "last_month", search: "office depot" })).transactions[0].amount_in_categories).toBeNull();
  });

  it("links splits, refunds and transfers", async () => {
    const projector = await call("get_transaction_details", { transaction_id: "projector-2026-07" });
    expect(projector.refunds).toHaveLength(1);
    expect(projector.refundable_remaining.minor).toBe(64_999);
    const refund = await call("get_transaction_details", { transaction_id: "projector-refund-2026-07" });
    expect(refund).toMatchObject({ refund_of: "projector-2026-07", transaction: { is_refund: true, category: { path: "Operations > Equipment" } } });
    expect((await call("get_transaction_details", { transaction_id: "to-savings-out-2026-07" })).transfer).toMatchObject({ direction: "out", other_account: "Reserve Savings" });
  });

  it("leaves paid bills out of what is coming up", async () => {
    const result = await call("get_recurring_transactions");
    expect(result.upcoming.map((r: any) => `${r.schedule_id} ${r.due_date}`)).toEqual([
      "r-grant 2026-08-15", "r-cleaning 2026-08-24", "r-cleaning 2026-08-31", "r-rent 2026-08-31", "r-payroll 2026-09-01", "r-cleaning 2026-09-07",
    ]);
    expect(result.upcoming_expenses.minor).toBe(1_342_500);
    const next = Object.fromEntries(result.schedules.map((s: any) => [s.id, s.next_date]));
    expect(next).toEqual({ "r-cleaning": "2026-08-24", "r-grant": "2026-08-15", "r-insurance": "2027-03-01", "r-payroll": "2026-09-01", "r-rent": "2026-08-31" });
  });

  it("lists what needs a category, with reasons", async () => {
    const result = await call("get_uncategorized_transactions");
    expect(result.count_by_reason).toEqual({ needs_category: 2, needs_review: 2, no_category: 0, missing_category: 1, split_does_not_add_up: 0 });
    expect(result.total_amount.minor).toBe(63_468);
  });

  it("reports freshness", async () => {
    expect(await call("get_data_freshness")).toMatchObject({ latest_transaction_date: "2026-08-02", days_since_latest: 10, pending_count: 1, bank_connections: [{ status: "healthy", is_stale: false }] });
  });
});
