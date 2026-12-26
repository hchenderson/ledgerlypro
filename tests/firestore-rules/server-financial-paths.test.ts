import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const PROJECT_ID = "ledgerly-sec002-test";
const UID = "api-owner-sec002";

process.env.GCLOUD_PROJECT = PROJECT_ID;
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = PROJECT_ID;

vi.mock("@/lib/requireUid", () => ({
  AuthenticationError: class AuthenticationError extends Error {},
  requireUid: vi.fn(async () => UID),
}));

let environment: RulesTestEnvironment;
let adminDb: FirebaseFirestore.Firestore;
let reconcilePost: (request: Request) => Promise<Response>;
let refundPost: (request: Request) => Promise<Response>;
let refundDelete: (request: Request) => Promise<Response>;
let possibleTransferPost: (request: Request) => Promise<Response>;
let rebuildSummariesPost: (request: Request) => Promise<Response>;

const request = (url: string, body: unknown, method = "POST") => new Request(url, {
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const occurrence = (id: string, dueDate = "2026-11-10T12:00:00.000Z") => ({
  id,
  recurringTransactionId: "rent-schedule",
  originalDueDate: dueDate,
  expectedAmount: 100,
  expectedAmountMinor: 10000,
  remainingAmount: 100,
  remainingAmountMinor: 10000,
  matchedAmount: 0,
  matchedAmountMinor: 0,
  varianceAmount: 0,
  varianceAmountMinor: 0,
  type: "expense",
  category: "Rent",
  categoryId: "rent",
  accountId: "checking",
  description: "Apartment rent",
  status: "expected",
  matches: [],
  createdAt: "2026-11-01T12:00:00.000Z",
  updatedAt: "2026-11-01T12:00:00.000Z",
});

const transaction = (
  id: string,
  type: "income" | "expense",
  amountMinor: number,
  overrides: Record<string, unknown> = {},
) => ({
  id,
  date: "2026-11-10T12:00:00.000Z",
  ledgerDate: "2026-11-10",
  description: type === "expense" ? "Apartment rent" : "Merchant refund",
  amount: amountMinor / 100,
  amountMinor,
  currency: "USD",
  type,
  category: type === "expense" ? "Rent" : "Uncategorized",
  categoryId: type === "expense" ? "rent" : "uncategorized",
  accountId: "checking",
  source: "plaid",
  provider: "plaid",
  providerTransactionId: `provider-${id}`,
  postingStatus: "posted",
  ...overrides,
});

beforeAll(async () => {
  environment = await initializeTestEnvironment({ projectId: PROJECT_ID });
  const firebaseAdmin = await import("@/lib/firebaseAdmin");
  const database = firebaseAdmin.adminDb;
  if (!database) throw new Error("Admin Firestore did not initialize for emulator tests.");
  adminDb = database;
  ({ POST: reconcilePost } = await import("@/app/api/recurring/reconcile/route"));
  ({ POST: refundPost, DELETE: refundDelete } = await import("@/app/api/refunds/link/route"));
  ({ POST: possibleTransferPost } = await import("@/app/api/categorization/possible-transfer/route"));
  ({ POST: rebuildSummariesPost } = await import("@/app/api/financial-summaries/rebuild/route"));
});

beforeEach(async () => {
  await environment.clearFirestore();
});

afterAll(async () => {
  await environment.cleanup();
});

describe("trusted reconciliation API paths", () => {
  it("confirms once, safely retries, and keeps a competing occurrence from claiming the same actual", async () => {
    const user = adminDb.collection("users").doc(UID);
    await Promise.all([
      user.collection("settings").doc("main").set({ primaryAccountId: "checking" }),
      user.collection("recurringOccurrences").doc("occurrence-a").set(occurrence("occurrence-a")),
      user.collection("recurringOccurrences").doc("occurrence-b").set(occurrence("occurrence-b")),
      user.collection("transactions").doc("actual-rent").set(transaction("actual-rent", "expense", 10300)),
    ]);

    const input = {
      action: "confirm",
      occurrenceId: "occurrence-a",
      transactionId: "actual-rent",
      operationId: "confirm-operation-a",
    };
    const first = await reconcilePost(request("http://localhost/api/recurring/reconcile", input));
    const retry = await reconcilePost(request("http://localhost/api/recurring/reconcile", input));
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    expect((await retry.json()).idempotent).toBe(true);

    const competing = await reconcilePost(request("http://localhost/api/recurring/reconcile", {
      ...input,
      occurrenceId: "occurrence-b",
      operationId: "confirm-operation-b",
    }));
    expect(competing.status).toBe(409);

    const [actual, fulfilled, untouched, audits] = await Promise.all([
      user.collection("transactions").doc("actual-rent").get(),
      user.collection("recurringOccurrences").doc("occurrence-a").get(),
      user.collection("recurringOccurrences").doc("occurrence-b").get(),
      user.collection("recurringReconciliationEvents").get(),
    ]);
    expect(actual.data()?.recurringOccurrenceId).toBe("occurrence-a");
    expect(fulfilled.data()?.status).toBe("fulfilled");
    expect(fulfilled.data()?.matchedAmountMinor).toBe(10300);
    expect(untouched.data()?.status).toBe("expected");
    expect(audits.size).toBe(1);
  });

  it("links and unlinks a refund atomically and retries without double-counting", async () => {
    const user = adminDb.collection("users").doc(UID);
    await Promise.all([
      user.collection("transactions").doc("purchase").set(transaction("purchase", "expense", 10000, {
        description: "Office supplies",
        category: "Office",
        categoryId: "office",
      })),
      user.collection("transactions").doc("refund").set(transaction("refund", "income", 4000)),
    ]);

    const input = { refundTransactionId: "refund", originalTransactionId: "purchase" };
    const first = await refundPost(request("http://localhost/api/refunds/link", input));
    const retry = await refundPost(request("http://localhost/api/refunds/link", input));
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    expect((await user.collection("transactions").doc("refund").get()).data()).toMatchObject({
      refundOfTransactionId: "purchase",
      refundStatus: "confirmed",
      categoryId: "office",
      amountMinor: 4000,
    });

    const unlink = await refundDelete(request(
      "http://localhost/api/refunds/link",
      { refundTransactionId: "refund" },
      "DELETE",
    ));
    expect(unlink.status).toBe(200);
    const unlinked = (await user.collection("transactions").doc("refund").get()).data();
    expect(unlinked?.refundOfTransactionId).toBeUndefined();
    expect(unlinked?.refundStatus).toBeUndefined();
    expect(unlinked?.categorizationStatus).toBe("needs-review");
    expect((await user.collection("refundAuditEvents").get()).size).toBe(3);
  });

  it("clears a possible transfer and saves its category together, for the owner's own entries only", async () => {
    const user = adminDb.collection("users").doc(UID);
    const stranger = adminDb.collection("users").doc("someone-else");
    const flagged = (id: string, overrides = {}) => transaction(id, "expense", 1999, {
      category: "Uncategorized", categoryId: "uncategorized", categorizationStatus: "needs-review", possibleTransfer: true, ...overrides,
    });
    await Promise.all([
      user.collection("categories").doc("building").set({ id: "building", name: "Building", type: "expense", subCategories: [{ id: "repairs", name: "Repairs", subCategories: [] }] }),
      user.collection("settings").doc("main").set({ primaryAccountId: "checking" }),
      user.collection("transactions").doc("flagged").set(flagged("flagged", { envelopeId: "reserve" })),
      user.collection("transactions").doc("matched").set(flagged("matched", { type: "transfer" })),
      user.collection("transactions").doc("ordinary").set(transaction("ordinary", "expense", 500)),
      stranger.collection("transactions").doc("theirs").set(flagged("theirs")),
    ]);
    const post = (transactionId: string, categoryId = "repairs") => possibleTransferPost(
      request("http://localhost/api/categorization/possible-transfer", { transactionId, categoryId }),
    );
    const read = async (id: string) => (await user.collection("transactions").doc(id).get()).data();
    const before = await read("flagged");

    expect((await post("flagged", "missing")).status).toBe(409);
    expect(await read("flagged")).toEqual(before);
    expect((await post("flagged")).status).toBe(200);
    expect((await post("flagged")).status).toBe(200);
    const after = await read("flagged");
    expect(after).toEqual({
      ...before, possibleTransfer: false, category: "Building > Repairs", categoryId: "repairs",
      categorizationStatus: "manually-categorized", categorizationSource: "manual", classificationLocked: true,
      categorizedAt: after?.categorizedAt, reviewedAt: after?.reviewedAt,
    });
    expect((await user.collection("envelopeEvents").doc("transaction-flagged").get()).data()).toMatchObject({ envelopeId: "reserve", amountMinor: 1999 });
    expect((await user.collection("financialSummaries").doc("year-2026").get()).data()).toMatchObject({ expenses: 24.99 });

    const clearOnly = (transactionId: string) => possibleTransferPost(request("http://localhost/api/categorization/possible-transfer", { transactionId }));
    await user.collection("transactions").doc("split").set(flagged("split"));
    expect((await clearOnly("split")).status).toBe(409);
    await user.collection("transactions").doc("split").update({ categorizationStatus: "manually-categorized", category: "Split transaction" });
    expect((await clearOnly("split")).status).toBe(200);
    expect(await read("split")).toMatchObject({ possibleTransfer: false, category: "Split transaction" });

    expect((await post("matched")).status).toBe(409);
    expect((await post("ordinary")).status).toBe(409);
    expect((await post("theirs")).status).toBe(409);
    expect((await post("")).status).toBe(400);
    expect((await stranger.collection("transactions").doc("theirs").get()).data()?.possibleTransfer).toBe(true);
  });

  it("keeps a chosen category in the totals when the bank resends or posts the entry", async () => {
    vi.stubEnv("PLAID_ENV", "sandbox");
    vi.stubEnv("PLAID_CLIENT_ID", "synthetic");
    vi.stubEnv("PLAID_SECRET", "synthetic");
    vi.stubEnv("PLAID_TOKEN_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    const { encryptPlaidAccessToken } = await import("@/lib/plaid-crypto");
    const { syncPlaidItem } = await import("@/lib/plaid-sync");
    const { stablePlaidTransactionDocumentId } = await import("@/lib/plaid-mapping");
    const user = adminDb.collection("users").doc(UID);
    await Promise.all([
      user.collection("plaidItems").doc("item").set({ status: "healthy" }),
      adminDb.collection("plaidSecrets").doc(UID).collection("items").doc("item").set({ encryptedAccessToken: encryptPlaidAccessToken("access-sandbox-synthetic"), environment: "sandbox" }),
      user.collection("accounts").doc("checking").set({ id: "checking", name: "Checking", type: "checking", plaidItemId: "item", plaidAccountId: "bank-checking", openingBalance: 0 }),
    ]);
    const bankEntry = (transaction_id: string, overrides = {}) => ({
      transaction_id, account_id: "bank-checking", amount: 19.99, date: "2026-11-10", name: "ONLINE TRANSFER HARDWARE", pending: false, pending_transaction_id: null,
      iso_currency_code: "USD", unofficial_currency_code: null, personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" }, ...overrides,
    });
    const sync = async (updates: { added?: unknown[]; modified?: unknown[]; removed?: unknown[] }) => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string) => Response.json(String(url).includes("transactions/sync")
        ? { added: [], modified: [], removed: [], ...updates, next_cursor: "next", has_more: false }
        : { accounts: [], item: {} })) as typeof fetch;
      try { await syncPlaidItem({ uid: UID, plaidItemId: "item", reason: "manual" }); } finally { globalThis.fetch = realFetch; }
    };
    const entry = (id: string) => user.collection("transactions").doc(stablePlaidTransactionDocumentId("item", id));
    const read = async (id: string) => (await entry(id).get()).data();
    const choose = (id: string) => entry(id).update({
      category: "Repairs", categoryId: "repairs", possibleTransfer: false,
      categorizationStatus: "manually-categorized", categorizationSource: "manual", classificationLocked: true,
    });
    try {
      await sync({ added: [bankEntry("resent"), bankEntry("pending", { pending: true }), bankEntry("untouched")] });
      for (const id of ["resent", "pending", "untouched"]) expect((await read(id))?.possibleTransfer).toBe(true);
      await choose("resent");
      await choose("pending");
      await sync({
        added: [bankEntry("posted", { pending_transaction_id: "pending" })],
        modified: [bankEntry("resent", { merchant_name: "Hardware" }), bankEntry("untouched", { merchant_name: "Hardware" })],
        removed: [{ transaction_id: "pending" }],
      });
      expect(await read("resent")).toMatchObject({ categoryId: "repairs", possibleTransfer: false });
      expect(await read("posted")).toMatchObject({ categoryId: "repairs", possibleTransfer: false });
      expect((await read("untouched"))?.possibleTransfer).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rebuilds operational financial summaries from the server-owned ledger path", async () => {
    const user = adminDb.collection("users").doc(UID);
    await Promise.all([
      user.collection("settings").doc("main").set({ reportingTimeZone: "America/New_York" }),
      user.collection("transactions").doc("income").set(transaction("income", "income", 120000, {
        date: "2026-03-01T12:00:00.000Z",
        ledgerDate: "2026-03-01",
      })),
      user.collection("transactions").doc("expense").set(transaction("expense", "expense", 22300, {
        date: "2026-03-02T12:00:00.000Z",
        ledgerDate: "2026-03-02",
      })),
    ]);

    const response = await rebuildSummariesPost(request(
      "http://localhost/api/financial-summaries/rebuild",
      { year: 2026 },
    ));
    expect(response.status).toBe(200);
    const summary = await user.collection("financialSummaries").doc("year-2026").get();
    expect(summary.data()).toMatchObject({
      income: 1200,
      expenses: 223,
      net: 977,
      transactionCount: 2,
    });

    await Promise.all([
      user.collection("transactions").doc("income").delete(),
      user.collection("transactions").doc("expense").delete(),
    ]);
    const clearedResponse = await rebuildSummariesPost(request(
      "http://localhost/api/financial-summaries/rebuild",
      { year: 2026 },
    ));
    expect(clearedResponse.status).toBe(200);
    const clearedSummary = await user.collection("financialSummaries").doc("year-2026").get();
    expect(clearedSummary.data()).toMatchObject({
      income: 0,
      expenses: 0,
      net: 0,
      transactionCount: 0,
    });
  });
});
