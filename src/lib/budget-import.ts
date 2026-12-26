import {
  buildCategorySelectorOptions,
  type CategorySelectorOption,
} from "@/lib/category-selector";
import { buildCategoryPathLabel } from "@/lib/category-tree";
import { minorToMajor, moneyMinor, parseMoneyToMinor } from "@/lib/money";
import {
  budgetAnnualMinor,
  budgetMonthlyMinor,
  canonicalBudgetAllocationFields,
} from "@/lib/budget-calculations";
import {
  calculateHierarchicalBudgetRollup,
  sumBudgetRowsWithoutHierarchy,
} from "@/lib/hierarchical-budget";
import type { Budget, Category } from "@/types";

export type BudgetImportMode = "create-only" | "update-only" | "create-and-update";
export type BudgetImportStatus =
  | "new"
  | "update"
  | "unchanged"
  | "duplicate"
  | "conflict"
  | "unmatched"
  | "category-required"
  | "invalid"
  | "skipped";

export type BudgetImportMapping = {
  categoryPath: string;
  category: string;
  subcategory: string;
  categoryId: string;
  amount: string;
  period: string;
  year: string;
  month: string;
  budgetId: string;
  allocationType: string;
  allocationBehavior: string;
  monthColumns: Partial<Record<number, string>>;
};

export type BudgetImportDefaults = {
  year?: number;
  period?: Budget["period"];
};

export type BudgetImportRow = {
  rowNumber: number;
  raw: Record<string, string>;
  categoryLabel: string;
  categoryId?: string;
  categoryMatch?: "exact" | "probable" | "manual";
  amountMinor?: number;
  period?: Budget["period"];
  year?: number;
  month?: number;
  allocationType?: "independent" | "subtotal";
  allocationBehavior?: "limit" | "additive";
  skipped?: boolean;
  error?: string;
};

export type PlannedBudgetRow = BudgetImportRow & {
  status: BudgetImportStatus;
  message?: string;
  existingBudget?: Budget;
  budget?: Omit<Budget, "id">;
  identityKey?: string;
  /** The file has both this category and its lines, and does not say how they add up. */
  needsParentChoice?: boolean;
};

export type BudgetImportPlan = {
  mode: BudgetImportMode;
  rows: PlannedBudgetRow[];
  counts: {
    create: number;
    update: number;
    unchanged: number;
    duplicate: number;
    skipped: number;
    invalid: number;
  };
  totals: {
    existingMinor: number;
    proposedMinor: number;
    netChangeMinor: number;
    rawExistingMinor: number;
    rawProposedMinor: number;
    consolidatedExistingMinor: number;
    consolidatedProposedMinor: number;
  };
  hierarchyDiagnostics: string[];
};

export const BUDGET_IMPORT_TEMPLATE =
  "Category Path,Amount,Period,Year,Month,Allocation Type,Allocation Behavior,Budget ID\n";

export const BUDGET_IMPORT_EXAMPLE = [
  "Category Path,Amount,Period,Year,Month,Allocation Type,Allocation Behavior,Budget ID",
  "01 Building > General Building > Building Insurance,12500.00,yearly,2027,,independent,limit,",
  "01 Building > General Building > Building Supplies,3500.00,yearly,2027,,independent,limit,",
  "01 Building > Utilities > Electricity,500.00,monthly,2027,1,independent,limit,",
  "01 Building > Utilities > Electricity,550.00,monthly,2027,2,independent,limit,",
].join("\n") + "\n";

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

const HEADER_ALIASES: Record<keyof Omit<BudgetImportMapping, "monthColumns">, string[]> = {
  categoryPath: ["category path", "category hierarchy", "full category", "path"],
  category: ["category", "expense category", "account"],
  subcategory: ["subcategory", "sub-category", "department"],
  categoryId: ["category id", "category identifier", "categoryid"],
  amount: ["amount", "budget", "allocation", "budgeted amount", "annual budget"],
  period: ["period", "frequency", "budget period"],
  year: ["year", "fiscal year", "budget year"],
  month: ["month", "budget month"],
  budgetId: ["budget id", "budget identifier", "id"],
  allocationType: ["allocation type", "row type", "subtotal"],
  allocationBehavior: ["allocation behavior", "budget behavior", "parent behavior", "limit or additive"],
};

function normalized(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase()
    .replace(/[›→/|]+/g, ">")
    .replace(/\s*>\s*/g, ">")
    .replace(/\s+/g, " ");
}

function compact(value: string): string {
  return normalized(value).replace(/[^a-z0-9]+/g, "");
}

export function suggestBudgetColumnMapping(headers: string[]): BudgetImportMapping {
  const mapping: BudgetImportMapping = {
    categoryPath: "",
    category: "",
    subcategory: "",
    categoryId: "",
    amount: "",
    period: "",
    year: "",
    month: "",
    budgetId: "",
    allocationType: "",
    allocationBehavior: "",
    monthColumns: {},
  };
  const normalizedHeaders = headers.map((header) => ({ header, key: compact(header) }));
  const fields = Object.keys(HEADER_ALIASES) as Array<keyof typeof HEADER_ALIASES>;
  const claimed = new Set<string>();
  const claim = (matches: (key: string, alias: string) => boolean) => {
    for (const field of fields) {
      if (mapping[field]) continue;
      const aliases = HEADER_ALIASES[field].map(compact);
      const match = normalizedHeaders.find(({ header, key }) => !claimed.has(header) && aliases.some((alias) => matches(key, alias)));
      if (!match) continue;
      mapping[field] = match.header;
      claimed.add(match.header);
    }
  };
  // Exact names first, so a loose match can never take a column that belongs to another field.
  claim((key, alias) => key === alias);
  claim((key, alias) => alias.length > 4 && key.includes(alias));
  headers.forEach((header) => {
    const key = compact(header);
    const monthIndex = MONTH_NAMES.findIndex((month) => key === month || key.startsWith(month));
    if (monthIndex >= 0) mapping.monthColumns[monthIndex + 1] = header;
  });
  if (Object.keys(mapping.monthColumns).length > 0) mapping.amount = "";
  return mapping;
}

export function parseBudgetPeriod(value: string): Budget["period"] {
  const valueKey = normalized(value);
  if (["month", "monthly", "recurring monthly"].includes(valueKey)) return "monthly";
  if (["year", "yearly", "annual", "annually"].includes(valueKey)) return "yearly";
  throw new Error(`Unsupported budget period “${value}”. Use Monthly or Annual.`);
}

function parseYear(value: string): number {
  if (!/^\d{4}$/.test(value.trim())) throw new Error("Year must be a four-digit calendar year.");
  const year = Number(value);
  if (year < 1900 || year > 2200) throw new Error("Year must be between 1900 and 2200.");
  return year;
}

function parseMonth(value: string): number {
  const trimmed = normalized(value);
  const numeric = Number(trimmed);
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= 12) return numeric;
  const monthIndex = MONTH_NAMES.indexOf(trimmed);
  if (monthIndex >= 0) return monthIndex + 1;
  throw new Error(`Month “${value}” is not valid. Use 1-12 or a month name.`);
}

function parseBudgetAmount(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) throw new Error("Amount is blank; leave a row out or enter zero explicitly.");
  const cleaned = trimmed
    .replace(/^\((.*)\)$/, "-$1")
    .replace(/[$€£,\s]/g, "");
  const minor = parseMoneyToMinor(cleaned);
  if (minor < 0) throw new Error("Budget allocations cannot be negative.");
  return minor;
}

/** Public boundary parser for review-screen edits and non-React tests. */
export function parseBudgetAmountToMinor(value: string): number {
  return parseBudgetAmount(value);
}

function parseAllocationType(value: string): "independent" | "subtotal" | undefined {
  const key = normalized(value);
  if (!key) return undefined;
  if (["subtotal", "total", "parent total", "summary"].includes(key)) return "subtotal";
  if (["independent", "allocation", "budget"].includes(key)) return "independent";
  throw new Error(`Allocation type “${value}” is not recognized. Use Independent or Subtotal.`);
}

function parseAllocationBehavior(value: string): "limit" | "additive" | undefined {
  const key = normalized(value);
  if (!key) return undefined;
  if (["limit", "parent limit", "overarching", "overarching limit"].includes(key)) return "limit";
  if (["additive", "additional", "additional allocation"].includes(key)) return "additive";
  throw new Error(`Allocation behavior “${value}” is not recognized. Use Limit or Additive.`);
}

export function parseBudgetRows(
  records: Record<string, string>[],
  mapping: BudgetImportMapping,
  defaults: BudgetImportDefaults = {},
  categories: Category[] = [],
): BudgetImportRow[] {
  const options = buildCategorySelectorOptions(categories, "expense");
  return records.map((raw, index) => {
    const row: BudgetImportRow = {
      rowNumber: index + 2,
      raw,
      categoryLabel: "",
    };
    try {
      const pathValue = mapping.categoryPath ? raw[mapping.categoryPath]?.trim() : "";
      const categoryValue = mapping.category ? raw[mapping.category]?.trim() : "";
      const subcategoryValue = mapping.subcategory ? raw[mapping.subcategory]?.trim() : "";
      const categoryIdValue = mapping.categoryId ? raw[mapping.categoryId]?.trim() : "";
      row.categoryLabel = pathValue || [categoryValue, subcategoryValue].filter(Boolean).join(" > ") || categoryIdValue;
      if (!row.categoryLabel) throw new Error("Category is required.");

      const yearValue = mapping.year ? raw[mapping.year]?.trim() : "";
      row.year = yearValue ? parseYear(yearValue) : defaults.year;
      if (!row.year) throw new Error("Year is required. Select a budget year before continuing.");

      const periodValue = mapping.period ? raw[mapping.period]?.trim() : "";
      row.period = periodValue ? parseBudgetPeriod(periodValue) : defaults.period;
      if (!row.period) throw new Error("Period is required. Select Monthly or Annual before continuing.");

      const typeValue = mapping.allocationType ? raw[mapping.allocationType]?.trim() : "";
      row.allocationType = typeValue ? parseAllocationType(typeValue) : undefined;
      const behaviorValue = mapping.allocationBehavior ? raw[mapping.allocationBehavior]?.trim() : "";
      row.allocationBehavior = behaviorValue ? parseAllocationBehavior(behaviorValue) : undefined;

      const monthValue = mapping.month ? raw[mapping.month]?.trim() : "";
      row.month = monthValue ? parseMonth(monthValue) : undefined;

      const monthEntries = Object.entries(mapping.monthColumns)
        .filter((entry): entry is [string, string] => Boolean(entry[1] && raw[entry[1]]?.trim() !== ""));
      if (monthEntries.length > 0) {
        if (row.period !== "monthly") throw new Error("Monthly matrix columns require a Monthly period.");
        if (mapping.month) throw new Error("Use either a Month column or month-name columns, not both.");
        // The matrix is expanded into one logical row per month by the caller.
        // The first nonblank value is retained here; expandMonthlyMatrixRows does the full expansion.
        const [month, header] = monthEntries[0];
        row.month = Number(month);
        row.amountMinor = parseBudgetAmount(raw[header]);
      } else {
        if (row.month !== undefined && row.period !== "monthly") {
          throw new Error("A Month value can only be used with a Monthly period.");
        }
        if (!mapping.amount) throw new Error("Amount is required for this CSV format.");
        row.amountMinor = parseBudgetAmount(raw[mapping.amount] ?? "");
      }

      const normalizedLabel = normalized(row.categoryLabel);
      const idMatch = categoryIdValue ? options.filter((option) => option.id === categoryIdValue) : [];
      const exact = options.filter((option) => normalized(option.path.join(" > ")) === normalizedLabel);
      const leaf = options.filter((option) => normalized(option.name) === normalizedLabel || normalized(option.name) === normalizedLabel.split(">").at(-1));
      const candidates = idMatch.length ? idMatch : exact.length ? exact : leaf;
      if (candidates.length === 1) {
        row.categoryId = candidates[0].id;
        row.categoryMatch = exact.length ? "exact" : "probable";
      } else if (candidates.length > 1) {
        row.error = `Category “${row.categoryLabel}” is ambiguous; choose the full hierarchy.`;
      }
    } catch (error) {
      row.error = error instanceof Error ? error.message : "Invalid budget row.";
    }
    return row;
  });
}

export function expandMonthlyMatrixRows(
  records: Record<string, string>[],
  mapping: BudgetImportMapping,
  defaults: BudgetImportDefaults = {},
  categories: Category[] = [],
): BudgetImportRow[] {
  const hasMatrix = Object.values(mapping.monthColumns).some(Boolean);
  if (!hasMatrix) return parseBudgetRows(records, mapping, defaults, categories);
  const rows: BudgetImportRow[] = [];
  records.forEach((raw, index) => {
    const parsed = parseBudgetRows([raw], mapping, defaults, categories)[0];
    const monthEntries = Object.entries(mapping.monthColumns)
      .filter((entry): entry is [string, string] => Boolean(entry[1] && raw[entry[1]]?.trim() !== ""));
    if (monthEntries.length === 0) {
      rows.push({ ...parsed, rowNumber: index + 2 });
      return;
    }
    // Each month is read on its own, so one bad cell never affects the others.
    monthEntries.forEach(([month]) => {
      const [parsedMonth] = parseBudgetRows([onlyMonth(raw, mapping, Number(month))], mapping, defaults, categories);
      rows.push({ ...parsedMonth, raw, rowNumber: index + 2, month: Number(month) });
    });
  });
  return rows;
}

function onlyMonth(raw: Record<string, string>, mapping: BudgetImportMapping, month: number) {
  const others = Object.entries(mapping.monthColumns)
    .filter(([candidate, header]) => header && Number(candidate) !== month)
    .map(([, header]) => [header as string, ""]);
  return { ...raw, ...Object.fromEntries(others) } as Record<string, string>;
}

/** Re-reads one row after its amount is corrected, keeping choices made during review. */
export function editBudgetImportAmount(
  row: BudgetImportRow,
  text: string,
  mapping: BudgetImportMapping,
  defaults: BudgetImportDefaults = {},
  categories: Category[] = [],
): BudgetImportRow {
  const monthHeader = row.month === undefined ? undefined : mapping.monthColumns[row.month];
  const header = monthHeader || mapping.amount;
  if (!text.trim() || !header) return { ...row, amountMinor: undefined, error: "Enter an amount, or 0 for a zero budget." };
  const raw = { ...row.raw, [header]: text };
  const source = monthHeader && row.month !== undefined ? onlyMonth(raw, mapping, row.month) : raw;
  const [next] = parseBudgetRows([source], mapping, defaults, categories);
  const manual = row.categoryMatch === "manual";
  return {
    ...next,
    raw,
    rowNumber: row.rowNumber,
    month: row.month ?? next.month,
    skipped: row.skipped,
    allocationType: row.allocationType ?? next.allocationType,
    allocationBehavior: row.allocationBehavior ?? next.allocationBehavior,
    ...(manual ? {
      categoryId: row.categoryId,
      categoryMatch: "manual" as const,
      error: next.amountMinor === undefined ? next.error : undefined,
    } : {}),
  };
}

export function budgetIdentityKey(input: Pick<Budget, "categoryId" | "period" | "year" | "month">): string {
  return [input.categoryId, input.period, input.year, input.month ?? "recurring"].join("|");
}

/** Stable IDs make a retry idempotent even if the first batch acknowledged
 * before the live budget listener refreshed the review plan. */
export function budgetImportDocumentId(identityKey: string): string {
  return `import-${encodeURIComponent(identityKey)}`.slice(0, 1490);
}

function rowBudget(row: BudgetImportRow, existing?: Budget): Omit<Budget, "id"> | undefined {
  if (!row.categoryId || row.amountMinor === undefined || !row.period || !row.year) return undefined;
  return {
    categoryId: row.categoryId,
    ...canonicalBudgetAllocationFields(row.amountMinor, row.period, row.month),
    period: row.period,
    year: row.year,
    ...(row.month === undefined ? {} : { month: row.month }),
    ...((row.allocationBehavior ?? existing?.allocationBehavior) ? { allocationBehavior: row.allocationBehavior ?? existing?.allocationBehavior } : {}),
    isFavorite: existing?.isFavorite ?? false,
  };
}

export function planBudgetImport(
  rows: BudgetImportRow[],
  existingBudgets: Budget[],
  mode: BudgetImportMode,
  categories: Category[] = [],
): BudgetImportPlan {
  const existingByIdentity = new Map(existingBudgets.map((budget) => [budgetIdentityKey(budget), budget]));
  const seen = new Set<string>();
  const plannedRows: PlannedBudgetRow[] = rows.map((row) => {
    if (row.skipped) return { ...row, status: "skipped", message: "You left this row out." };
    if (row.error) return { ...row, status: "invalid", message: row.error };
    if (!row.categoryId || row.amountMinor === undefined || !row.period || !row.year) {
      return { ...row, status: "category-required", message: "No matching expense category." };
    }
    const identityKey = budgetIdentityKey({ categoryId: row.categoryId, period: row.period, year: row.year, month: row.month });
    if (seen.has(identityKey)) return { ...row, status: "duplicate", message: "Same category and period as an earlier row.", identityKey };
    seen.add(identityKey);
    const exactExistingBudget = existingByIdentity.get(identityKey);
    const equivalentExistingBudget = exactExistingBudget ?? existingBudgets.find((candidate) => {
      if (candidate.categoryId !== row.categoryId || candidate.year !== row.year || row.month !== undefined || candidate.month !== undefined) return false;
      const incomingAnnual = row.period === "yearly" ? row.amountMinor! : row.amountMinor! * 12;
      return budgetAnnualMinor(candidate) === incomingAnnual;
    });
    const existingBudget = equivalentExistingBudget;
    const budget = rowBudget(row, existingBudget);
    if (!budget) return { ...row, status: "invalid", message: "Ledgerly cannot store this row.", identityKey };
    if (!existingBudget) {
      return mode === "update-only"
        ? { ...row, status: "unmatched", message: "There is no existing budget to update.", identityKey, budget }
        : { ...row, status: "new", identityKey, budget };
    }
    const incomingAnnual = row.period === "yearly" ? row.amountMinor : row.amountMinor * 12;
    const equivalentAmount = budgetAnnualMinor(existingBudget) === incomingAnnual;
    const sameBehavior = !row.allocationBehavior || row.allocationBehavior === (existingBudget.allocationBehavior ?? "limit");
    if (sameBehavior && (moneyMinor(existingBudget) === row.amountMinor || equivalentAmount)) {
      return { ...row, status: "unchanged", existingBudget, identityKey, budget, message: equivalentExistingBudget && !exactExistingBudget ? "The same amount is already saved for a different period." : undefined };
    }
    return mode === "create-only"
      ? { ...row, status: "conflict", message: "This budget already exists with a different amount.", existingBudget, identityKey, budget }
      : { ...row, status: "update", existingBudget, identityKey, budget };
  });

  const parentIds = new Set(
    plannedRows
      .filter((row) => row.categoryId)
      .filter((row, _, all) => all.some((candidate) => candidate.categoryId && candidate.categoryId !== row.categoryId && candidate.categoryLabel.startsWith(`${row.categoryLabel} >`)))
      .map((row) => row.categoryId),
  );
  const rowsWithParentWarnings = plannedRows.map((row) => {
    if (row.status === "new" || row.status === "update" || row.status === "unchanged") {
      const isParent = row.categoryId && parentIds.has(row.categoryId);
      if (isParent && !row.allocationType) {
        return { ...row, status: "conflict" as const, needsParentChoice: true, message: "The file also has rows for categories under this one." };
      }
    }
    return row;
  });
  const reconciled = rowsWithParentWarnings.filter((row) =>
    row.status !== "invalid" && row.status !== "category-required" && row.status !== "duplicate" && row.status !== "unmatched" && row.status !== "skipped",
  );
  const existingMinor = reconciled.reduce((sum, row) => sum + (row.existingBudget ? moneyMinor(row.existingBudget) : 0), 0);
  const proposedMinor = reconciled.reduce((sum, row) => sum + (row.budget ? moneyMinor(row.budget) : row.existingBudget ? moneyMinor(row.existingBudget) : 0), 0);
  const counts = {
    create: rowsWithParentWarnings.filter((row) => row.status === "new").length,
    update: rowsWithParentWarnings.filter((row) => row.status === "update").length,
    unchanged: rowsWithParentWarnings.filter((row) => row.status === "unchanged").length,
    duplicate: rowsWithParentWarnings.filter((row) => row.status === "duplicate").length,
    skipped: rowsWithParentWarnings.filter((row) => ["conflict", "unmatched", "skipped"].includes(row.status)).length,
    invalid: rowsWithParentWarnings.filter((row) => ["invalid", "category-required"].includes(row.status)).length,
  };
  const plannedById = new Map(existingBudgets.map((budget) => [budget.id, budget]));
  // Only rows that will be saved may change the total.
  for (const row of rowsWithParentWarnings) {
    if (!row.budget || (row.status !== "new" && row.status !== "update")) continue;
    const id = row.existingBudget?.id ?? budgetImportDocumentId(row.identityKey ?? `${row.categoryId}|${row.period}|${row.year}|${row.month ?? "recurring"}`);
    plannedById.set(id, { ...row.budget, id });
  }
  const years = new Set([
    ...existingBudgets.map((budget) => budget.year),
    ...reconciled.flatMap((row) => row.year === undefined ? [] : [row.year]),
  ]);
  const consolidatedExistingMinor = categories.length === 0
    ? existingMinor
    : [...years].reduce((sum, year) => sum + calculateHierarchicalBudgetRollup({ budgets: existingBudgets, categories, year }).consolidatedAllocationMinor, 0);
  const consolidatedProposedMinor = categories.length === 0
    ? proposedMinor
    : [...years].reduce((sum, year) => sum + calculateHierarchicalBudgetRollup({ budgets: [...plannedById.values()], categories, year }).consolidatedAllocationMinor, 0);
  const hierarchyDiagnostics = categories.length === 0 ? [] : [...years].flatMap((year) => calculateHierarchicalBudgetRollup({ budgets: [...plannedById.values()], categories, year }).diagnostics);
  return {
    mode,
    rows: rowsWithParentWarnings,
    counts,
    totals: {
      existingMinor,
      proposedMinor,
      netChangeMinor: proposedMinor - existingMinor,
      rawExistingMinor: sumBudgetRowsWithoutHierarchy(existingBudgets),
      rawProposedMinor: sumBudgetRowsWithoutHierarchy([...plannedById.values()]),
      consolidatedExistingMinor,
      consolidatedProposedMinor,
    },
    hierarchyDiagnostics,
  };
}

export function budgetImportRowsToWrite(plan: BudgetImportPlan): PlannedBudgetRow[] {
  return plan.rows.filter((row) => row.status === "new" || row.status === "update");
}

function csvCell(value: string | number): string {
  const text = String(value);
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function exportBudgetsCsv(budgets: Budget[], categories: Category[]): string {
  const header = ["Budget ID", "Category Path", "Category ID", "Amount", "Period", "Month", "Year", "Allocation Type", "Allocation Behavior", "Monthly Equivalent", "Yearly Equivalent", "Original Basis"];
  const rows = budgets.map((budget) => [
    budget.id,
    buildCategoryPathLabel(budget.categoryId, categories) ?? "Unknown Category",
    budget.categoryId,
    minorToMajor(moneyMinor(budget)).toFixed(2),
    budget.period,
    budget.month ?? "",
    budget.year,
    budget.month === undefined ? "independent" : "independent",
    budget.allocationBehavior ?? "limit",
    minorToMajor(budgetMonthlyMinor(budget, budget.month ?? 1)).toFixed(2),
    minorToMajor(budgetAnnualMinor(budget)).toFixed(2),
    budget.period,
  ]);
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

export function formatBudgetImportSummary(plan: BudgetImportPlan): string {
  return `${plan.counts.create} created, ${plan.counts.update} updated, ${plan.counts.unchanged} unchanged, ${plan.counts.duplicate} duplicate, ${plan.counts.skipped} skipped, ${plan.counts.invalid} invalid.`;
}

export function categoryOptionsForBudgetImport(categories: Category[]): CategorySelectorOption[] {
  return buildCategorySelectorOptions(categories, "expense");
}
