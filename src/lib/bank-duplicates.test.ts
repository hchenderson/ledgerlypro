import { describe, expect, it } from "vitest";

import { findBankDuplicate } from "@/lib/bank-duplicates";
import type { Transaction } from "@/types";

const entry = (id: string, overrides: Partial<Transaction> = {}): Transaction => ({
  id, date: "2026-11-10", description: id, amount: 20, type: "expense", category: "Office", accountId: "checking", ...overrides,
});
const bank = entry("bank", { providerItemId: "new" });
const find = (existing: Transaction[], claimed: string[] = [], primary = "checking") =>
  findBankDuplicate(bank, existing, new Set(claimed), primary)?.id;

describe("possible bank duplicates", () => {
  it("matches the same account, cents and direction within three days, nearest first", () => {
    expect(find([entry("far", { date: "2026-11-07" }), entry("near", { date: "2026-11-11" })])).toBe("near");
    expect(find([entry("far", { date: "2026-11-07" }), entry("near", { date: "2026-11-11" })], ["near"])).toBe("far");
    expect(find([entry("no-account", { accountId: undefined })])).toBe("no-account");
    expect(find([entry("transfer", { type: "transfer", transferDirection: "out" })])).toBe("transfer");
    expect(find([entry("old-connection", { providerItemId: "old" })])).toBe("old-connection");
  });

  it("leaves everything else alone", () => {
    const different: Partial<Transaction>[] = [
      { date: "2026-11-06" }, { amount: 20.01 }, { type: "income" }, { type: "transfer", transferDirection: "in" }, { accountId: "savings" },
      { providerItemId: "new" }, { postingStatus: "removed" }, { source: "recurring" }, { recurringExpectationOnly: true },
    ];
    different.forEach((change) => expect(find([entry("other", change)]), JSON.stringify(change)).toBeUndefined());
    expect(find([entry("no-account", { accountId: undefined })], [], "savings")).toBeUndefined();
  });
});
