import {
  aggregateBudgetsForView,
  type BudgetViewBasis,
} from "@/lib/budget-calculations";
import { financialReportingTransactions } from "@/lib/financial-summary";
import { signedMoneyMinor } from "@/lib/money";
import { transactionLedgerDate } from "@/lib/ledger-date";
import type { CategoryTreeItem } from "@/lib/category-tree";
import { normalizeCategoryName } from "@/lib/category-tree";
import type { Budget, Category, Transaction } from "@/types";

export type HierarchicalBudgetRollupKind =
  | "calculated"
  | "parent-limit"
  | "additive"
  | "explicit";

export type HierarchicalBudgetNode = {
  categoryId: string;
  parentCategoryId: string | null;
  depth: number;
  categoryName: string;
  categoryType: Category["type"] | "unknown";
  path: string[];
  childrenIds: string[];
  sourceBudgetIds: string[];
  representativeBudget?: Budget;
  explicitAllocationMinor: number | null;
  calculatedChildAllocationMinor: number;
  effectiveAllocationMinor: number;
  unallocatedMinor: number;
  overallocatedMinor: number;
  directSpendingMinor: number;
  descendantSpendingMinor: number;
  totalSpendingMinor: number;
  remainingMinor: number;
  percentageUtilized: number | null;
  rollupKind: HierarchicalBudgetRollupKind;
};

export type HierarchicalBudgetRollup = {
  nodes: HierarchicalBudgetNode[];
  roots: string[];
  consolidatedAllocationMinor: number;
  consolidatedSpendingMinor: number;
  rawAllocationMinor: number;
  diagnostics: string[];
};

type TreeNode = {
  id: string;
  name: string;
  type: Category["type"] | "unknown";
  parentId: string | null;
  depth: number;
  path: string[];
  childrenIds: string[];
};

function flattenCategories(categories: Category[]) {
  const nodes = new Map<string, TreeNode>();
  const roots: string[] = [];
  const diagnostics: string[] = [];

  const walk = (
    item: CategoryTreeItem,
    parentId: string | null,
    depth: number,
    path: string[],
    ancestors: Set<string>,
    type: Category["type"] | "unknown",
  ) => {
    if (!item.id) return;
    if (ancestors.has(item.id)) {
      diagnostics.push(`Category hierarchy cycle ignored at ${item.id}.`);
      return;
    }
    if (nodes.has(item.id)) {
      diagnostics.push(`Duplicate category ${item.id} ignored after its first path.`);
      return;
    }
    const node: TreeNode = {
      id: item.id,
      name: item.name,
      type,
      parentId,
      depth,
      path: [...path, item.name],
      childrenIds: [],
    };
    nodes.set(item.id, node);
    if (parentId) nodes.get(parentId)?.childrenIds.push(item.id);
    else roots.push(item.id);
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(item.id);
    for (const child of item.subCategories ?? []) {
      walk(
        child,
        item.id,
        depth + 1,
        node.path,
        nextAncestors,
        type,
      );
    }
  };

  for (const category of categories) {
    walk(category, null, 0, [], new Set(), category.type);
  }
  return { nodes, roots, diagnostics };
}

function selectedBudgetAllocations(
  budgets: Budget[],
  year: number,
  basis: BudgetViewBasis,
  month: number,
) {
  const eligible = budgets.filter((budget) => budget.year === year);
  const allocations = aggregateBudgetsForView(eligible, basis, month);
  const byCategory = new Map(allocations.map((allocation) => [allocation.budget.categoryId, allocation]));
  const rawAllocationMinor = eligible.reduce((sum, budget) => sum + (budget.amountMinor ?? Math.round(Math.abs(budget.amount) * 100)), 0);
  return { byCategory, rawAllocationMinor };
}

function transactionMinor(transaction: Transaction) {
  const minor = signedMoneyMinor(transaction);
  return transaction.refundOfTransactionId && transaction.refundStatus === "confirmed"
    ? -minor
    : minor;
}

/**
 * Computes hierarchical budget allocations and spending in integer cents.
 * Only root effective allocations are consolidated, so a parent limit and its
 * descendants can be displayed together without being counted twice.
 */
export function calculateHierarchicalBudgetRollup({
  budgets,
  categories,
  transactions = [],
  year,
  basis = "yearly",
  month = 1,
}: {
  budgets: Budget[];
  categories: Category[];
  transactions?: Transaction[];
  year: number;
  basis?: BudgetViewBasis;
  month?: number;
}): HierarchicalBudgetRollup {
  const tree = flattenCategories(categories);
  const selected = selectedBudgetAllocations(budgets, year, basis, month);
  const knownBudgetIds = new Set(tree.nodes.keys());
  const orphanRoots: string[] = [];
  for (const budget of budgets) {
    if (budget.year !== year || knownBudgetIds.has(budget.categoryId)) continue;
    const id = budget.categoryId;
    if (tree.nodes.has(id)) continue;
    tree.nodes.set(id, {
      id,
      name: "Unavailable category",
      type: "unknown",
      parentId: null,
      depth: 0,
      path: ["Unavailable category"],
      childrenIds: [],
    });
    tree.roots.push(id);
    orphanRoots.push(id);
  }

  const directSpending = new Map<string, number>();
  const categoryIdsByName = new Map<string, string[]>();
  for (const node of tree.nodes.values()) {
    const key = normalizeCategoryName(node.name).toLocaleLowerCase();
    categoryIdsByName.set(key, [...(categoryIdsByName.get(key) ?? []), node.id]);
  }
  const reportingTransactions = financialReportingTransactions(transactions);
  for (const transaction of reportingTransactions) {
    if (transaction.type !== "expense") continue;
    const categoryId = transaction.categoryId ?? (() => {
      const matches = categoryIdsByName.get(normalizeCategoryName(transaction.category).toLocaleLowerCase()) ?? [];
      return matches.length === 1 ? matches[0] : undefined;
    })();
    if (!categoryId || !tree.nodes.has(categoryId)) continue;
    const date = transactionLedgerDate(transaction);
    if (!date.startsWith(`${year}-`)) continue;
    if (basis === "monthly" && Number(date.slice(5, 7)) !== month) continue;
    directSpending.set(
      categoryId,
      (directSpending.get(categoryId) ?? 0) + transactionMinor(transaction),
    );
  }

  const computed = new Map<string, HierarchicalBudgetNode>();
  const visiting = new Set<string>();
  const calculate = (id: string): HierarchicalBudgetNode => {
    const existing = computed.get(id);
    if (existing) return existing;
    const node = tree.nodes.get(id);
    if (!node) throw new Error(`Unknown category ${id}.`);
    if (visiting.has(id)) {
      tree.diagnostics.push(`Category hierarchy cycle ignored while calculating ${id}.`);
      return {
        categoryId: id,
        parentCategoryId: node.parentId,
        depth: node.depth,
        categoryName: node.name,
        categoryType: node.type,
        path: node.path,
        childrenIds: [],
        sourceBudgetIds: [],
        explicitAllocationMinor: null,
        calculatedChildAllocationMinor: 0,
        effectiveAllocationMinor: 0,
        unallocatedMinor: 0,
        overallocatedMinor: 0,
        directSpendingMinor: directSpending.get(id) ?? 0,
        descendantSpendingMinor: 0,
        totalSpendingMinor: directSpending.get(id) ?? 0,
        remainingMinor: 0,
        percentageUtilized: null,
        rollupKind: "calculated",
      };
    }
    visiting.add(id);
    const children = node.childrenIds.map(calculate);
    visiting.delete(id);
    const allocation = selected.byCategory.get(id);
    const explicit = allocation?.amountMinor ?? null;
    const childAllocation = children.reduce((sum, child) => sum + child.effectiveAllocationMinor, 0);
    const hasChildren = children.length > 0;
    const behavior = allocation?.budget.allocationBehavior === "additive" ? "additive" : "limit";
    const effective = explicit === null
      ? childAllocation
      : hasChildren && behavior === "additive"
        ? explicit + childAllocation
        : explicit;
    const direct = directSpending.get(id) ?? 0;
    const descendant = children.reduce((sum, child) => sum + child.totalSpendingMinor, 0);
    const total = direct + descendant;
    const unallocated = explicit !== null && hasChildren && behavior === "limit"
      ? Math.max(explicit - childAllocation, 0)
      : 0;
    const overallocated = explicit !== null && hasChildren && behavior === "limit"
      ? Math.max(childAllocation - explicit, 0)
      : 0;
    const rollupKind: HierarchicalBudgetRollupKind = explicit === null
      ? "calculated"
      : hasChildren && behavior === "additive"
        ? "additive"
        : hasChildren
          ? "parent-limit"
          : "explicit";
    const result: HierarchicalBudgetNode = {
      categoryId: id,
      parentCategoryId: node.parentId,
      depth: node.depth,
      categoryName: node.name,
      categoryType: node.type,
      path: node.path,
      childrenIds: node.childrenIds,
      sourceBudgetIds: allocation?.sourceBudgetIds ?? [],
      representativeBudget: allocation?.budget,
      explicitAllocationMinor: explicit,
      calculatedChildAllocationMinor: childAllocation,
      effectiveAllocationMinor: effective,
      unallocatedMinor: unallocated,
      overallocatedMinor: overallocated,
      directSpendingMinor: direct,
      descendantSpendingMinor: descendant,
      totalSpendingMinor: total,
      remainingMinor: effective - total,
      percentageUtilized: effective > 0 ? (total / effective) * 100 : null,
      rollupKind,
    };
    computed.set(id, result);
    return result;
  };

  const allNodes = tree.roots.map(calculate);
  for (const id of tree.nodes.keys()) calculate(id);
  const nodes = [...computed.values()].filter((node) => {
    if (node.explicitAllocationMinor !== null || node.effectiveAllocationMinor !== 0 || node.totalSpendingMinor !== 0) return true;
    return node.childrenIds.some((childId) => computed.get(childId)?.effectiveAllocationMinor !== 0);
  });
  const rootNodes = allNodes.filter((node) => nodes.some((candidate) => candidate.categoryId === node.categoryId));
  return {
    nodes,
    roots: rootNodes.map((node) => node.categoryId),
    consolidatedAllocationMinor: rootNodes.reduce((sum, node) => sum + node.effectiveAllocationMinor, 0),
    consolidatedSpendingMinor: rootNodes.reduce((sum, node) => sum + node.totalSpendingMinor, 0),
    rawAllocationMinor: selected.rawAllocationMinor,
    diagnostics: [...tree.diagnostics, ...(orphanRoots.length > 0 ? [`${orphanRoots.length} budget category reference(s) were unavailable.`] : [])],
  };
}

export function sumBudgetRowsWithoutHierarchy(budgets: Budget[], year?: number) {
  return budgets
    .filter((budget) => year === undefined || budget.year === year)
    .reduce((sum, budget) => sum + (budget.amountMinor ?? Math.round(Math.abs(budget.amount) * 100)), 0);
}
