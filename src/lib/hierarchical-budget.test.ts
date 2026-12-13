import { describe, expect, it } from "vitest";

import {
  calculateHierarchicalBudgetRollup,
} from "@/lib/hierarchical-budget";
import { planBudgetImport } from "@/lib/budget-import";
import { buildCategoryPathLabel } from "@/lib/category-tree";
import {
  hierarchicalBudgetRegressionBudgets,
  hierarchicalBudgetRegressionCategories,
  hierarchicalBudgetRegressionRawMinor,
  hierarchicalBudgetRegressionTopLevelMinor,
} from "@/lib/hierarchical-budget.fixture";
import { distributeAnnualMinor } from "@/lib/budget-calculations";
import type { Transaction } from "@/types";

describe("hierarchical budget rollups", () => {
  it("reconciles the 87-row fixture at top level without summing descendants", () => {
    expect(hierarchicalBudgetRegressionBudgets).toHaveLength(87);
    expect(hierarchicalBudgetRegressionRawMinor).toBe(74_995_000);
    const rollup = calculateHierarchicalBudgetRollup({
      budgets: hierarchicalBudgetRegressionBudgets,
      categories: hierarchicalBudgetRegressionCategories,
      year: 2026,
    });
    expect(rollup.consolidatedAllocationMinor).toBe(24_875_000);
    expect(rollup.consolidatedAllocationMinor).toBe(hierarchicalBudgetRegressionTopLevelMinor);
    expect(rollup.rawAllocationMinor).toBe(hierarchicalBudgetRegressionRawMinor);
  });

  it("preserves approved parent limits and reports child discrepancies", () => {
    const rollup = calculateHierarchicalBudgetRollup({
      budgets: hierarchicalBudgetRegressionBudgets,
      categories: hierarchicalBudgetRegressionCategories,
      year: 2026,
    });
    const byId = new Map(rollup.nodes.map((node) => [node.categoryId, node]));
    expect(byId.get("building")?.effectiveAllocationMinor).toBe(3_500_000);
    expect(byId.get("general")?.effectiveAllocationMinor).toBe(2_300_000);
    expect(byId.get("general")?.calculatedChildAllocationMinor).toBe(2_022_000);
    expect(byId.get("general")?.unallocatedMinor).toBe(278_000);
    expect(byId.get("utilities")?.effectiveAllocationMinor).toBe(1_200_000);
    expect(byId.get("utilities")?.calculatedChildAllocationMinor).toBe(1_220_000);
    expect(byId.get("utilities")?.overallocatedMinor).toBe(20_000);
  });

  it("rolls a subcategory transaction to ancestors once", () => {
    const transactions: Transaction[] = [
      { id: "electricity-payment", date: "2026-03-15", ledgerDate: "2026-03-15", description: "Electricity", amount: 500, amountMinor: 50_000, type: "expense", category: "Duke Energy", categoryId: "duke-energy" },
      { id: "building-payment", date: "2026-03-16", ledgerDate: "2026-03-16", description: "Direct building", amount: 100, amountMinor: 10_000, type: "expense", category: "Building", categoryId: "building" },
    ];
    const rollup = calculateHierarchicalBudgetRollup({
      budgets: hierarchicalBudgetRegressionBudgets,
      categories: hierarchicalBudgetRegressionCategories,
      transactions,
      year: 2026,
      basis: "monthly",
      month: 3,
    });
    const byId = new Map(rollup.nodes.map((node) => [node.categoryId, node]));
    expect(byId.get("duke-energy")?.totalSpendingMinor).toBe(50_000);
    expect(byId.get("utilities")?.totalSpendingMinor).toBe(50_000);
    expect(byId.get("building")?.totalSpendingMinor).toBe(60_000);
    expect(rollup.consolidatedSpendingMinor).toBe(60_000);
  });

  it("supports explicit additive parent behavior without changing legacy limit semantics", () => {
    const budgets = hierarchicalBudgetRegressionBudgets.map((item) => item.id === "budget-utilities"
      ? { ...item, allocationBehavior: "additive" as const }
      : item);
    const rollup = calculateHierarchicalBudgetRollup({
      budgets,
      categories: hierarchicalBudgetRegressionCategories,
      year: 2026,
    });
    expect(rollup.nodes.find((node) => node.categoryId === "utilities")?.effectiveAllocationMinor).toBe(2_420_000);
    // The Building parent remains the approved top-level limit, so an
    // additive child does not bypass that enclosing limit.
    expect(rollup.consolidatedAllocationMinor).toBe(24_875_000);
  });

  it("keeps annual remainder cents deterministic", () => {
    const months = distributeAnnualMinor(10_000_000);
    expect(months.reduce((sum, amount) => sum + amount, 0)).toBe(10_000_000);
    expect(months.filter((amount) => amount === 833_334)).toHaveLength(4);
    expect(months.filter((amount) => amount === 833_333)).toHaveLength(8);
  });

  it("uses the same consolidated semantics in the CSV import plan", () => {
    const rows = hierarchicalBudgetRegressionBudgets.map((budget, index) => ({
      rowNumber: index + 2,
      raw: {},
      categoryLabel: buildCategoryPathLabel(budget.categoryId, hierarchicalBudgetRegressionCategories) ?? budget.categoryId,
      categoryId: budget.categoryId,
      categoryMatch: "exact" as const,
      amountMinor: budget.amountMinor,
      period: budget.period,
      year: budget.year,
      allocationType: "independent" as const,
    }));
    const plan = planBudgetImport(rows, [], "create-and-update", hierarchicalBudgetRegressionCategories);
    expect(plan.counts.create).toBe(87);
    expect(plan.totals.rawProposedMinor).toBe(74_995_000);
    expect(plan.totals.consolidatedProposedMinor).toBe(24_875_000);
  });
});
