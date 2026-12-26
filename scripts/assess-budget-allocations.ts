/**
 * Read-only check for budgets the monthly/yearly editing defect may have changed.
 * It reads a JSON export from disk, opens no network connection and writes nothing.
 *
 *   npm run assess:budget-allocations -- <export.json> [--detail]
 *
 * The file is an array of budgets, or an object with "budgets" and, optionally,
 * "categories". Amounts and names are printed only with --detail.
 */
import { readFile } from "node:fs/promises";

import { assessBudgetAllocations } from "../src/lib/budget-allocation-assessment";
import { findCategoryWithPathById } from "../src/lib/category-tree";
import { formatMoney } from "../src/lib/format-money";
import type { Budget, Category } from "../src/types";

async function main() {
  const file = process.argv[2];
  if (!file || file.startsWith("--")) throw new Error("Usage: npm run assess:budget-allocations -- <export.json> [--detail]");
  const parsed = JSON.parse(await readFile(file, "utf8")) as Budget[] | { budgets: Budget[]; categories?: Category[] };
  const budgets = Array.isArray(parsed) ? parsed : parsed.budgets;
  if (!Array.isArray(budgets)) throw new Error("The file has no list of budgets.");
  const categories = Array.isArray(parsed) ? [] : parsed.categories ?? [];

  const results = assessBudgetAllocations(budgets);
  const counts: Record<string, number> = {};
  for (const { finding } of results) counts[finding] = (counts[finding] ?? 0) + 1;
  console.log(JSON.stringify({ budgetsChecked: budgets.length, toReview: results.length, findings: counts }, null, 2));

  if (process.argv.includes("--detail")) {
    for (const { budget, finding, possibleAnnualMinor } of results) {
      const name = findCategoryWithPathById(budget.categoryId, categories)?.path.map((item) => item.name).join(" > ") ?? budget.categoryId;
      console.log(`${budget.year} ${name}: ${formatMoney(budget.amount)} ${budget.period}. ${finding}. Yearly total could be ${possibleAnnualMinor.map((value) => formatMoney(value / 100)).join(" or ")}.`);
    }
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "The assessment failed.");
  process.exitCode = 1;
});
