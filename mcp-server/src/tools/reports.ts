import { calculateAccountBalanceAsOf } from "@/lib/accounts";
import { latestTransactionLedgerDate } from "@/lib/financial-freshness";
import { buildFinancialCategoryBreakdown } from "@/lib/financial-category-breakdown";
import { filterTransactionsByDateRange, financialTransactionAmount } from "@/lib/financial-summary";
import { ledgerDateToDate } from "@/lib/ledger-date";
import {
  computeCategoryMovement,
  computeReportAnalytics,
  computeReportBudgets,
  fillReportPeriods,
  type ReportGranularity,
} from "@/lib/report-analytics";
import type { Account, Category, Transaction } from "@/types";
import { addDays, format } from "date-fns";
import * as z from "zod/v4";

import { ToolError } from "../errors";
import { assertAccounts, assertCategories, defaultAccountId, indexCategories, reportFilters, type ToolContext } from "../finance/context";
import { majorMoney, money, moneySchema, percent, toMinor } from "../finance/money";
import { describePeriod, periodInput, periodSchema, previousPeriod, previousYear, quarterPeriod, resolvePeriod, toRange, dateSchema, type Period } from "../finance/period";
import { cleanText } from "../finance/text";
import { isLedgerEntry } from "./transactions";
import { accountIds, categoryIds, defineTool } from "./shared";

const breakdownRow = z.object({ category_id: z.string().nullable(), category: z.string(), amount: moneySchema, percent_of_total: z.number() });
const MAX_BREAKDOWN = 100;

async function load({ ledger }: ToolContext) {
  const [accounts, categories, transactions] = await Promise.all([ledger.accounts(), ledger.categories(), ledger.transactions()]);
  return { accounts, categories, transactions, index: indexCategories(categories) };
}

function analyze(transactions: Transaction[], period: { from: string; to: string }, categories: Category[], accounts: Account[],
  filter: { account_ids?: string[]; category_ids?: string[] }, types?: ("income" | "expense")[], granularity: ReportGranularity = "month") {
  return computeReportAnalytics(transactions, toRange(period), reportFilters(filter.account_ids, filter.category_ids, types), categories, accounts, granularity, defaultAccountId(accounts));
}

function breakdown(rows: { categoryId?: string | null; label: string; amount: number; share: number }[]) {
  const describe = (row: { categoryId?: string | null; label: string; amount: number; share: number }) => ({
    category_id: row.categoryId ?? null, category: cleanText(row.label, 240), amount: majorMoney(row.amount), percent_of_total: Math.round(row.share * 10) / 10,
  });
  if (rows.length <= MAX_BREAKDOWN) return rows.map(describe);
  const rest = rows.slice(MAX_BREAKDOWN - 1);
  return [...rows.slice(0, MAX_BREAKDOWN - 1).map(describe), describe({
    label: `${rest.length} smaller categories`, amount: rest.reduce((sum, row) => sum + row.amount, 0), share: rest.reduce((sum, row) => sum + row.share, 0),
  })];
}

function summaryTool(type: "income" | "expense") {
  const word = type === "income" ? "income" : "spending";
  return defineTool({
    name: `get_${type}_summary`,
    title: type === "income" ? "Income summary" : "Expense summary",
    description: type === "income"
      ? "Total income for a period, by category, optionally compared with another period. Transfers, refunds and pending entries are not income. Default: this month."
      : "Total spending for a period, by category, optionally compared with another period. Use it for \"how much did I spend?\" and for comparing two months (compare_to: custom). Confirmed refunds reduce spending; transfers, card payments and pending entries are left out. Default: this month.",
    scope: "reports:read",
    input: {
      ...periodInput,
      account_ids: accountIds,
      category_ids: categoryIds,
      detail: z.enum(["top_level", "category"]).default("top_level").describe("top_level groups by main category. category lists each category that entries were filed under."),
      compare_to: z.enum(["none", "previous_period", "previous_year", "custom"]).default("none").describe("previous_period: the same number of whole months, or days, just before. For year_to_date it is the same dates last year."),
      compare_start_date: dateSchema.optional().describe("Only with compare_to: custom."),
      compare_end_date: dateSchema.optional().describe("Only with compare_to: custom."),
    },
    output: {
      period: periodSchema,
      total: moneySchema,
      transaction_count: z.number().int(),
      refunds_deducted: moneySchema.nullable(),
      pending_not_included: z.object({ count: z.number().int(), amount: moneySchema }),
      categories: z.array(breakdownRow),
      comparison: z.object({
        period: periodSchema, total: moneySchema, change: moneySchema.describe(`Positive means more ${word} in the main period.`), percent_change: z.number().nullable(),
        categories: z.array(z.object({ category: z.string(), current: moneySchema, comparison: moneySchema, change: moneySchema })),
      }).nullable(),
    },
    async run(input, context) {
      const { accounts, categories, transactions, index } = await load(context);
      assertAccounts(input.account_ids, accounts);
      assertCategories(input.category_ids, index);
      const { today } = context;
      const period = resolvePeriod(input, today, "this_month");
      const custom = input.compare_start_date !== undefined || input.compare_end_date !== undefined;
      if (custom !== (input.compare_to === "custom")) throw new ToolError("INVALID_INPUT", "Use compare_start_date and compare_end_date together with compare_to: custom.");

      const measure = (range: { from: string; to: string }) => {
        const lines = analyze(transactions, range, categories, accounts, input, [type]).financialTransactions;
        const rows = buildFinancialCategoryBreakdown(lines, type, categories, input.detail === "category" ? "category" : "root");
        return { lines, rows, total: lines.reduce((sum, line) => sum + toMinor(financialTransactionAmount(line)), 0) };
      };
      const current = measure(period);
      const other: Period | null = input.compare_to === "none" ? null
        : input.compare_to === "previous_period" ? previousPeriod(period)
          : input.compare_to === "previous_year" ? previousYear(period)
            : resolvePeriod({ start_date: input.compare_start_date, end_date: input.compare_end_date }, today, "this_month");
      const compared = other && measure(other);
      const toMovement = (rows: typeof current.rows) => rows.map((row) => ({ key: row.key, category: row.label, amount: row.amount, share: row.share }));

      const pendingLines = computeReportAnalytics(
        transactions.filter((item) => item.postingStatus === "pending"), toRange(period),
        { ...reportFilters(input.account_ids, input.category_ids, [type]), includePending: true }, categories, accounts, "month", defaultAccountId(accounts),
      ).financialTransactions;
      return {
        period: describePeriod(period, today),
        total: money(current.total),
        transaction_count: new Set(current.lines.map((line) => line.allocationParentId ?? line.id)).size,
        refunds_deducted: type === "expense"
          ? money(current.lines.reduce((sum, line) => sum - Math.min(0, toMinor(financialTransactionAmount(line))), 0))
          : null,
        pending_not_included: {
          count: new Set(pendingLines.map((line) => line.allocationParentId ?? line.id)).size,
          amount: money(pendingLines.reduce((sum, line) => sum + toMinor(financialTransactionAmount(line)), 0)),
        },
        categories: breakdown(current.rows),
        comparison: compared && other ? {
          period: describePeriod(other, today),
          total: money(compared.total),
          change: money(current.total - compared.total),
          percent_change: percent(current.total - compared.total, compared.total),
          categories: computeCategoryMovement(toMovement(current.rows), toMovement(compared.rows)).slice(0, 50).map((row) => ({
            category: cleanText(row.category, 240), current: majorMoney(row.current), comparison: majorMoney(row.comparison), change: majorMoney(row.change),
          })),
        } : null,
      };
    },
  });
}

export const getIncomeSummary = summaryTool("income");
export const getExpenseSummary = summaryTool("expense");

const bucketRow = z.object({ start_date: z.string().describe("First day of the bucket."), income: moneySchema, expenses: moneySchema, net: moneySchema });
const MAX_BUCKETS = 120;

function buckets(transactions: Transaction[], period: Period, categories: Category[], accounts: Account[], accountFilter: string[] | undefined, granularity: ReportGranularity) {
  const analytics = analyze(transactions, period, categories, accounts, { account_ids: accountFilter }, undefined, granularity);
  const points = fillReportPeriods(analytics.periods, toRange(period), granularity);
  if (points.length > MAX_BUCKETS) throw new ToolError("INVALID_INPUT", `That would be ${points.length} rows. Use a larger interval or a shorter period.`);
  return {
    analytics,
    rows: points.map((point) => ({
      start_date: format(new Date(point.key), "yyyy-MM-dd"), income: majorMoney(point.income), expenses: majorMoney(point.expense), net: majorMoney(point.net),
    })),
  };
}

const dayBefore = (date: string) => format(addDays(ledgerDateToDate(date), -1), "yyyy-MM-dd");

function balanceChange(accounts: Account[], transactions: Transaction[], period: Period, ids: string[] | undefined) {
  return accounts.filter((account) => !ids || ids.includes(account.id)).map((account) => {
    // Dates are passed as text. A Date here would be read in New York time and could land on the wrong day.
    const start = toMinor(calculateAccountBalanceAsOf(account, transactions, dayBefore(period.from)));
    const end = toMinor(calculateAccountBalanceAsOf(account, transactions, period.to));
    return { account, start, end };
  }).filter(({ account, start, end }) => !account.isArchived || start !== 0 || end !== 0);
}
const accountChangeRow = z.object({ id: z.string(), name: z.string(), starting_balance: moneySchema, ending_balance: moneySchema, change: moneySchema });
const describeChange = ({ account, start, end }: ReturnType<typeof balanceChange>[number]) => ({
  id: account.id, name: cleanText(account.name, 80), starting_balance: money(start), ending_balance: money(end), change: money(end - start),
});

export const getCashFlow = defineTool({
  name: "get_cash_flow",
  title: "Cash flow",
  description: "Income against expenses over time, with net and account balance changes. Use it for \"compare this year's income with expenses\" or month-by-month trends. Moving money between the person's own accounts is shown under transfers and never counts as income or spending. Default: year to date by month.",
  scope: "reports:read",
  input: { ...periodInput, account_ids: accountIds, interval: z.enum(["day", "week", "month", "quarter"]).default("month").describe("Weeks start on Monday.") },
  output: {
    period: periodSchema,
    income: moneySchema, expenses: moneySchema, net: moneySchema,
    by_interval: z.array(bucketRow),
    transfers: z.object({ into_accounts: moneySchema, out_of_accounts: moneySchema, net: moneySchema }),
    accounts: z.array(accountChangeRow),
    other_balance_changes: moneySchema.describe("Entries that moved a balance but are not in income, expenses or transfers, such as a possible transfer waiting for review."),
  },
  async run(input, context) {
    const { accounts, categories, transactions } = await load(context);
    assertAccounts(input.account_ids, accounts);
    const period = resolvePeriod(input, context.today, "year_to_date");
    const { analytics, rows } = buckets(transactions, period, categories, accounts, input.account_ids, input.interval);
    const changes = balanceChange(accounts, transactions, period, input.account_ids);
    const net = toMinor(analytics.summary.net);
    const transferNet = toMinor(analytics.transfers.net);
    return {
      period: describePeriod(period, context.today),
      income: majorMoney(analytics.summary.income), expenses: majorMoney(analytics.summary.expenses), net: money(net),
      by_interval: rows,
      transfers: { into_accounts: majorMoney(analytics.transfers.transfersIn), out_of_accounts: majorMoney(analytics.transfers.transfersOut), net: money(transferNet) },
      accounts: changes.map(describeChange),
      other_balance_changes: money(changes.reduce((sum, item) => sum + item.end - item.start, 0) - net - transferNet),
    };
  },
});

export const getFinancialReport = defineTool({
  name: "get_financial_report",
  title: "Financial report",
  description: "A complete report for a month, quarter, year or custom period: income, expenses, net, savings rate, categories, budget totals, monthly figures and account balances. Use it when someone asks for a report or overview rather than one number. For a quarter it uses the same calculation as Ledgerly's quarterly report. It does not save anything. Default: this quarter.",
  scope: "reports:read",
  input: {
    ...periodInput,
    quarter: z.string().regex(/^\d{4}-Q[1-4]$/, "Use a form like 2026-Q3.").optional().describe("A calendar quarter, such as 2026-Q3, instead of a period."),
    account_ids: accountIds,
  },
  output: {
    period: periodSchema,
    income: moneySchema, expenses: moneySchema, net: moneySchema,
    savings_rate_percent: z.number().nullable(),
    transaction_count: z.number().int(),
    average_monthly_net: moneySchema.describe("Net divided by every month in the period, including months still to come."),
    income_by_category: z.array(breakdownRow),
    expenses_by_category: z.array(breakdownRow),
    by_month: z.array(bucketRow),
    budget: z.object({ budgeted: moneySchema, actual: moneySchema.describe("All spending in the period, with or without a budget."), remaining: moneySchema, percent_used: z.number().nullable(), spending_without_a_budget: moneySchema }),
    accounts: z.array(accountChangeRow),
  },
  async run(input, context) {
    const { accounts, categories, transactions } = await load(context);
    const budgets = await context.ledger.budgets();
    assertAccounts(input.account_ids, accounts);
    if (input.quarter && (input.period || input.start_date || input.end_date)) throw new ToolError("INVALID_INPUT", "Give either a quarter or a period, not both.");
    const period = input.quarter
      ? quarterPeriod(Number(input.quarter.slice(0, 4)), Number(input.quarter.slice(6)))
      : resolvePeriod(input, context.today, "this_quarter");
    const { analytics, rows } = buckets(transactions, period, categories, accounts, input.account_ids, "month");
    const summary = computeReportBudgets(budgets, categories, analytics.financialTransactions, toRange(period));
    const income = toMinor(analytics.summary.income);
    const net = toMinor(analytics.summary.net);
    const toRows = (items: typeof analytics.incomeCategories) => breakdown(items.map((item) => ({ ...item, label: item.category })));
    return {
      period: describePeriod(period, context.today),
      income: money(income), expenses: majorMoney(analytics.summary.expenses), net: money(net),
      savings_rate_percent: percent(net, income),
      transaction_count: analytics.summary.transactionCount,
      average_monthly_net: majorMoney(analytics.summary.averageMonthlyNet),
      income_by_category: toRows(analytics.incomeCategories),
      expenses_by_category: toRows(analytics.expenseCategories),
      by_month: rows,
      budget: {
        budgeted: majorMoney(summary.budget), actual: majorMoney(summary.actual), remaining: majorMoney(summary.remaining),
        percent_used: percent(toMinor(summary.actual), toMinor(summary.budget)),
        spending_without_a_budget: majorMoney(summary.rows.find((row) => row.isUnbudgeted)?.actual ?? 0),
      },
      accounts: balanceChange(accounts, transactions, period, input.account_ids).map(describeChange),
    };
  },
});

const STALE_AFTER_HOURS = 48;

export const getDataFreshness = defineTool({
  name: "get_data_freshness",
  title: "Data freshness",
  description: "How current the records are: the latest posted transaction overall and per account, bank connection status, and how many entries are pending or need review. Check it when an answer depends on recent activity, or when a total looks low.",
  scope: "reports:read",
  input: {},
  output: {
    latest_transaction_date: z.string().nullable().describe("Date of the latest posted income or expense."),
    days_since_latest: z.number().int().nullable(),
    accounts: z.array(z.object({ id: z.string(), name: z.string(), latest_entry_date: z.string().nullable() })),
    bank_connections: z.array(z.object({ institution: z.string().nullable(), status: z.string(), last_successful_sync: z.string().nullable(), is_stale: z.boolean().describe(`No successful sync in ${STALE_AFTER_HOURS} hours.`) })),
    pending_count: z.number().int(),
  },
  async run(_input, { ledger, today, now }) {
    const [accounts, transactions, connections] = await Promise.all([ledger.accounts(), ledger.transactions(), ledger.connections()]);
    const fallback = defaultAccountId(accounts);
    const upToToday = transactions.filter((item) => item.ledgerDate! <= today);
    const latest = latestTransactionLedgerDate(upToToday);
    const posted = filterTransactionsByDateRange(upToToday.filter(isLedgerEntry));
    return {
      latest_transaction_date: latest,
      days_since_latest: latest ? Math.round((Date.parse(today) - Date.parse(latest)) / 86_400_000) : null,
      accounts: accounts.filter((account) => !account.isArchived).map((account) => ({
        id: account.id,
        name: cleanText(account.name, 80),
        latest_entry_date: posted.filter((item) => (item.accountId ?? fallback) === account.id).map((item) => item.ledgerDate!).sort().at(-1) ?? null,
      })),
      bank_connections: connections.filter((item) => item.status !== "disconnected").map((item) => ({
        institution: cleanText(item.institutionName, 80) || null,
        status: cleanText(item.status, 40),
        last_successful_sync: item.lastSuccessfulSync,
        is_stale: !item.lastSuccessfulSync || now.getTime() - Date.parse(item.lastSuccessfulSync) > STALE_AFTER_HOURS * 3_600_000,
      })),
      pending_count: transactions.filter((item) => isLedgerEntry(item) && item.postingStatus === "pending").length,
    };
  },
});
