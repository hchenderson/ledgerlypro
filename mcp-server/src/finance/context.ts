import type { CategoryTreeItem } from "@/lib/category-tree";
import { resolveFinancialCategory } from "@/lib/financial-category-breakdown";
import type { ReportFilterConfiguration } from "@/lib/report-analytics";
import type { Account, Category, Transaction } from "@/types";

import type { LedgerSnapshot } from "../data/reader";
import { ToolError } from "../errors";
import { cleanText } from "./text";

export interface ToolContext {
  ledger: LedgerSnapshot;
  /** Today's date in the owner's reporting time zone. */
  today: string;
  now: Date;
}

export interface CategoryInfo {
  id: string;
  name: string;
  path: string;
  type: "income" | "expense";
  parentId: string | null;
  depth: number;
  hasChildren: boolean;
}

export function indexCategories(categories: Category[]): Map<string, CategoryInfo> {
  const index = new Map<string, CategoryInfo>();
  const walk = (item: CategoryTreeItem, type: "income" | "expense", parent: CategoryInfo | null) => {
    if (!item.id || index.has(item.id)) return;
    const name = cleanText(item.name, 80);
    const info: CategoryInfo = {
      id: item.id, name, type, path: parent ? `${parent.path} > ${name}` : name,
      parentId: parent?.id ?? null, depth: parent ? parent.depth + 1 : 0, hasChildren: Boolean(item.subCategories?.length),
    };
    index.set(item.id, info);
    item.subCategories?.forEach((child) => walk(child, type, info));
  };
  categories.forEach((category) => walk(category, category.type, null));
  return index;
}

/** The account Ledgerly gives an entry that names none. */
export function defaultAccountId(accounts: Account[]): string | undefined {
  return (accounts.find((account) => account.isDefault) ?? accounts.find((account) => !account.isArchived))?.id;
}

function assertKnown(ids: string[] | undefined, known: { has(id: string): boolean }, what: string, tool: string) {
  const unknown = ids?.filter((id) => !known.has(id)) ?? [];
  if (unknown.length > 0) throw new ToolError("NOT_FOUND", `No ${what} with that ID in this ledger: ${unknown.map((id) => cleanText(id, 40)).join(", ")}. Use ${tool} to find IDs.`);
}

export const assertAccounts = (ids: string[] | undefined, accounts: Account[]) =>
  assertKnown(ids, new Set(accounts.map((account) => account.id)), "account", "get_accounts");
export const assertCategories = (ids: string[] | undefined, index: Map<string, CategoryInfo>) =>
  assertKnown(ids, index, "category", "get_categories");

export function byAccount(transactions: Transaction[], accountIds: string[] | undefined, fallback: string | undefined) {
  if (!accountIds?.length) return transactions;
  const wanted = new Set(accountIds);
  return transactions.filter((transaction) => wanted.has(transaction.accountId ?? fallback ?? ""));
}

/** The same settings Ledgerly's quarterly report uses: posted income and expenses only. */
export function reportFilters(accountIds: string[] = [], categoryIds: string[] = [], types: ("income" | "expense")[] = ["income", "expense"]): ReportFilterConfiguration {
  return {
    accountIds,
    transactionTypes: types,
    includedCategoryKeys: categoryIds.flatMap((id) => [`income:${id}`, `expense:${id}`]),
    excludedCategoryKeys: [],
    includePending: false,
    includeTransfers: true,
  };
}

export function describeCategory(transaction: Pick<Transaction, "type" | "category" | "categoryId">, categories: Category[]) {
  const resolved = resolveFinancialCategory(transaction, categories);
  return resolved
    ? { id: resolved.categoryId, path: cleanText(resolved.label, 240), status: resolved.status }
    : null;
}
