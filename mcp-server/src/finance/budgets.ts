import { calculateHierarchicalBudgetRollup, type HierarchicalBudgetNode } from "@/lib/hierarchical-budget";
import { reportingPeriodFromMonths } from "@/lib/reporting-period";
import type { Budget, Category, Transaction } from "@/types";

export interface BudgetLine {
  categoryId: string;
  parentId: string | null;
  depth: number;
  path: string[];
  type: HierarchicalBudgetNode["categoryType"];
  rollup: HierarchicalBudgetNode["rollupKind"];
  budgeted: number;
  spent: number;
  direct: number;
  unallocated: number;
  overallocated: number;
}

/**
 * Ledgerly's own hierarchy calculation, run the way its Budget Portal does: a full
 * calendar year uses the yearly figures, anything else adds up whole months.
 */
export function budgetLines({ budgets, categories, transactions, startMonth, endMonth }: {
  budgets: Budget[]; categories: Category[]; transactions: Transaction[]; startMonth: string; endMonth: string;
}) {
  const { months } = reportingPeriodFromMonths(startMonth, endMonth);
  const fullYear = months.length === 12 && months[0].month === 1;
  const steps = fullYear
    ? [{ year: months[0].year, basis: "yearly" as const, month: 1 }]
    : months.map(({ year, month }) => ({ year, basis: "monthly" as const, month }));

  const lines = new Map<string, BudgetLine>();
  let missingCategories = 0;
  for (const step of steps) {
    const { nodes } = calculateHierarchicalBudgetRollup({ budgets, categories, transactions, ...step });
    missingCategories = Math.max(missingCategories, nodes.filter((node) => node.categoryType === "unknown").length);
    for (const node of nodes) {
      const line = lines.get(node.categoryId) ?? {
        categoryId: node.categoryId, parentId: node.parentCategoryId, depth: node.depth, path: node.path, type: node.categoryType,
        rollup: node.rollupKind, budgeted: 0, spent: 0, direct: 0, unallocated: 0, overallocated: 0,
      };
      // A category with its own budget in any month is not merely a sum of its children.
      if (line.rollup === "calculated") line.rollup = node.rollupKind;
      line.budgeted += node.effectiveAllocationMinor;
      line.spent += node.totalSpendingMinor;
      line.direct += node.directSpendingMinor;
      line.unallocated += node.unallocatedMinor;
      line.overallocated += node.overallocatedMinor;
      lines.set(node.categoryId, line);
    }
  }
  const expense = [...lines.values()].filter((line) => line.type === "expense");
  // Only top-level lines are added up, because a parent already includes its children.
  const roots = expense.filter((line) => line.parentId === null);
  return {
    lines: expense,
    budgeted: roots.reduce((sum, line) => sum + line.budgeted, 0),
    spent: roots.reduce((sum, line) => sum + line.spent, 0),
    missingCategories,
    basis: fullYear ? "yearly" as const : "monthly" as const,
  };
}
