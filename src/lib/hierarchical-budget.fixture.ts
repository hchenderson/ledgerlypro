import type { Budget, Category, SubCategory } from "@/types";

function splitDollars(total: number, count: number): number[] {
  const base = Math.floor((total * 100) / count);
  const remainder = total * 100 - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

function childCategories(prefix: string, count: number): SubCategory[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-child-${index + 1}`,
    name: `${prefix} Child ${index + 1}`,
  }));
}

export const hierarchicalBudgetRegressionCategories: Category[] = [
  {
    id: "building",
    name: "Building",
    type: "expense",
    subCategories: [
      {
        id: "general",
        name: "General",
        subCategories: [
          { id: "general-supplies", name: "General Supplies" },
          { id: "seasonal-decoration", name: "Seasonal Decoration" },
          { id: "repairs", name: "Repairs and Maintenance" },
          { id: "pest-control", name: "Pest Control" },
          { id: "custodial", name: "Custodial Fees" },
          { id: "insurance", name: "Insurance" },
        ],
      },
      {
        id: "utilities",
        name: "Utilities",
        subCategories: [
          { id: "duke-energy", name: "Duke Energy" },
          { id: "greenville-water", name: "Greenville Water" },
          { id: "spectrum", name: "Spectrum" },
          { id: "piedmont-gas", name: "Piedmont Natural Gas" },
        ],
      },
    ],
  },
  ...[
    ["Operations", "operations", 50_000, 17, 100_000],
    ["Programs", "programs", 60_000, 17, 110_000],
    ["Facilities", "facilities", 45_000, 18, 105_000],
    ["Administration", "administration", 58_750, 18, 118_780],
  ].map(([name, id, _root, count]) => ({
    id: String(id),
    name: String(name),
    type: "expense" as const,
    subCategories: childCategories(String(id), Number(count)),
  })),
];

function budget(id: string, categoryId: string, dollars: number): Budget {
  return {
    id,
    categoryId,
    amount: dollars,
    amountMinor: dollars * 100,
    currency: "USD",
    period: "yearly",
    year: 2026,
  };
}

const buildingBudgets: Budget[] = [
  budget("budget-building", "building", 35_000),
  budget("budget-general", "general", 23_000),
  budget("budget-general-supplies", "general-supplies", 1_500),
  budget("budget-seasonal-decoration", "seasonal-decoration", 300),
  budget("budget-repairs", "repairs", 5_000),
  budget("budget-pest-control", "pest-control", 620),
  budget("budget-custodial", "custodial", 6_000),
  budget("budget-insurance", "insurance", 6_800),
  budget("budget-utilities", "utilities", 12_000),
  budget("budget-duke-energy", "duke-energy", 6_500),
  budget("budget-greenville-water", "greenville-water", 1_000),
  budget("budget-spectrum", "spectrum", 3_000),
  budget("budget-piedmont-gas", "piedmont-gas", 1_700),
];

const syntheticRoots = [
  ["operations", 50_000, 17, 100_000],
  ["programs", 60_000, 17, 110_000],
  ["facilities", 45_000, 18, 105_000],
  ["administration", 58_750, 18, 118_780],
] as const;

const syntheticBudgets = syntheticRoots.flatMap(([rootId, rootAmount, childCount, childTotal]) => [
  budget(`budget-${rootId}`, rootId, rootAmount),
  ...splitDollars(childTotal, childCount).map((amountMinor, index) =>
    budget(`budget-${rootId}-child-${index + 1}`, `${rootId}-child-${index + 1}`, amountMinor / 100)),
]);

export const hierarchicalBudgetRegressionBudgets = [...buildingBudgets, ...syntheticBudgets];

export const hierarchicalBudgetRegressionRawMinor = hierarchicalBudgetRegressionBudgets.reduce(
  (sum, item) => sum + (item.amountMinor ?? 0),
  0,
);

export const hierarchicalBudgetRegressionTopLevelMinor = [35_000, 50_000, 60_000, 45_000, 58_750]
  .reduce((sum, amount) => sum + amount * 100, 0);

