import { describe, expect, it } from "vitest";

import { canClaudeCategorize, categoryOptions, maskNumbers, readDecisions, type ClaudeDecision } from "@/lib/claude-categorization";
import type { Category, Transaction } from "@/types";

const entry = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: "one", date: "2026-11-10", description: "Hardware", amount: 20, type: "expense", category: "Uncategorized",
  provider: "plaid", postingStatus: "posted", categorizationStatus: "needs-categorization", categorizationSource: "uncategorized", ...overrides,
});
const categories: Category[] = [
  { id: "building", name: "Building", type: "expense", subCategories: [{ id: "repairs", name: "Repairs" }] },
  { id: "none", name: "Uncategorized", type: "expense" },
  { id: "gifts", name: "Gifts", type: "income" },
];
const options = categoryOptions(categories);
const key = (id: string) => options.find((option) => option.id === id)!.key;
const answer = (overrides: Partial<ClaudeDecision> = {}): ClaudeDecision => ({
  ref: "t1", kind: "category", category: key("repairs"), confidence: "high", reason: "Made up.", ...overrides,
});

describe("Claude categorizing", () => {
  it("only takes entries nobody has classified", () => {
    expect(canClaudeCategorize(entry(), [])).toBe(true);
    const blocked: Partial<Transaction>[] = [
      { provider: undefined }, { type: "transfer" }, { possibleTransfer: true }, { classificationLocked: true },
      { categoryId: "repairs" }, { categorizationStatus: "needs-review" }, { categorizationSource: "rule" },
      { allocations: [{ id: "a", amount: 20, category: "Building" }] }, { recurringOccurrenceId: "rent" },
      { refundOfTransactionId: "purchase" }, { postingStatus: "pending" }, { postingStatus: "removed" },
    ];
    blocked.forEach((change) => expect(canClaudeCategorize(entry(change), []), JSON.stringify(change)).toBe(false));
  });

  it("offers the owner's categories by path, without Uncategorized", () => {
    expect(options.map((option) => option.path)).toEqual(["Building", "Building > Repairs", "Gifts"]);
  });

  it("applies only a sure answer that names a fitting category", () => {
    const read = (decisions: ClaudeDecision[]) => readDecisions(decisions, [entry()], options);
    expect(read([answer()])[0]).toMatchObject({ apply: true, categoryId: "repairs" });
    expect(read([answer({ confidence: "medium" })])[0]).toMatchObject({ apply: false, categoryId: "repairs" });
    expect(read([answer({ category: key("gifts") })])[0]).toMatchObject({ apply: false, kind: "unsure" });
    expect(read([answer({ category: "c99" })])[0]).toMatchObject({ apply: false, kind: "unsure" });
    expect(read([answer({ kind: "transfer" })])[0]).toMatchObject({ apply: false, kind: "transfer" });
    expect(read([answer({ kind: "transfer" })])[0].categoryId).toBeUndefined();
    expect(read([answer({ ref: "t2" })])).toEqual([]);
    expect(read([answer(), answer({ category: key("building") })])).toEqual([]);
  });

  it("masks card and reference numbers and emails", () => {
    expect(maskNumbers("ZELLE 4111 1111 1111 1111 REF 98765 pat@example.com STORE 12")).toBe("ZELLE # REF # [email] STORE 12");
  });
});
