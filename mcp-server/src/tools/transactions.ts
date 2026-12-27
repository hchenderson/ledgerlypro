import { isFinancialTransaction, isRecurringExpectationTransaction, transactionBalanceDeltaMinor } from "@/lib/accounts";
import { isTransactionReviewable } from "@/lib/categorization";
import { moneyMinor } from "@/lib/money";
import { refundableAmount } from "@/lib/refunds";
import { allocationsAreComplete, expandTransactionAllocations } from "@/lib/transaction-allocations";
import { filterTransactionsByCategory } from "@/lib/transaction-category-filter";
import type { Account, Category, Transaction } from "@/types";
import * as z from "zod/v4";

import { ToolError } from "../errors";
import { assertAccounts, assertCategories, byAccount, defaultAccountId, describeCategory, indexCategories } from "../finance/context";
import { majorMoney, money, moneySchema } from "../finance/money";
import { page } from "../finance/paging";
import { describePeriod, periodInput, periodSchema, resolvePeriod } from "../finance/period";
import { cleanText } from "../finance/text";
import { accountIds, categoryIds, categoryRef, cursor, defineTool, limit, pagingSchema } from "./shared";

const row = z.object({
  id: z.string(),
  date: z.string(),
  description: z.string(),
  merchant: z.string().nullable(),
  type: z.enum(["income", "expense", "transfer"]),
  amount: moneySchema.describe("The whole transaction, always positive. See type for the direction."),
  amount_in_categories: moneySchema.nullable().describe("Only with category_ids: the part filed under those categories. For a split it can be less than amount, so use this one for category questions."),
  effect_on_balance: moneySchema.describe("Signed change to the account. Zero while pending."),
  account: z.object({ id: z.string(), name: z.string() }).nullable(),
  category: categoryRef.nullable(),
  is_split: z.boolean(),
  is_refund: z.boolean().describe("A confirmed refund. Reports count it as less spending, not as income."),
  status: z.enum(["posted", "pending"]),
  counts_in_reports: z.boolean().describe("False for transfers, pending entries and possible transfers."),
});

/** Entries the bank removed, and scheduled entries that never happened, are not transactions. */
export const isLedgerEntry = (transaction: Transaction) =>
  transaction.postingStatus !== "removed" && !transaction.providerRemovedAt && !isRecurringExpectationTransaction(transaction);

/** How much of a transaction is filed under any of the chosen categories, by the same rule the filter uses. */
const amountInCategories = (transaction: Transaction, ids: string[], categories: Category[]) =>
  expandTransactionAllocations(transaction)
    .filter((line) => ids.some((id) => filterTransactionsByCategory([line], id, categories).length > 0))
    .reduce((sum, line) => sum + moneyMinor(line), 0);

function describe(transaction: Transaction, accounts: Account[], categories: Category[], categoryIds?: string[]): z.input<typeof row> {
  const account = accounts.find((item) => item.id === (transaction.accountId ?? defaultAccountId(accounts)));
  const isSplit = Boolean(transaction.allocations?.length);
  // A refund carries the purchase's expense category, though the bank entry is a credit.
  const [line] = isSplit ? [transaction] : expandTransactionAllocations(transaction);
  return {
    id: transaction.id,
    date: transaction.ledgerDate!,
    description: cleanText(transaction.description),
    merchant: cleanText(transaction.merchantName) || null,
    type: transaction.type,
    amount: money(moneyMinor(transaction)),
    amount_in_categories: categoryIds ? money(amountInCategories(transaction, categoryIds, categories)) : null,
    effect_on_balance: money(transactionBalanceDeltaMinor(transaction)),
    account: account ? { id: account.id, name: cleanText(account.name, 80) } : null,
    category: isSplit ? null : describeCategory(line, categories),
    is_split: isSplit,
    is_refund: Boolean(transaction.refundOfTransactionId && transaction.refundStatus === "confirmed"),
    status: transaction.postingStatus === "pending" ? "pending" : "posted",
    counts_in_reports: isFinancialTransaction(transaction),
  };
}

const sorters = {
  date: (a: Transaction, b: Transaction) => a.ledgerDate!.localeCompare(b.ledgerDate!),
  amount: (a: Transaction, b: Transaction) => moneyMinor(a) - moneyMinor(b),
  description: (a: Transaction, b: Transaction) => a.description.localeCompare(b.description),
};

export const getTransactions = defineTool({
  name: "get_transactions",
  title: "Transactions",
  description: "Find individual transactions by date, account, category, type, amount or words in the description. Newest first, one page at a time. For totals, use get_expense_summary, get_income_summary or get_cash_flow instead of adding up rows. Without dates it searches the whole ledger.",
  scope: "transactions:read",
  input: {
    ...periodInput,
    account_ids: accountIds,
    category_ids: categoryIds,
    types: z.array(z.enum(["income", "expense", "transfer"])).min(1).max(3).optional(),
    status: z.enum(["posted", "pending", "all"]).default("all"),
    search: z.string().trim().min(1).max(100).optional().describe("Words that must all appear in the description, merchant or category."),
    min_amount_minor: z.number().int().min(0).optional().describe("Smallest amount, in cents."),
    max_amount_minor: z.number().int().min(0).optional().describe("Largest amount, in cents."),
    sort_by: z.enum(["date", "amount", "description"]).default("date"),
    sort_order: z.enum(["asc", "desc"]).default("desc"),
    limit: limit(25, 100),
    cursor,
  },
  output: { period: periodSchema.nullable(), transactions: z.array(row), paging: pagingSchema },
  async run(input, { ledger, today }) {
    const [accounts, categories, all] = await Promise.all([ledger.accounts(), ledger.categories(), ledger.transactions()]);
    assertAccounts(input.account_ids, accounts);
    assertCategories(input.category_ids, indexCategories(categories));
    if (input.min_amount_minor !== undefined && input.max_amount_minor !== undefined && input.min_amount_minor > input.max_amount_minor) {
      throw new ToolError("INVALID_INPUT", "min_amount_minor is larger than max_amount_minor.");
    }
    const period = input.period || input.start_date || input.end_date ? resolvePeriod(input, today, "this_month") : null;
    let rows = byAccount(all.filter(isLedgerEntry), input.account_ids, defaultAccountId(accounts));
    if (period) rows = rows.filter(({ ledgerDate }) => ledgerDate! >= period.from && ledgerDate! <= period.to);
    if (input.types) rows = rows.filter(({ type }) => input.types!.includes(type));
    if (input.status !== "all") rows = rows.filter(({ postingStatus }) => (postingStatus === "pending") === (input.status === "pending"));
    if (input.min_amount_minor !== undefined) rows = rows.filter((item) => moneyMinor(item) >= input.min_amount_minor!);
    if (input.max_amount_minor !== undefined) rows = rows.filter((item) => moneyMinor(item) <= input.max_amount_minor!);
    if (input.category_ids) {
      const matches = new Set(input.category_ids.flatMap((id) => filterTransactionsByCategory(rows, id, categories).map((item) => item.id)));
      rows = rows.filter((item) => matches.has(item.id));
    }
    if (input.search) {
      const words = input.search.toLocaleLowerCase().split(/\s+/);
      rows = rows.filter((item) => {
        const text = [item.description, item.merchantName, item.category, describeCategory(item, categories)?.path, ...(item.allocations ?? []).map((line) => line.category)].join(" ").toLocaleLowerCase();
        return words.every((word) => text.includes(word));
      });
    }
    const direction = input.sort_order === "asc" ? 1 : -1;
    rows = [...rows].sort((a, b) => direction * sorters[input.sort_by](a, b) || a.id.localeCompare(b.id));
    const { cursor: after, limit: size, ...question } = input;
    const result = page(rows, size, after, question);
    return {
      period: period && describePeriod(period, today),
      transactions: result.items.map((item) => describe(item, accounts, categories, input.category_ids)),
      paging: result.paging,
    };
  },
});

export const getTransactionDetails = defineTool({
  name: "get_transaction_details",
  title: "Transaction details",
  description: "Get everything about one transaction: its split lines, linked refunds, the other side of a transfer and review status. Needs an ID from get_transactions or get_uncategorized_transactions.",
  scope: "transactions:read",
  input: { transaction_id: z.string().min(1).max(200) },
  output: {
    transaction: row,
    splits: z.array(z.object({ category: categoryRef.nullable(), amount: moneySchema })),
    split_adds_up: z.boolean().nullable(),
    refund_of: z.string().nullable(),
    refunds: z.array(z.object({ id: z.string(), date: z.string(), amount: moneySchema })),
    refundable_remaining: moneySchema.nullable(),
    transfer: z.object({ direction: z.enum(["in", "out"]), other_transaction_id: z.string().nullable(), other_account: z.string().nullable() }).nullable(),
    recurring_schedule_id: z.string().nullable(),
    authorized_date: z.string().nullable(),
    review_status: z.string().nullable(),
    possible_transfer: z.boolean(),
  },
  async run({ transaction_id }, { ledger }) {
    const [accounts, categories, all] = await Promise.all([ledger.accounts(), ledger.categories(), ledger.transactions()]);
    const transaction = all.find((item) => item.id === transaction_id);
    if (!transaction || !isLedgerEntry(transaction)) throw new ToolError("NOT_FOUND", "No transaction with that ID in this ledger.");
    const refunds = all.filter((item) => item.refundOfTransactionId === transaction.id && item.refundStatus === "confirmed" && isLedgerEntry(item));
    const other = transaction.linkedTransactionId ? all.find((item) => item.id === transaction.linkedTransactionId) : undefined;
    const splits = transaction.allocations?.length ? expandTransactionAllocations(transaction) : [];
    return {
      transaction: describe(transaction, accounts, categories),
      splits: splits.map((line) => ({ category: describeCategory(line, categories), amount: money(moneyMinor(line)) })),
      split_adds_up: splits.length > 0 ? allocationsAreComplete(moneyMinor(transaction) / 100, transaction.allocations) : null,
      refund_of: transaction.refundOfTransactionId ?? null,
      refunds: refunds.map((item) => ({ id: item.id, date: item.ledgerDate!, amount: money(moneyMinor(item)) })),
      refundable_remaining: transaction.type === "expense" ? majorMoney(refundableAmount(transaction, refunds)) : null,
      transfer: transaction.type === "transfer" && transaction.transferDirection ? {
        direction: transaction.transferDirection,
        other_transaction_id: other?.id ?? null,
        other_account: cleanText(accounts.find((account) => account.id === other?.accountId)?.name, 80) || null,
      } : null,
      recurring_schedule_id: transaction.recurringTransactionId ?? null,
      authorized_date: cleanText(transaction.authorizedDate, 40) || null,
      review_status: cleanText(transaction.categorizationStatus, 40) || null,
      possible_transfer: Boolean(transaction.possibleTransfer),
    };
  },
});

const REASONS = ["needs_category", "needs_review", "no_category", "missing_category", "split_does_not_add_up"] as const;

function reviewReason(transaction: Transaction, categories: Category[]): (typeof REASONS)[number] | null {
  if (transaction.type === "transfer") return null;
  // The first two are exactly what Ledgerly's review page lists.
  if (isTransactionReviewable(transaction)) return transaction.categorizationStatus === "needs-review" ? "needs_review" : "needs_category";
  const lines = expandTransactionAllocations(transaction);
  if (transaction.allocations?.length && !allocationsAreComplete(moneyMinor(transaction) / 100, transaction.allocations)) return "split_does_not_add_up";
  const statuses = lines.map((line) => describeCategory(line, categories)?.status);
  if (statuses.includes("unresolved")) return "missing_category";
  return statuses.includes("uncategorized") ? "no_category" : null;
}

export const getUncategorizedTransactions = defineTool({
  name: "get_uncategorized_transactions",
  title: "Uncategorized transactions",
  description: "List transactions that still need a category or a second look, with the reason for each. needs_category and needs_review match Ledgerly's review page. The others have no category, a deleted category, or split lines that do not add up. Without dates it checks the whole ledger.",
  scope: "transactions:read",
  input: { ...periodInput, account_ids: accountIds, limit: limit(25, 100), cursor },
  output: {
    period: periodSchema.nullable(),
    total_amount: moneySchema.describe("Sum of all matching amounts, ignoring direction."),
    count_by_reason: z.object(Object.fromEntries(REASONS.map((reason) => [reason, z.number().int()])) as Record<(typeof REASONS)[number], z.ZodNumber>),
    transactions: z.array(row.extend({ reason: z.enum(REASONS) })),
    paging: pagingSchema,
  },
  async run(input, { ledger, today }) {
    const [accounts, categories, all] = await Promise.all([ledger.accounts(), ledger.categories(), ledger.transactions()]);
    assertAccounts(input.account_ids, accounts);
    const period = input.period || input.start_date || input.end_date ? resolvePeriod(input, today, "this_month") : null;
    const counts = Object.fromEntries(REASONS.map((reason) => [reason, 0])) as Record<(typeof REASONS)[number], number>;
    let total = 0;
    const rows = byAccount(all.filter(isLedgerEntry), input.account_ids, defaultAccountId(accounts))
      .filter(({ ledgerDate }) => !period || (ledgerDate! >= period.from && ledgerDate! <= period.to))
      .flatMap((transaction) => {
        const reason = reviewReason(transaction, categories);
        if (!reason) return [];
        counts[reason] += 1;
        total += moneyMinor(transaction);
        return [{ id: transaction.id, transaction, reason }];
      })
      .sort((a, b) => sorters.date(b.transaction, a.transaction) || a.id.localeCompare(b.id));
    const { cursor: after, limit: size, ...question } = input;
    const result = page(rows, size, after, question);
    return {
      period: period && describePeriod(period, today),
      total_amount: money(total),
      count_by_reason: counts,
      transactions: result.items.map(({ transaction, reason }) => ({ ...describe(transaction, accounts, categories), reason })),
      paging: result.paging,
    };
  },
});
