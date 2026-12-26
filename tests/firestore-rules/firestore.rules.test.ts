import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  Timestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const PROJECT_ID = "ledgerly-sec002-test";
const ALICE = "alice-sec002";
const BOB = "bob-sec002";

let environment: RulesTestEnvironment;

const manualTransaction = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  date: "2026-02-03",
  ledgerDate: "2026-02-03",
  description: "Synthetic groceries",
  amount: 12.34,
  amountMinor: 1234,
  currency: "USD",
  type: "expense",
  category: "Groceries",
  categoryId: "groceries",
  accountId: "checking",
  source: "actual",
  ...overrides,
});

const manualAccount = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  name: "Synthetic checking",
  type: "checking",
  classification: "asset",
  openingBalance: 100,
  openingBalanceMinor: 10000,
  currency: "USD",
  role: "operating",
  isDefault: true,
  isArchived: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const csvImportTransaction = (id: string, amountMinor = 1234) => ({
  id,
  date: "2026-02-03",
  ledgerDate: "2026-02-03",
  description: `CSV row ${id}`,
  amount: amountMinor / 100,
  amountMinor,
  currency: "USD",
  type: "expense",
  category: "Groceries",
  categoryId: "groceries",
  accountId: "checking",
});

async function seed(path: string, data: Record<string, unknown>) {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), path), data);
  });
}

beforeAll(async () => {
  const rules = await readFile(resolve(process.cwd(), "firestore.rules"), "utf8");
  environment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: "127.0.0.1",
      port: 8085,
      rules,
    },
  });
});

beforeEach(async () => {
  await environment.clearFirestore();
});

afterAll(async () => {
  await environment.cleanup();
});

describe("owner isolation and normal reads", () => {
  it("allows owner document, collection-query, and listener reads but denies another user", async () => {
    await seed(`users/${ALICE}/transactions/one`, manualTransaction("one"));
    const alice = environment.authenticatedContext(ALICE).firestore();
    const bob = environment.authenticatedContext(BOB).firestore();

    await assertSucceeds(getDoc(doc(alice, `users/${ALICE}/transactions/one`)));
    const ownQuery = query(collection(alice, `users/${ALICE}/transactions`));
    await assertSucceeds(getDocs(ownQuery));
    await assertFails(getDoc(doc(bob, `users/${ALICE}/transactions/one`)));
    await assertFails(getDocs(query(collection(bob, `users/${ALICE}/transactions`))));

    const listenerCount = await new Promise<number>((resolveListener, rejectListener) => {
      const unsubscribe = onSnapshot(
        ownQuery,
        (snapshot) => {
          unsubscribe();
          resolveListener(snapshot.size);
        },
        rejectListener,
      );
    });
    expect(listenerCount).toBe(1);
  });

  it("denies unauthenticated access and unknown user collections", async () => {
    const anonymous = environment.unauthenticatedContext().firestore();
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertFails(getDocs(collection(anonymous, `users/${ALICE}/transactions`)));
    await assertFails(setDoc(doc(alice, `users/${ALICE}/unreviewedCollection/one`), { id: "one" }));
  });

  it("denies a Budget Portal viewer direct ledger and portal-control access", async () => {
    await seed(`users/${ALICE}/budgets/operations`, {
      id: "operations",
      categoryId: "operations-category",
      amount: 1000,
      amountMinor: 100000,
      currency: "USD",
      period: "yearly",
      year: 2026,
    });
    await seed("budgetPortalGrants/grant-one", { ownerUid: ALICE, status: "active" });
    const viewer = environment.authenticatedContext(ALICE, {
      ledgerlyRole: "budget_viewer",
      viewerKey: "synthetic-viewer-key",
    }).firestore();
    await assertFails(getDoc(doc(viewer, `users/${ALICE}/budgets/operations`)));
    await assertFails(getDocs(collection(viewer, `users/${ALICE}/transactions`)));
    await assertFails(setDoc(doc(viewer, `users/${ALICE}/settings/main`), { activeYear: 2026 }));
    await assertFails(getDoc(doc(viewer, "budgetPortalGrants/grant-one")));
    await assertFails(setDoc(doc(viewer, "budgetPortalGrants/forged"), { ownerUid: ALICE }));
    await assertFails(getDocs(collection(viewer, "budgetPortalChallenges")));
    await assertFails(getDocs(collection(viewer, "budgetPortalAuditEvents")));
  });
});

describe("hierarchical budget fields", () => {
  const budget = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    categoryId: "utilities",
    amount: 12000,
    amountMinor: 1200000,
    currency: "USD",
    period: "yearly",
    year: 2026,
    allocationBehavior: "limit",
    ...overrides,
  });

  it("allows explicit parent-limit and additive behavior values", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertSucceeds(setDoc(doc(alice, `users/${ALICE}/budgets/limit`), budget("limit")));
    await assertSucceeds(setDoc(doc(alice, `users/${ALICE}/budgets/additive`), budget("additive", { allocationBehavior: "additive" })));
  });

  it("rejects unknown allocation behavior and cross-user writes", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    const bob = environment.authenticatedContext(BOB).firestore();
    await assertFails(setDoc(doc(alice, `users/${ALICE}/budgets/invalid`), budget("invalid", { allocationBehavior: "replace-all" })));
    await assertFails(setDoc(doc(bob, `users/${ALICE}/budgets/cross-user`), budget("cross-user")));
  });
});

describe("transactions and DATA-001 compatibility", () => {
  it("allows valid canonical and legacy manual entries", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertSucceeds(setDoc(
      doc(alice, `users/${ALICE}/transactions/canonical`),
      manualTransaction("canonical"),
    ));
    await assertSucceeds(setDoc(
      doc(alice, `users/${ALICE}/transactions/legacy`),
      {
        id: "legacy",
        date: "2025-12-31T12:00:00.000Z",
        description: "Legacy expense",
        amount: 20,
        type: "expense",
        category: "Legacy",
        accountId: "checking",
      },
    ));
  });

  it("denies malformed amounts, dates, unexpected fields, and conflicting canonical values", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertFails(setDoc(
      doc(alice, `users/${ALICE}/transactions/mismatch`),
      manualTransaction("mismatch", { amountMinor: 1235 }),
    ));
    await assertFails(setDoc(
      doc(alice, `users/${ALICE}/transactions/date`),
      manualTransaction("date", { ledgerDate: "02/03/2026" }),
    ));
    await assertFails(setDoc(
      doc(alice, `users/${ALICE}/transactions/extra`),
      manualTransaction("extra", { arbitraryAdminField: true }),
    ));
    await assertFails(setDoc(
      doc(alice, `users/${ALICE}/transactions/huge`),
      manualTransaction("huge", { amount: 90_000_000_001, amountMinor: 9_000_000_000_100 }),
    ));
  });

  it("permits unrelated edits to legacy and canonical records", async () => {
    await seed(`users/${ALICE}/transactions/legacy`, {
      id: "legacy",
      date: "2025-12-31T12:00:00.000Z",
      description: "Legacy expense",
      amount: 20,
      type: "expense",
      category: "Legacy",
      accountId: "checking",
    });
    await seed(`users/${ALICE}/transactions/canonical`, manualTransaction("canonical"));
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertSucceeds(updateDoc(
      doc(alice, `users/${ALICE}/transactions/legacy`),
      { category: "Updated legacy" },
    ));
    await assertSucceeds(updateDoc(
      doc(alice, `users/${ALICE}/transactions/canonical`),
      { description: "Updated canonical" },
    ));
    await assertFails(updateDoc(
      doc(alice, `users/${ALICE}/transactions/canonical`),
      { amountMinor: 999 },
    ));
  });

  it("lets the owner edit an entry Claude filed, but not one with an unknown source", async () => {
    const bank = { source: "plaid", provider: "plaid", providerTransactionId: "provider-tx", postingStatus: "posted", categorizationStatus: "auto-categorized" };
    await seed(`users/${ALICE}/transactions/filed`, manualTransaction("filed", { ...bank, categorizationSource: "claude" }));
    await seed(`users/${ALICE}/transactions/unknown`, manualTransaction("unknown", { ...bank, categorizationSource: "someone" }));
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertSucceeds(updateDoc(doc(alice, `users/${ALICE}/transactions/filed`), { description: "Renamed" }));
    await assertFails(updateDoc(doc(alice, `users/${ALICE}/transactions/unknown`), { description: "Renamed" }));
  });

  it("protects Plaid status/provenance and recurring/refund links", async () => {
    await seed(`users/${ALICE}/transactions/plaid`, manualTransaction("plaid", {
      date: "2026-02-03T12:30:00.000Z",
      source: "plaid",
      provider: "plaid",
      providerItemId: "item",
      providerTransactionId: "provider-tx",
      postingStatus: "posted",
    }));
    await seed(`users/${ALICE}/transactions/linked`, manualTransaction("linked", {
      recurringOccurrenceId: "occurrence-1",
      recurringOriginalDueDate: "2026-02-01",
      recurringExpectedAmount: 12.34,
      recurringReconciliationStatus: "confirmed",
    }));
    const alice = environment.authenticatedContext(ALICE).firestore();

    await assertSucceeds(updateDoc(
      doc(alice, `users/${ALICE}/transactions/plaid`),
      { category: "Food", categoryId: "food", classificationLocked: true },
    ));
    await assertFails(updateDoc(
      doc(alice, `users/${ALICE}/transactions/plaid`),
      { postingStatus: "removed" },
    ));
    await assertFails(updateDoc(
      doc(alice, `users/${ALICE}/transactions/plaid`),
      { providerTransactionId: "different" },
    ));
    await assertFails(updateDoc(
      doc(alice, `users/${ALICE}/transactions/plaid`),
      { amount: 99, amountMinor: 9900 },
    ));
    await assertFails(updateDoc(
      doc(alice, `users/${ALICE}/transactions/plaid`),
      { refundOfTransactionId: "purchase" },
    ));
    await assertFails(updateDoc(
      doc(alice, `users/${ALICE}/transactions/linked`),
      { amount: 13, amountMinor: 1300 },
    ));
    await assertSucceeds(updateDoc(
      doc(alice, `users/${ALICE}/transactions/linked`),
      { description: "User note changed" },
    ));
    await assertFails(deleteDoc(doc(alice, `users/${ALICE}/transactions/plaid`)));
  });

  it("requires both sides of a transfer in one atomic batch", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    const outgoing: Record<string, unknown> = manualTransaction("out", {
      type: "transfer",
      category: "Transfer",
      categoryId: undefined,
      accountId: "checking",
      transferId: "transfer-1",
      transferDirection: "out",
      transferPurpose: "ordinary",
      linkedTransactionId: "in",
    });
    delete outgoing.categoryId;
    const incoming = {
      ...outgoing,
      id: "in",
      accountId: "savings",
      transferDirection: "in",
      linkedTransactionId: "out",
    };

    await assertFails(setDoc(doc(alice, `users/${ALICE}/transactions/out`), outgoing));
    const createBatch = writeBatch(alice);
    createBatch.set(doc(alice, `users/${ALICE}/transactions/out`), outgoing);
    createBatch.set(doc(alice, `users/${ALICE}/transactions/in`), incoming);
    await assertSucceeds(createBatch.commit());

    await assertFails(deleteDoc(doc(alice, `users/${ALICE}/transactions/out`)));
    const deleteBatch = writeBatch(alice);
    deleteBatch.delete(doc(alice, `users/${ALICE}/transactions/out`));
    deleteBatch.delete(doc(alice, `users/${ALICE}/transactions/in`));
    await assertSucceeds(deleteBatch.commit());
  });
});

describe("collection-specific contracts", () => {
  it("allows CSV-shaped imports in bounded batches for legacy account data", async () => {
    await seed(`users/${ALICE}/accounts/checking`, {
      ...manualAccount("checking"),
      legacyInstitutionCode: "retained-only",
    });
    await seed(`users/${ALICE}/categories/groceries`, {
      id: "groceries",
      name: "Groceries",
      type: "expense",
      subCategories: [],
      legacyCategoryColor: "retained-only",
    });
    await seed(`users/${ALICE}/settings/main`, {
      onboardingComplete: true,
      legacySettingsVersion: 2,
    });

    const alice = environment.authenticatedContext(ALICE).firestore();
    for (const batchSize of [1, 2, 10, 20, 50, 100, 225, 500]) {
      const batch = writeBatch(alice);
      for (let index = 0; index < batchSize; index += 1) {
        const id = `csv-${batchSize}-${index}`;
        batch.set(
          doc(alice, `users/${ALICE}/transactions/${id}`),
          csvImportTransaction(id),
        );
      }
      await assertSucceeds(batch.commit());
    }
  });

  it("denies the same CSV-shaped import for another authenticated user", async () => {
    const bob = environment.authenticatedContext(BOB).firestore();
    await assertFails(
      setDoc(
        doc(bob, `users/${ALICE}/transactions/cross-user-csv`),
        csvImportTransaction("cross-user-csv"),
      ),
    );
  });

  it("denies CSV rows that violate the client transaction contract", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertFails(
      setDoc(
        doc(alice, `users/${ALICE}/transactions/overlong-description`),
        {
          ...csvImportTransaction("overlong-description"),
          description: "x".repeat(501),
        },
      ),
    );
    await assertFails(
      setDoc(
        doc(alice, `users/${ALICE}/transactions/mismatched-money`),
        {
          ...csvImportTransaction("mismatched-money"),
          amountMinor: 1235,
        },
      ),
    );
    await assertFails(
      setDoc(
        doc(alice, `users/${ALICE}/transactions/fractional-cent`),
        {
          ...csvImportTransaction("fractional-cent"),
          amount: 1.005,
          amountMinor: 100,
        },
      ),
    );
  });

  it("allows the complete 97-row import with decimal-sensitive amounts", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    const debitMinor = [
      31228, 4062, 27690, 52245,
      ...Array.from({ length: 47 }, () => 49632),
      49611,
    ];
    const creditMinor = [
      13289,
      ...Array.from({ length: 43 }, () => 53571),
      26,
    ];
    const batch = writeBatch(alice);
    debitMinor.forEach((amountMinor, index) => {
      const id = `synthetic-debit-${index}`;
      batch.set(
        doc(alice, `users/${ALICE}/transactions/${id}`),
        { ...csvImportTransaction(id, amountMinor), type: "expense" },
      );
    });
    creditMinor.forEach((amountMinor, index) => {
      const id = `synthetic-credit-${index}`;
      batch.set(
        doc(alice, `users/${ALICE}/transactions/${id}`),
        { ...csvImportTransaction(id, amountMinor), type: "income" },
      );
    });
    await assertSucceeds(batch.commit());
    expect(debitMinor.reduce((total, amount) => total + amount, 0)).toBe(2_497_540);
    expect(creditMinor.reduce((total, amount) => total + amount, 0)).toBe(2_316_868);
  });

  it("allows representative legitimate setup, budget, envelope, and report-view batch writes", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    const batch = writeBatch(alice);
    batch.set(doc(alice, `users/${ALICE}/accounts/checking`), manualAccount("checking"));
    batch.set(doc(alice, `users/${ALICE}/categories/groceries`), {
      id: "groceries", name: "Groceries", type: "expense", subCategories: [],
    });
    batch.set(doc(alice, `users/${ALICE}/budgets/grocery-budget`), {
      id: "grocery-budget", categoryId: "groceries", amount: 500,
      amountMinor: 50000, currency: "USD", period: "monthly", year: 2026,
    });
    batch.set(doc(alice, `users/${ALICE}/envelopes/food`), {
      id: "food", name: "Food", type: "monthly-spending", categoryIds: ["groceries"],
      fundingFrequency: "monthly", priority: 1, rollover: "rollover",
      color: "#285943", icon: "wallet", isArchived: false,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    batch.set(doc(alice, `users/${ALICE}/envelopeEvents/start`), {
      id: "start", envelopeId: "food", type: "starting-allocation",
      amount: 100, amountMinor: 10000, currency: "USD", date: "2026-01-01",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    batch.set(doc(alice, `users/${ALICE}/reportViews/view-1`), {
      id: "view-1", name: "First half", configuration: { from: "2026-01-01", to: "2026-06-30" },
      createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await assertSucceeds(batch.commit());
  });

  it("validates settings, accounts, budgets, goals, schedules, and summaries", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertSucceeds(setDoc(doc(alice, `users/${ALICE}/settings/main`), {
      onboardingComplete: true,
      activeYear: 2026,
      budgetingMode: "hybrid",
      reportingTimeZone: "America/New_York",
      uiLayout: "financial-brief",
      budgetViewBasis: "yearly",
      budgetTablePreferences: {
        expandedCategoryIds: ["building"],
        visibleColumns: ["budgeted", "actual"],
        density: "compact",
      },
      envelopeSettings: { minimumOperatingBalance: 500, fundingSuggestions: true },
    }));
    await assertFails(setDoc(doc(alice, `users/${ALICE}/settings/main`), { activeYear: "2026" }));
    await assertFails(setDoc(doc(alice, `users/${ALICE}/settings/main`), { uiLayout: "compact" }));
    await assertFails(setDoc(doc(alice, `users/${ALICE}/settings/main`), { uiLayout: 1 }));
    await assertFails(setDoc(doc(alice, `users/${ALICE}/accounts/bad`), manualAccount("bad", {
      openingBalance: 100,
      openingBalanceMinor: 9999,
    })));
    await assertFails(setDoc(doc(alice, `users/${ALICE}/budgets/bad`), {
      id: "bad", categoryId: "groceries", amount: -1, period: "monthly", year: 2026,
    }));
    await assertSucceeds(setDoc(doc(alice, `users/${ALICE}/budgets/january`), {
      id: "january", categoryId: "groceries", amount: 0, amountMinor: 0,
      currency: "USD", period: "monthly", month: 1, year: 2027,
    }));
    await assertFails(setDoc(doc(alice, `users/${ALICE}/budgets/month-13`), {
      id: "month-13", categoryId: "groceries", amount: 100, amountMinor: 10000,
      currency: "USD", period: "monthly", month: 13, year: 2027,
    }));
    await assertSucceeds(setDoc(doc(alice, `users/${ALICE}/budgetImports/import-1`), {
      id: "import-1", filename: "synthetic-budgets.csv", importedAt: Timestamp.now(),
      mode: "create-and-update", year: 2027, createdCount: 2, updatedCount: 1,
      unchangedCount: 0, skippedCount: 0, invalidCount: 0, status: "completed",
    }));
    await assertSucceeds(setDoc(doc(alice, `users/${ALICE}/goals/goal`), {
      id: "goal", name: "Reserve", targetAmount: 1000, savedAmount: 100,
    }));
    await assertSucceeds(setDoc(doc(alice, `users/${ALICE}/recurringTransactions/rent`), {
      id: "rent", description: "Rent", amount: 1000, amountMinor: 100000,
      currency: "USD", type: "expense", category: "Rent", accountId: "checking",
      frequency: "monthly", startDate: "2026-01-01",
    }));
    await assertFails(setDoc(doc(alice, `users/${ALICE}/financialSummaries/year-2026`), {
      id: "year-2026", version: 3, period: "year", year: 2026, income: 1200,
      expenses: 223, net: 977, balanceChange: 977, transactionCount: 10,
      sourceFingerprint: "10:synthetic",
    }));
  });

  it("preserves legacy settings fields while allowing current preference updates", async () => {
    await seed(`users/${ALICE}/settings/main`, {
      onboardingComplete: true,
      uiMode: "legacy-brief",
      legacyTourVersion: 3,
    });
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertSucceeds(setDoc(
      doc(alice, `users/${ALICE}/settings/main`),
      { uiLayout: "bookkeepers-desk" },
      { merge: true },
    ));
    await assertFails(setDoc(
      doc(alice, `users/${ALICE}/settings/main`),
      { uiMode: "mutated" },
      { merge: true },
    ));
  });

  it("allows canonical budget updates while preserving legacy budget fields", async () => {
    await seed(`users/${ALICE}/budgets/legacy`, {
      id: "legacy",
      categoryId: "groceries",
      amount: 100,
      period: "yearly",
      year: 2026,
      legacyLabel: "pre-organization budget",
      legacyOwner: "synthetic",
    });
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertSucceeds(updateDoc(
      doc(alice, `users/${ALICE}/budgets/legacy`),
      { amount: 125, amountMinor: 12500, annualAmountMinor: 12500, currency: "USD" },
    ));
    await assertFails(updateDoc(
      doc(alice, `users/${ALICE}/budgets/legacy`),
      { legacyOwner: "changed" },
    ));
  });

  it("preserves provider-owned account fields during user edits", async () => {
    await seed(`users/${ALICE}/accounts/plaid-account`, manualAccount("plaid-account", {
      plaidItemId: "item-1",
      plaidAccountId: "provider-account",
      institutionCurrentBalance: 750,
      institutionBalanceUpdatedAt: "2026-02-03T12:00:00.000Z",
    }));
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertSucceeds(updateDoc(
      doc(alice, `users/${ALICE}/accounts/plaid-account`),
      { name: "User display name", role: "standard" },
    ));
    await assertFails(updateDoc(
      doc(alice, `users/${ALICE}/accounts/plaid-account`),
      { institutionCurrentBalance: 999 },
    ));
    await assertFails(deleteDoc(doc(alice, `users/${ALICE}/accounts/plaid-account`)));
  });
});

describe("whole-cent money validation", () => {
  // Every value here has a binary representation that int(amount * 100) gets wrong, or is an edge.
  const wholeCents = [0, 1, 113, 1_999, 4_062, 31_228, 52_245, 26_843_565_846, 8_999_999_999_999, 9_000_000_000_000];
  const fractional: Array<[number, number]> = [[19.999, 1_999], [19.999, 2_000], [1.005, 100], [1.005, 101], [0.001, 0], [89_999_999_999.985, 8_999_999_999_998]];
  const money = (amount: number, amountMinor: number) => ({ amount, amountMinor, currency: "USD" });

  const unsigned: Array<[string, string, (id: string, amount: number, minor: number) => Record<string, unknown>]> = [
    ["transactions", "transactions", (id, amount, minor) => manualTransaction(id, money(amount, minor))],
    ["budgets", "budgets", (id, amount, minor) => ({ id, categoryId: "groceries", ...money(amount, minor), annualAmountMinor: minor, period: "yearly", year: 2026, isFavorite: false })],
    ["recurring transactions", "recurringTransactions", (id, amount, minor) => ({ id, description: "Rent", ...money(amount, minor), type: "expense", category: "Rent", frequency: "monthly", startDate: "2026-01-01" })],
  ];
  const signed: typeof unsigned = [
    ["account opening balances", "accounts", (id, amount, minor) => manualAccount(id, { openingBalance: amount, openingBalanceMinor: minor })],
    ["envelope adjustments", "envelopeEvents", (id, amount, minor) => ({ id, envelopeId: "one", type: "adjustment", ...money(amount, minor), date: "2026-01-01", createdAt: "2026-01-01" })],
  ];

  for (const [label, collectionName, build] of [...unsigned, ...signed]) {
    const isSigned = signed.some(([name]) => name === label);
    it(`accepts whole cents and rejects anything else for ${label}`, async () => {
      const alice = environment.authenticatedContext(ALICE).firestore();
      const bob = environment.authenticatedContext(BOB).firestore();
      const write = (db: typeof alice, id: string, amount: number, minor: number) =>
        setDoc(doc(db, `users/${ALICE}/${collectionName}/${id}`), build(id, amount, minor));
      for (const minor of wholeCents) {
        await assertSucceeds(write(alice, `ok-${minor}`, minor / 100, minor));
        if (minor === 0) continue;
        const negative = write(alice, `negative-${minor}`, -minor / 100, -minor);
        await (isSigned ? assertSucceeds(negative) : assertFails(negative));
      }
      for (const [index, [amount, minor]] of fractional.entries()) {
        await assertFails(write(alice, `fraction-${index}`, amount, minor));
        if (isSigned) await assertFails(write(alice, `negative-fraction-${index}`, -amount, -minor));
      }
      await assertFails(write(alice, "off-by-one", 19.99, 1_998));
      await assertFails(write(alice, "too-large", 90_000_000_000.01, 9_000_000_000_001));
      await assertFails(write(bob, "other-owner", 19.99, 1_999));
    });
  }

  it("accepts and rejects opening balance edits the same way as new accounts", async () => {
    await seed(`users/${ALICE}/accounts/checking`, manualAccount("checking"));
    const reference = doc(environment.authenticatedContext(ALICE).firestore(), `users/${ALICE}/accounts/checking`);
    await assertSucceeds(updateDoc(reference, { openingBalance: 19.99, openingBalanceMinor: 1_999 }));
    await assertSucceeds(updateDoc(reference, { openingBalance: -1.13, openingBalanceMinor: -113 }));
    await assertFails(updateDoc(reference, { openingBalance: 19.999, openingBalanceMinor: 1_999 }));
    await assertFails(updateDoc(reference, { openingBalance: 19.99 }));
  });

  it("accepts both sides of a transfer with decimal-sensitive amounts and rejects fractional cents", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    const transfer = (key: string, amount: number, minor: number) => {
      const batch = writeBatch(alice);
      for (const [id, other, direction, accountId] of [[`${key}-out`, `${key}-in`, "out", "checking"], [`${key}-in`, `${key}-out`, "in", "savings"]]) {
        batch.set(doc(alice, `users/${ALICE}/transactions/${id}`), manualTransaction(id, {
          ...money(amount, minor), type: "transfer", category: "Transfer", transferId: key, transferDirection: direction, linkedTransactionId: other, accountId,
        }));
      }
      return batch.commit();
    };
    await assertSucceeds(transfer("small", 19.99, 1_999));
    await assertSucceeds(transfer("large", 89_999_999_999.99, 8_999_999_999_999));
    await assertFails(transfer("fraction", 19.999, 1_999));
  });
});

describe("server-owned collections", () => {
  const protectedCollections = [
    "plaidItems",
    "balanceSnapshots",
    "recurringOccurrences",
    "recurringReconciliationEvents",
    "refundAuditEvents",
    "categorizationAudit",
    "reports",
    "financialSummaries",
  ];

  it("allows owner reads but denies every direct client mutation", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    for (const collectionName of protectedCollections) {
      await seed(`users/${ALICE}/${collectionName}/one`, { id: "one", value: "server" });
      await assertSucceeds(getDoc(doc(alice, `users/${ALICE}/${collectionName}/one`)));
      await assertSucceeds(getDocs(collection(alice, `users/${ALICE}/${collectionName}`)));
      await assertFails(setDoc(
        doc(alice, `users/${ALICE}/${collectionName}/client-write`),
        { id: "client-write" },
      ));
      await assertFails(updateDoc(
        doc(alice, `users/${ALICE}/${collectionName}/one`),
        { value: "changed" },
      ));
      await assertFails(deleteDoc(doc(alice, `users/${ALICE}/${collectionName}/one`)));
    }
  });

  it("denies categorization-rule bypasses and root operational collections", async () => {
    const alice = environment.authenticatedContext(ALICE).firestore();
    await assertFails(setDoc(doc(alice, `users/${ALICE}/categorizationRules/rule`), {
      id: "rule", name: "Bypass", enabled: true, priority: 1,
      conditions: {}, actions: {}, createdAt: "now", updatedAt: "now",
    }));
    for (const path of [
      "plaidSecrets/alice/items/item",
      "plaidItemOwners/item",
      "plaidWebhookInbox/job",
      "plaidOperations/job",
      "rateLimitBuckets/bucket",
    ]) {
      await assertFails(getDoc(doc(alice, path)));
      await assertFails(setDoc(doc(alice, path), { value: "no" }));
    }
  });
});

describe("previous-client compatibility with proposed rules", () => {
  it("documents blocked legacy writes and the old clear-data partial-write hazard", async () => {
    await seed(`users/${ALICE}/transactions/legacy-clear-target`, manualTransaction("legacy-clear-target"));
    await seed(`users/${ALICE}/reports/immutable-snapshot`, { id: "immutable-snapshot", period: "Q1 2026" });
    const alice = environment.authenticatedContext(ALICE).firestore();

    await assertFails(setDoc(doc(alice, `users/${ALICE}/categorizationRules/legacy-rule`), {
      id: "legacy-rule",
      name: "Legacy direct rule",
      enabled: true,
      priority: 1,
      conditions: {},
      actions: {},
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }));
    await assertFails(setDoc(doc(alice, `users/${ALICE}/categorizationAudit/legacy-audit`), {
      id: "legacy-audit",
      type: "rule-created",
      createdAt: "2026-01-01T00:00:00.000Z",
    }));

    // The old clear-data client deleted collections sequentially. It can delete
    // an ordinary transaction before a later immutable snapshot deletion is denied.
    await assertSucceeds(deleteDoc(doc(alice, `users/${ALICE}/transactions/legacy-clear-target`)));
    await assertFails(deleteDoc(doc(alice, `users/${ALICE}/reports/immutable-snapshot`)));
  });
});
