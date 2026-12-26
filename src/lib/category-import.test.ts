import { describe, expect, it } from "vitest";

import { planCategoryImport } from "./category-import";
import type { Category } from "@/types";

const existing: Category[] = [
  { id: "building", name: "Building", type: "expense", icon: "Tag", subCategories: [{ id: "utilities", name: "Utilities", icon: "Tag", subCategories: [] }] },
  { id: "youth", name: "Youth", type: "expense", icon: "Tag", subCategories: [] },
];

function plan(rows: Array<[string, string, string]>, categories = existing) {
  let next = 0;
  return planCategoryImport(categories, rows.map(([name, type, parent_name]) => ({ name, type, parent_name })), (kind) => `${kind}-${(next += 1)}`);
}

describe("planCategoryImport", () => {
  it("adds the same name under two different parents", () => {
    const result = plan([["Supplies", "expense", "Building"], ["Supplies", "expense", "Youth"]]);
    expect(result.added).toEqual(["Building > Supplies", "Youth > Supplies"]);
    expect(result.changedCategories.map((category) => category.id)).toEqual(["building", "youth"]);
  });

  it("places children listed before their parent, including inside a subcategory", () => {
    const result = plan([["Paper", "expense", "Office"], ["Office", "expense", "Admin"], ["Admin", "expense", ""], ["Water", "expense", "Utilities"]]);
    expect(result.added).toEqual(["Admin > Office > Paper", "Admin > Office", "Admin", "Building > Utilities > Water"]);
    expect(result.skipped).toEqual([]);
    expect(result.newCategories).toHaveLength(1);
  });

  it("gives a reason for every row it does not add", () => {
    const result = plan([
      ["Building", "expense", ""],
      ["Utilities", "expense", "Building"],
      ["Paint", "expense", "Missing"],
      ["", "expense", ""],
      ["Gifts", "revenue", ""],
      ["Meter", "expense", "Utilities"],
      ["Dial", "expense", "Meter"],
    ]);
    expect(result.added).toEqual(["Building > Utilities > Meter"]);
    expect(result.skipped.map((item) => item.row)).toEqual([2, 3, 4, 5, 6, 8]);
    expect(result.added.length + result.skipped.length).toBe(7);
  });

  it("does not guess between two parents with the same name", () => {
    const twice: Category[] = [
      { id: "a", name: "A", type: "expense", icon: "Tag", subCategories: [{ id: "s1", name: "Shared", icon: "Tag" }] },
      { id: "b", name: "B", type: "expense", icon: "Tag", subCategories: [{ id: "s2", name: "Shared", icon: "Tag" }] },
    ];
    expect(plan([["New", "expense", "Shared"]], twice).skipped[0].reason).toContain("More than one");
  });

  it("leaves the supplied categories untouched", () => {
    const before = structuredClone(existing);
    plan([["Supplies", "expense", "Building"]]);
    expect(existing).toEqual(before);
  });
});
