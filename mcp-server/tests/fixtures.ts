import type { DocumentSource, RawDocument, ReadableCollection } from "../src/data/reader";

/**
 * A small ledger worked out by hand. The expected numbers below are typed in,
 * not calculated, so they do not depend on any Ledgerly code.
 */
export const tx = (id: string, date: string, amountMinor: number, type: string, extra: Record<string, unknown> = {}): RawDocument =>
  ({ id, date, ledgerDate: date, description: id, amount: amountMinor / 100, amountMinor, type, category: "", accountId: "bank", postingStatus: "posted", source: "actual", ...extra });

export const goldenDocuments: Partial<Record<ReadableCollection, RawDocument[]>> = {
  accounts: [
    { id: "bank", name: "Bank", type: "checking", classification: "asset", openingBalance: 1000, openingBalanceMinor: 100_000, isDefault: true },
    { id: "save", name: "Save", type: "savings", classification: "asset", openingBalance: 500, openingBalanceMinor: 50_000 },
    { id: "card", name: "Card", type: "credit", classification: "liability", openingBalance: -20, openingBalanceMinor: -2_000 },
  ],
  categories: [
    { id: "pay", name: "Pay", type: "income" },
    { id: "home", name: "Home", type: "expense", subCategories: [{ id: "power", name: "Power" }, { id: "repairs", name: "Repairs" }] },
    { id: "fun", name: "Fun", type: "expense" },
  ],
  budgets: [
    { id: "b1", categoryId: "home", amount: 1000, amountMinor: 100_000, period: "yearly", year: 2026 },
    { id: "b2", categoryId: "power", amount: 100, amountMinor: 10_000, period: "monthly", year: 2026 },
    { id: "b3", categoryId: "fun", amount: 50, amountMinor: 5_000, period: "monthly", year: 2026 },
  ],
  transactions: [
    tx("pay-jun", "2026-06-30", 200_000, "income", { categoryId: "pay" }),
    tx("pay-jul", "2026-07-01", 300_010, "income", { categoryId: "pay" }),
    tx("power-jul", "2026-07-31", 10_033, "expense", { categoryId: "power" }),
    tx("repair", "2026-07-15", 8_000, "expense", { categoryId: "repairs" }),
    tx("repair-refund", "2026-08-03", 3_000, "income", { categoryId: "repairs", refundOfTransactionId: "repair", refundStatus: "confirmed" }),
    tx("fun-card", "2026-08-01", 6_001, "expense", { categoryId: "fun", accountId: "card" }),
    tx("split", "2026-08-02", 1_001, "expense", { allocations: [
      { id: "1", amount: 3.34, amountMinor: 334, category: "Power", categoryId: "power" },
      { id: "2", amount: 6.67, amountMinor: 667, category: "Fun", categoryId: "fun" },
    ] }),
    tx("move-out", "2026-08-04", 25_000, "transfer", { transferId: "m", transferDirection: "out" }),
    tx("move-in", "2026-08-04", 25_000, "transfer", { transferId: "m", transferDirection: "in", accountId: "save" }),
    tx("pending", "2026-08-05", 99_999, "expense", { categoryId: "fun", postingStatus: "pending" }),
    // 03:30 UTC on 1 August is still 31 July in New York.
    { id: "legacy", date: "2026-08-01T03:30:00.000Z", description: "legacy", amount: 0.1, type: "expense", category: "Fun", categoryId: "fun" },
  ],
  recurringTransactions: [{ id: "r", description: "Month end", amount: 10, amountMinor: 1_000, type: "expense", frequency: "monthly", startDate: "2026-01-31T12:00:00.000Z", category: "Fun", categoryId: "fun" }],
};

export const sourceOf = (documents: Partial<Record<ReadableCollection, RawDocument[]>>, zone?: string): DocumentSource => ({
  kind: "synthetic",
  collection: async (_uid, name, limit) => structuredClone(documents[name] ?? []).slice(0, limit),
  reportingTimeZone: async () => zone,
});
