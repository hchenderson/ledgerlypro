import { describe, expect, it } from "vitest";

import {
  BUDGET_IMPORT_EXAMPLE,
  budgetImportDocumentId,
  expandMonthlyMatrixRows,
  exportBudgetsCsv,
  parseBudgetRows,
  planBudgetImport,
  suggestBudgetColumnMapping,
} from "@/lib/budget-import";
import { calculateBudgetDetails } from "@/lib/budget-analytics";
import type { Budget, Category } from "@/types";

const categories: Category[] = [
  {
    id: "building",
    name: "01 Building",
    type: "expense",
    subCategories: [
      {
        id: "general-building",
        name: "General Building",
        subCategories: [
          { id: "insurance", name: "Building Insurance" },
          { id: "supplies", name: "Building Supplies" },
        ],
      },
      {
        id: "utilities",
        name: "Utilities",
        subCategories: [{ id: "electricity", name: "Electricity" }],
      },
    ],
  },
];

const baseMapping = suggestBudgetColumnMapping([
  "Category Path", "Amount", "Period", "Year", "Month", "Allocation Type", "Budget ID",
]);

describe("budget CSV import", () => {
  it("suggests mappings for the standard format and preserves exact cents", () => {
    const rows = parseBudgetRows([
      {
        "Category Path": "01 Building > General Building > Building Insurance",
        Amount: "$12,500.00",
        Period: "Annual",
        Year: "2027",
        Month: "",
        "Allocation Type": "Independent",
        "Budget ID": "",
      },
    ], baseMapping, {}, categories);
    expect(rows[0]).toMatchObject({
      categoryId: "insurance",
      amountMinor: 1_250_000,
      period: "yearly",
      year: 2027,
      categoryMatch: "exact",
    });
    expect(rows[0].error).toBeUndefined();
  });

  it("parses explicit parent-limit and additive behavior without treating source type as additive", () => {
    const mapping = suggestBudgetColumnMapping(["Category", "Amount", "Period", "Year", "Allocation Type", "Allocation Behavior"]);
    const rows = parseBudgetRows([
      { Category: "Utilities", Amount: "12000.00", Period: "yearly", Year: "2027", "Allocation Type": "Independent", "Allocation Behavior": "Limit" },
      { Category: "Electricity", Amount: "6500.00", Period: "yearly", Year: "2027", "Allocation Type": "Independent", "Allocation Behavior": "Additional" },
    ], mapping, {}, categories);
    expect(rows.map((row) => row.allocationBehavior)).toEqual(["limit", "additive"]);
  });

  it("does not confuse subcategory or budget identifier headers with primary fields", () => {
    const mapping = suggestBudgetColumnMapping(["Subcategory", "Category", "Category ID", "Budget ID", "Budgeted Amount", "Period", "Year"]);
    expect(mapping.category).toBe("Category");
    expect(mapping.subcategory).toBe("Subcategory");
    expect(mapping.categoryId).toBe("Category ID");
    expect(mapping.budgetId).toBe("Budget ID");
    expect(mapping.amount).toBe("Budgeted Amount");
  });

  it("expands monthly matrices without multiplying annual totals", () => {
    const mapping = suggestBudgetColumnMapping([
      "Category", "Year", "January", "February", "March",
    ]);
    const rows = expandMonthlyMatrixRows([
      { Category: "Electricity", Year: "2027", January: "500.00", February: "550.00", March: "", },
    ], mapping, { period: "monthly" }, categories);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => [row.month, row.amountMinor])).toEqual([
      [1, 50_000],
      [2, 55_000],
    ]);
    expect(rows.every((row) => row.period === "monthly" && row.year === 2027)).toBe(true);
  });

  it("rejects fractional cents and missing year/period instead of guessing", () => {
    const mapping = suggestBudgetColumnMapping(["Category", "Amount", "Period", "Year"]);
    const fractional = parseBudgetRows([
      { Category: "Electricity", Amount: "1.005", Period: "monthly", Year: "2027" },
    ], mapping, {}, categories);
    const missingContext = parseBudgetRows([
      { Category: "Electricity", Amount: "1.00", Period: "", Year: "" },
    ], mapping, {}, categories);
    expect(fractional[0].error).toContain("no more than two decimal places");
    expect(missingContext[0].error).toContain("Year is required");
  });

  it("plans creates, updates, unchanged rows, and duplicate identities", () => {
    const rows = parseBudgetRows([
      { "Category Path": "01 Building > Utilities > Electricity", Amount: "500.00", Period: "monthly", Year: "2027", Month: "", "Allocation Type": "Independent", "Budget ID": "" },
      { "Category Path": "01 Building > General Building > Building Insurance", Amount: "12500.00", Period: "yearly", Year: "2027", Month: "", "Allocation Type": "Independent", "Budget ID": "" },
      { "Category Path": "01 Building > Utilities > Electricity", Amount: "500.00", Period: "monthly", Year: "2027", Month: "", "Allocation Type": "Independent", "Budget ID": "" },
    ], baseMapping, {}, categories);
    const existing: Budget[] = [{
      id: "existing-electricity",
      categoryId: "electricity",
      amount: 400,
      amountMinor: 40_000,
      currency: "USD",
      period: "monthly",
      year: 2027,
    }];
    const plan = planBudgetImport(rows, existing, "create-and-update");
    expect(plan.counts).toMatchObject({ create: 1, update: 1, duplicate: 1 });
    expect(plan.rows[0].status).toBe("update");
    expect(plan.totals.netChangeMinor).toBe(1_250_000 + 10_000);
  });

  it("uses a stable document ID for retry-safe new allocations", () => {
    const identity = "electricity|monthly|2027|1";
    expect(budgetImportDocumentId(identity)).toBe(budgetImportDocumentId(identity));
    expect(budgetImportDocumentId(identity)).toMatch(/^import-/);
  });

  it("exports stable IDs and category paths without spreadsheet formulas", () => {
    const csv = exportBudgetsCsv([
      { id: "budget-1", categoryId: "insurance", amount: 12_500, amountMinor: 1_250_000, period: "yearly", year: 2027 },
    ], categories);
    expect(csv).toContain("budget-1");
    expect(csv).toContain("01 Building > General Building > Building Insurance");
    expect(BUDGET_IMPORT_EXAMPLE).toContain("Building Insurance");
    expect(csv).not.toContain("=HYPERLINK");
  });

  it("keeps month-specific allocations attached to their calendar month", () => {
    const details = calculateBudgetDetails({
      activeBudgets: [
        { id: "jan", categoryId: "electricity", amount: 500, amountMinor: 50000, period: "monthly", month: 1, year: 2027 },
        { id: "feb", categoryId: "electricity", amount: 550, amountMinor: 55000, period: "monthly", month: 2, year: 2027 },
      ],
      transactions: [
        { id: "jan-expense", date: "2027-01-15", ledgerDate: "2027-01-15", description: "January", amount: 100, amountMinor: 10000, type: "expense", category: "Electricity", categoryId: "electricity" },
        { id: "feb-expense", date: "2027-02-15", ledgerDate: "2027-02-15", description: "February", amount: 200, amountMinor: 20000, type: "expense", category: "Electricity", categoryId: "electricity" },
      ],
      categories,
      forDate: new Date(2027, 0, 1),
    }, 2027);
    expect(details.find((budget) => budget.id === "jan")?.spent).toBe(100);
    expect(details.find((budget) => budget.id === "feb")?.spent).toBe(200);
  });
});
