import type { BudgetDetails } from "@/lib/budget-analytics";

export type BudgetTableFilter =
  | "all"
  | "assigned"
  | "unassigned"
  | "over-budget"
  | "under-budget"
  | "overallocated"
  | "unallocated"
  | "zero"
  | "calculated"
  | "explicit";

export type BudgetTableSort =
  | "hierarchy"
  | "name"
  | "budgeted"
  | "actual"
  | "remaining"
  | "utilized";

export type BudgetTableRow = BudgetDetails & {
  effectiveAllocationMinor: number;
  remainingMinor: number;
  pathLabel: string;
  leafName: string;
  contextLabel: string;
  isCalculated: boolean;
  hasChildren: boolean;
};

function compareNumber(first: number, second: number): number {
  return first === second ? 0 : first < second ? -1 : 1;
}

export function buildBudgetTableRows(details: BudgetDetails[]): BudgetTableRow[] {
  const children = new Set(
    details
      .map((detail) => detail.parentCategoryId)
      .filter((id): id is string => Boolean(id)),
  );

  return details.map((detail) => {
    const path = detail.categoryName.split(" > ").filter(Boolean);
    return {
      ...detail,
      effectiveAllocationMinor: detail.effectiveAllocationMinor ?? detail.amountMinor ?? 0,
      remainingMinor: detail.remainingMinor ?? Math.round(detail.remaining * 100),
      pathLabel: path.join(" › "),
      leafName: path.at(-1) ?? detail.categoryName,
      contextLabel: path.length > 1 ? path.slice(0, -1).reverse().join(" › ") : "Top-level category",
      isCalculated: detail.rollupKind === "calculated" || (detail.sourceBudgetIds?.length ?? 0) === 0,
      hasChildren: children.has(detail.categoryId),
    };
  });
}

export function budgetTableMatchesSearch(row: BudgetTableRow, query: string): boolean {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = [row.categoryName, row.pathLabel, row.categoryId, row.leafName, row.contextLabel]
    .join(" ")
    .toLocaleLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function budgetTableMatchesFilter(row: BudgetTableRow, filter: BudgetTableFilter): boolean {
  switch (filter) {
    case "assigned": return !row.isCalculated;
    case "unassigned": return row.isCalculated;
    case "over-budget": return row.remaining < 0;
    case "under-budget": return row.remaining >= 0 && row.effectiveAllocationMinor > 0;
    case "overallocated": return (row.overallocatedMinor ?? 0) > 0;
    case "unallocated": return (row.unallocatedMinor ?? 0) > 0;
    case "zero": return row.effectiveAllocationMinor === 0;
    case "calculated": return row.isCalculated;
    case "explicit": return !row.isCalculated;
    default: return true;
  }
}

export function filterBudgetTableRows(
  rows: BudgetTableRow[],
  query: string,
  filter: BudgetTableFilter,
): BudgetTableRow[] {
  const matching = new Set(
    rows.filter((row) => budgetTableMatchesSearch(row, query) && budgetTableMatchesFilter(row, filter))
      .map((row) => row.categoryId),
  );
  if (matching.size === 0) return [];
  const byId = new Map(rows.map((row) => [row.categoryId, row]));
  for (const row of rows) {
    if (!matching.has(row.categoryId)) continue;
    let parent = row.parentCategoryId;
    while (parent) {
      matching.add(parent);
      parent = byId.get(parent)?.parentCategoryId;
    }
  }
  return rows.filter((row) => matching.has(row.categoryId));
}

export function sortBudgetTableRows(rows: BudgetTableRow[], sort: BudgetTableSort): BudgetTableRow[] {
  if (sort === "hierarchy") return [...rows].sort((a, b) => a.pathLabel.localeCompare(b.pathLabel, undefined, { numeric: true }));
  const value = (row: BudgetTableRow): string | number => {
    switch (sort) {
      case "name": return row.leafName;
      case "budgeted": return row.effectiveAllocationMinor;
      case "actual": return row.totalSpendingMinor ?? 0;
      case "remaining": return row.remaining;
      case "utilized": return row.progress;
      default: return row.pathLabel;
    }
  };
  return [...rows].sort((a, b) => typeof value(a) === "number"
    ? compareNumber(value(b) as number, value(a) as number)
    : String(value(a)).localeCompare(String(value(b)), undefined, { numeric: true }));
}

export function visibleBudgetTableRows(
  rows: BudgetTableRow[],
  expandedCategoryIds: ReadonlySet<string>,
): BudgetTableRow[] {
  const byId = new Map(rows.map((row) => [row.categoryId, row]));
  return rows.filter((row) => {
    let parent = row.parentCategoryId;
    while (parent) {
      if (!expandedCategoryIds.has(parent)) return false;
      parent = byId.get(parent)?.parentCategoryId;
    }
    return true;
  });
}

export function defaultExpandedCategoryIds(rows: BudgetTableRow[]): Set<string> {
  return new Set(rows.filter((row) => row.depth === 0 && row.hasChildren).map((row) => row.categoryId));
}

export function budgetTableSelectionIds(rows: BudgetTableRow[]): string[] {
  return [...new Set(rows.flatMap((row) => row.isCalculated ? [] : row.sourceBudgetIds ?? []))];
}
