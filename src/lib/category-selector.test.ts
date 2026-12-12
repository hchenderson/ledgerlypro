import { describe, expect, it } from "vitest";

import type { Category } from "@/types";
import {
  buildCategorySelectorOptions,
  categorySelectorSecondaryLabel,
  filterCategorySelectorOptions,
} from "./category-selector";

const categories: Category[] = [
  {
    id: "building",
    name: "01 Building",
    type: "expense",
    subCategories: [
      {
        id: "general",
        name: "General Building",
        subCategories: [
          { id: "repairs", name: "Building Repairs & Maintenance" },
          { id: "insurance", name: "Insurance" },
        ],
      },
    ],
  },
  {
    id: "income-root",
    name: "02 Contributions",
    type: "income",
    subCategories: [{ id: "pledges", name: "Pledges" }],
  },
];

describe("category selector options", () => {
  it("keeps hierarchical order and renders leaf-first context", () => {
    const options = buildCategorySelectorOptions(categories);

    expect(options.map((option) => option.id)).toEqual([
      "building",
      "general",
      "repairs",
      "insurance",
      "income-root",
      "pledges",
    ]);
    expect(categorySelectorSecondaryLabel(options[2])).toBe(
      "General Building › 01 Building › Expense",
    );
  });

  it("matches multiple terms across ancestors, type, and category numbers", () => {
    const options = buildCategorySelectorOptions(categories);

    expect(filterCategorySelectorOptions(options, "general expense").map((option) => option.id)).toEqual([
      "general",
      "repairs",
      "insurance",
    ]);
    expect(filterCategorySelectorOptions(options, "01 maintenance").map((option) => option.id)).toEqual([
      "repairs",
    ]);
    expect(filterCategorySelectorOptions(options, "pledges income").map((option) => option.id)).toEqual([
      "pledges",
    ]);
  });

  it("prioritizes direct leaf-name matches without losing duplicate-name context", () => {
    const duplicateCategories: Category[] = [
      { id: "maintenance-root", name: "Maintenance", type: "expense", subCategories: [{ id: "child", name: "General" }] },
      { id: "repairs-root", name: "Repairs", type: "expense", subCategories: [{ id: "maintenance", name: "Maintenance" }] },
    ];
    const options = buildCategorySelectorOptions(duplicateCategories);

    expect(filterCategorySelectorOptions(options, "maintenance").map((option) => option.id)).toEqual([
      "maintenance-root",
      "maintenance",
      "child",
    ]);
  });
});
