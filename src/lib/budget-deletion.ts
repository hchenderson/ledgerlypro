import type { Budget } from "@/types";

export type BudgetDeletionScope = "selected" | "year" | "all";

export function deletionTargetBudgets(
  budgets: Budget[],
  scope: BudgetDeletionScope,
  selectedIds: string[] = [],
  year?: number,
): Budget[] {
  const selected = new Set(selectedIds);
  if (scope === "selected") return budgets.filter((budget) => selected.has(budget.id));
  if (scope === "year") return budgets.filter((budget) => budget.year === year);
  return [...budgets];
}

export function deletionConfirmationPhrase(scope: BudgetDeletionScope, year?: number): string {
  return scope === "all" ? "DELETE ALL BUDGETS" : scope === "year" ? `DELETE BUDGETS FOR ${year}` : "DELETE SELECTED BUDGETS";
}

export function chunkBudgetIds(ids: string[], size = 400): string[][] {
  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += size) chunks.push(ids.slice(index, index + size));
  return chunks;
}

export function sameBudgetIdSet(first: string[], second: string[]): boolean {
  const left = [...new Set(first)].sort();
  const right = [...new Set(second)].sort();
  return left.length === right.length && left.every((id, index) => id === right[index]);
}
