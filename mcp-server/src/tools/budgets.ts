import { budgetAnnualMinor } from "@/lib/budget-calculations";
import { categorySubtreeIds, findCategoryByIdRecursive } from "@/lib/category-tree";
import { summarizeTransactions } from "@/lib/financial-summary";
import { moneyMinor } from "@/lib/money";
import { addReportingMonths, reportingPeriodForPreset, reportingPeriodFromMonths } from "@/lib/reporting-period";
import type { Category } from "@/types";
import * as z from "zod/v4";

import { ToolError } from "../errors";
import { budgetLines } from "../finance/budgets";
import { assertAccounts, assertCategories, byAccount, defaultAccountId, indexCategories, type CategoryInfo } from "../finance/context";
import { money, moneySchema, percent, toMinor } from "../finance/money";
import { page } from "../finance/paging";
import { cleanText } from "../finance/text";
import { accountIds, categoryIds, cursor, defineTool, limit, pagingSchema } from "./shared";

const yearSchema = z.number().int().min(2000).max(2100);
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM.");

function subtree(ids: string[] | undefined, categories: Category[], index: Map<string, CategoryInfo>) {
  assertCategories(ids, index);
  return ids ? new Set(ids.flatMap((id) => categorySubtreeIds(findCategoryByIdRecursive(id, categories)!))) : null;
}

export const getCategories = defineTool({
  name: "get_categories",
  title: "Categories",
  description: "List the income and expense categories with their IDs and full paths, such as \"Facilities > Utilities > Electric\". Use it to turn a category name into an ID. Asking other tools for a parent category includes everything under it.",
  scope: "categories:read",
  input: { type: z.enum(["income", "expense"]).optional(), search: z.string().trim().min(1).max(100).optional().describe("Words that must appear in the path."), limit: limit(200, 500), cursor },
  output: {
    categories: z.array(z.object({
      id: z.string(), name: z.string(), path: z.string(), type: z.enum(["income", "expense"]), parent_id: z.string().nullable(),
      depth: z.number().int(), has_children: z.boolean(),
    })),
    paging: pagingSchema,
  },
  async run({ type, search, limit: size, cursor: after }, { ledger }) {
    const words = search?.toLocaleLowerCase().split(/\s+/) ?? [];
    const rows = [...indexCategories(await ledger.categories()).values()]
      .filter((item) => (!type || item.type === type) && words.every((word) => item.path.toLocaleLowerCase().includes(word)));
    const { items, paging } = page(rows, size, after, { type, search });
    return {
      categories: items.map((item) => ({ id: item.id, name: item.name, path: item.path, type: item.type, parent_id: item.parentId, depth: item.depth, has_children: item.hasChildren })),
      paging,
    };
  },
});

export const getBudgets = defineTool({
  name: "get_budgets",
  title: "Budgets",
  description: "List the budgets saved for a year, as entered: amount, whether monthly or yearly, and the yearly equivalent. It has no spending; use get_budget_vs_actual for that. Do not add up the rows, because a parent budget usually already covers its children.",
  scope: "budgets:read",
  input: { year: yearSchema.optional().describe("Default: this year."), category_ids: categoryIds, limit: limit(100, 500), cursor },
  output: {
    year: z.number().int(),
    budgets: z.array(z.object({
      id: z.string(), category_id: z.string(), category: z.string(), amount: moneySchema, period: z.enum(["monthly", "yearly"]),
      month: z.number().int().nullable().describe("Set when the budget is for one month only."),
      yearly_equivalent: moneySchema,
      relation_to_children: z.enum(["covers_children", "added_to_children", "no_children"]),
      overlaps_another_budget: z.boolean().describe("More than one kind of budget exists for this category and year. Ledgerly uses month budgets first, then yearly, then monthly."),
    })),
    paging: pagingSchema,
  },
  async run(input, { ledger, today }) {
    const [categories, all] = await Promise.all([ledger.categories(), ledger.budgets()]);
    const index = indexCategories(categories);
    const wanted = subtree(input.category_ids, categories, index);
    const year = input.year ?? Number(today.slice(0, 4));
    const ofYear = all.filter((budget) => budget.year === year);
    // Several one-month budgets are one plan. Mixing kinds, or repeating one, is an overlap.
    const overlaps = (categoryId: string) => {
      const same = ofYear.filter((item) => item.categoryId === categoryId);
      const months = same.filter((item) => item.month !== undefined).map((item) => item.month);
      return months.length < same.length ? same.length > 1 : new Set(months).size < months.length;
    };
    const rows = ofYear.filter((budget) => !wanted || wanted.has(budget.categoryId))
      .map((budget) => ({ budget, id: budget.id, path: index.get(budget.categoryId)?.path ?? "Category no longer exists" }))
      .sort((a, b) => a.path.localeCompare(b.path) || (a.budget.month ?? 0) - (b.budget.month ?? 0) || a.id.localeCompare(b.id));
    const { items, paging } = page(rows, input.limit, input.cursor, { year, ids: input.category_ids });
    return {
      year,
      budgets: items.map(({ budget, path }) => ({
        id: budget.id,
        category_id: budget.categoryId,
        category: path,
        amount: money(moneyMinor(budget)),
        period: budget.period,
        month: budget.month ?? null,
        yearly_equivalent: money(budgetAnnualMinor(budget)),
        relation_to_children: !index.get(budget.categoryId)?.hasChildren ? "no_children" as const
          : budget.allocationBehavior === "additive" ? "added_to_children" as const : "covers_children" as const,
        overlaps_another_budget: overlaps(budget.categoryId),
      })),
      paging,
    };
  },
});

const BUDGET_PERIODS = { this_month: "current-month", last_month: "previous-month", this_quarter: "current-quarter", last_quarter: "previous-quarter", year_to_date: "year-to-date", this_year: "full-year", last_year: "previous-year" } as const;
const STATUSES = ["over", "approaching", "within", "no_budget"] as const;

export const getBudgetVsActual = defineTool({
  name: "get_budget_vs_actual",
  title: "Budget versus actual",
  description: "Compare budgets with actual spending by category. Use it for \"which categories are over budget?\" (status: over), \"which are close to their limit?\" (status: approaching) or \"what is left for X?\". Budgets are kept by whole month, so year_to_date runs to the end of the current month. The default is the whole current year; use this_month for monthly limits. A parent row already includes its children, so never add rows together: use totals.",
  scope: "budgets:read",
  input: {
    period: z.enum(["this_month", "last_month", "this_quarter", "last_quarter", "year_to_date", "this_year", "last_year"]).optional(),
    start_month: monthSchema.optional().describe("First month, YYYY-MM, instead of a named period."),
    end_month: monthSchema.optional().describe("Last month, YYYY-MM. Default: start_month."),
    category_ids: categoryIds,
    account_ids: accountIds,
    status: z.enum(["all", ...STATUSES]).default("all"),
    approaching_percent: z.number().min(1).max(100).default(80).describe("Percent used from which a budget counts as approaching its limit."),
    limit: limit(100, 300),
    cursor,
  },
  output: {
    period: z.object({ start_month: z.string(), end_month: z.string(), start_date: z.string(), end_date: z.string(), in_progress: z.boolean(), basis: z.enum(["monthly", "yearly"]) }),
    totals: z.object({
      budgeted: moneySchema, actual: moneySchema, remaining: moneySchema, percent_used: z.number().nullable(),
      actual_not_in_any_category: moneySchema.describe("Spending with no usable category. It is not in actual."),
    }).describe("For the whole ledger, whatever the category or status filter."),
    count_by_status: z.object({ over: z.number().int(), approaching: z.number().int(), within: z.number().int(), no_budget: z.number().int() }),
    categories: z.array(z.object({
      id: z.string(), category: z.string(), parent_id: z.string().nullable(), depth: z.number().int(),
      budgeted: moneySchema, actual: moneySchema, remaining: moneySchema.describe("Negative means over budget."), percent_used: z.number().nullable(),
      status: z.enum(STATUSES),
      budget_source: z.enum(["own_budget", "covers_children", "own_plus_children", "sum_of_children", "none"]),
      children_exceed_limit_by: moneySchema.nullable().describe("Set when the budgets under this category add up to more than its own limit."),
    })),
    paging: pagingSchema,
  },
  async run(input, { ledger, today }) {
    const [accounts, categories, budgets, all] = await Promise.all([ledger.accounts(), ledger.categories(), ledger.budgets(), ledger.transactions()]);
    const index = indexCategories(categories);
    const wanted = subtree(input.category_ids, categories, index);
    assertAccounts(input.account_ids, accounts);
    if (input.period && (input.start_month || input.end_month)) throw new ToolError("INVALID_INPUT", "Give either a named period or months, not both.");
    if (input.end_month && !input.start_month) throw new ToolError("INVALID_INPUT", "end_month needs start_month.");
    const endMonth = input.end_month ?? input.start_month;
    if (input.start_month && (endMonth! < input.start_month || endMonth! > addReportingMonths(input.start_month, 35))) {
      throw new ToolError("INVALID_INPUT", "Months must be in order and cover up to 36 months.");
    }
    const period = input.start_month
      ? reportingPeriodFromMonths(input.start_month, endMonth)
      : reportingPeriodForPreset(BUDGET_PERIODS[input.period ?? "this_year"], today);
    const transactions = byAccount(all, input.account_ids, defaultAccountId(accounts));
    const result = budgetLines({ budgets, categories, transactions, startMonth: period.startMonth, endMonth: period.endMonth });
    const totalSpending = toMinor(summarizeTransactions(
      transactions.filter(({ ledgerDate }) => ledgerDate! >= period.from && ledgerDate! <= period.to),
    ).expenses);

    // A budget saved as $0 is a limit. A category nobody budgeted is not.
    const statusOf = (budgeted: number, spent: number, hasBudget: boolean): (typeof STATUSES)[number] =>
      !hasBudget && budgeted <= 0 ? "no_budget" : spent > budgeted ? "over" : budgeted > 0 && (spent / budgeted) * 100 >= input.approaching_percent ? "approaching" : "within";
    const scoped = result.lines.filter((line) => !wanted || wanted.has(line.categoryId))
      .map((line) => ({ ...line, id: line.categoryId, status: statusOf(line.budgeted, line.spent, line.rollup !== "calculated"), label: index.get(line.categoryId)?.path ?? cleanText(line.path.join(" > "), 240) }));
    const counts = { over: 0, approaching: 0, within: 0, no_budget: 0 };
    for (const line of scoped) counts[line.status] += 1;
    const rows = scoped.filter((line) => input.status === "all" || line.status === input.status)
      .sort((a, b) => input.status === "all" ? a.label.localeCompare(b.label) : b.spent / (b.budgeted || 1) - a.spent / (a.budgeted || 1) || a.label.localeCompare(b.label));
    const { cursor: after, limit: size, ...question } = input;
    const { items, paging } = page(rows, size, after, question);
    return {
      period: { start_month: period.startMonth, end_month: period.endMonth, start_date: period.from, end_date: period.to, in_progress: period.to > today, basis: result.basis },
      totals: {
        budgeted: money(result.budgeted), actual: money(result.spent), remaining: money(result.budgeted - result.spent),
        percent_used: percent(result.spent, result.budgeted), actual_not_in_any_category: money(totalSpending - result.spent),
      },
      count_by_status: counts,
      categories: items.map((line) => ({
        id: line.categoryId, category: line.label, parent_id: line.parentId, depth: line.depth,
        budgeted: money(line.budgeted), actual: money(line.spent), remaining: money(line.budgeted - line.spent),
        percent_used: percent(line.spent, line.budgeted), status: line.status,
        budget_source: line.rollup === "explicit" ? "own_budget" as const
          : line.rollup === "parent-limit" ? "covers_children" as const
            : line.rollup === "additive" ? "own_plus_children" as const
              : line.budgeted > 0 ? "sum_of_children" as const : "none" as const,
        children_exceed_limit_by: line.overallocated > 0 ? money(line.overallocated) : null,
      })),
      paging,
    };
  },
});
