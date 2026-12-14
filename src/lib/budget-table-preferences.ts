export type BudgetTableDensity = "compact" | "comfortable";

export type BudgetTablePreferences = {
  expandedCategoryIds: string[];
  visibleColumns: string[];
  density: BudgetTableDensity;
};

export const DEFAULT_BUDGET_TABLE_PREFERENCES: BudgetTablePreferences = {
  expandedCategoryIds: [],
  visibleColumns: ["budgeted", "actual", "remaining", "utilized", "status", "actions"],
  density: "comfortable",
};

export function normalizeBudgetTablePreferences(value: unknown): BudgetTablePreferences {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const expandedCategoryIds = Array.isArray(input.expandedCategoryIds)
    ? input.expandedCategoryIds.filter((id): id is string => typeof id === "string").slice(0, 1000)
    : [];
  const visibleColumns = Array.isArray(input.visibleColumns)
    ? input.visibleColumns.filter((column): column is string => typeof column === "string").slice(0, 20)
    : DEFAULT_BUDGET_TABLE_PREFERENCES.visibleColumns;
  return {
    expandedCategoryIds,
    visibleColumns: visibleColumns.length ? [...new Set(visibleColumns)] : DEFAULT_BUDGET_TABLE_PREFERENCES.visibleColumns,
    density: input.density === "compact" ? "compact" : "comfortable",
  };
}
