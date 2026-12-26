import { categorizeTransaction, isTransactionFinalized } from "@/lib/categorization";
import type { CategoryTreeItem } from "@/lib/category-tree";
import { transactionLedgerDate } from "@/lib/ledger-date";
import { minorToMajor, moneyMinor } from "@/lib/money";
import type { CategorizationRule, Category, Transaction } from "@/types";

/** One decision as Claude returns it. `ref` and `category` are keys we made up for the request. */
export interface ClaudeDecision {
  ref: string;
  kind: "category" | "transfer" | "refund" | "unsure";
  category: string | null;
  confidence: "high" | "medium" | "low";
  reason: string;
}

export interface CategoryOption {
  key: string;
  id: string;
  path: string;
  type: Category["type"];
}

/** What to do with one entry once Claude's answer has been checked. */
export interface ClaudeOutcome {
  transactionId: string;
  apply: boolean;
  kind: ClaudeDecision["kind"];
  categoryId?: string;
  categoryName?: string;
  confidence: ClaudeDecision["confidence"];
  reason: string;
}

export const claudeDecisionId = (transactionId: string) => `claude-${transactionId}`;

/**
 * Only a posted bank entry that nobody and nothing has classified. Anything the owner chose,
 * a rule set, rules disagree on, the bank flagged as a transfer, or that is split, linked to a
 * schedule or linked to a refund is left alone.
 */
export function canClaudeCategorize(transaction: Transaction, rules: CategorizationRule[]) {
  if (
    transaction.provider !== "plaid" ||
    transaction.type === "transfer" ||
    transaction.possibleTransfer ||
    transaction.classificationLocked ||
    transaction.categoryId ||
    transaction.categorizationStatus !== "needs-categorization" ||
    transaction.categorizationSource !== "uncategorized" ||
    transaction.allocations?.length ||
    transaction.recurringOccurrenceId ||
    transaction.refundOfTransactionId ||
    !isTransactionFinalized(transaction)
  ) {
    return false;
  }
  const byRule = categorizeTransaction(transaction, rules);
  return byRule.source !== "rule" && !byRule.conflictRuleIds;
}

export function categoryOptions(categories: Category[]): CategoryOption[] {
  const options: CategoryOption[] = [];
  const walk = (item: CategoryTreeItem, type: Category["type"], parents: string[]) => {
    const names = [...parents, item.name];
    if (item.name.trim().toLowerCase() !== "uncategorized") {
      options.push({ key: "", id: item.id, path: names.join(" > "), type });
    }
    item.subCategories?.forEach((child) => walk(child, type, names));
  };
  categories.forEach((category) => walk(category, category.type, []));
  return options
    .sort((left, right) => left.type.localeCompare(right.type) || left.path.localeCompare(right.path) || left.id.localeCompare(right.id))
    .map((option, index) => ({ ...option, key: `c${index + 1}` }));
}

/** Card, account and reference numbers add nothing to a category, so they are never sent. */
export const maskNumbers = (text: string) =>
  text.replace(/\d(?:[\s-]?\d){3,}/g, "#").replace(/\S+@\S+/g, "[email]").slice(0, 200);

/** The whole of what leaves Ledgerly for each entry. No account, owner or record ids. */
export function describeEntries(transactions: Transaction[]) {
  return transactions.map((transaction, index) => ({
    ref: `t${index + 1}`,
    direction: transaction.type === "income" ? "money in" : "money out",
    amount: minorToMajor(moneyMinor(transaction)).toFixed(2),
    date: transactionLedgerDate(transaction),
    merchant: transaction.merchantName ? maskNumbers(transaction.merchantName) : null,
    bankText: maskNumbers(transaction.providerDescription ?? transaction.description),
    bankCategory: transaction.providerCategoryDetailed ?? transaction.providerCategoryPrimary ?? null,
  }));
}

/** How the owner has filed the same merchants before, most frequent first. */
export function ownerExamples(history: Transaction[], options: CategoryOption[]) {
  const keyById = new Map(options.map((option) => [option.id, option.key]));
  const counts = new Map<string, { merchant: string; category: string; times: number }>();
  for (const transaction of history) {
    const category = transaction.categoryId && keyById.get(transaction.categoryId);
    const chosenByOwner = transaction.classificationLocked && transaction.categorizationSource === "manual";
    if (!category || !chosenByOwner || !transaction.merchantName || transaction.type === "transfer") continue;
    const merchant = maskNumbers(transaction.merchantName);
    const id = `${merchant}\n${category}`;
    const entry = counts.get(id) ?? { merchant, category, times: 0 };
    entry.times += 1;
    counts.set(id, entry);
  }
  return [...counts.values()].sort((left, right) => right.times - left.times || left.merchant.localeCompare(right.merchant));
}

/**
 * Turn Claude's answer into outcomes. A category is applied only when it is one of the owner's,
 * is the right kind for the money's direction, and Claude is sure. Everything else becomes a
 * suggestion. Unknown and repeated refs are dropped, so a bad answer changes nothing.
 */
export function readDecisions(
  decisions: ClaudeDecision[],
  transactions: Transaction[],
  options: CategoryOption[],
): ClaudeOutcome[] {
  const optionByKey = new Map(options.map((option) => [option.key, option]));
  const seen = new Map<string, number>();
  decisions.forEach(({ ref }) => seen.set(ref, (seen.get(ref) ?? 0) + 1));
  return transactions.flatMap((transaction, index): ClaudeOutcome[] => {
    const ref = `t${index + 1}`;
    const decision = decisions.find((item) => item.ref === ref);
    if (!decision || seen.get(ref) !== 1) return [];
    const option = decision.category ? optionByKey.get(decision.category) : undefined;
    const usable = option?.type === transaction.type ? option : undefined;
    const kind = decision.kind === "category" && !usable ? "unsure" : decision.kind;
    return [{
      transactionId: transaction.id,
      apply: kind === "category" && decision.confidence === "high",
      kind,
      ...(usable && (kind === "category" || kind === "unsure") ? { categoryId: usable.id, categoryName: usable.path } : {}),
      confidence: decision.confidence,
      reason: decision.reason.trim().slice(0, 200),
    }];
  });
}
