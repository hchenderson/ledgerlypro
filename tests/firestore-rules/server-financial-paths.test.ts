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
      expect(await read("pending")).toBeUndefined();
      expect((await read("untouched"))?.possibleTransfer).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("lets Claude file only untouched bank entries, and keeps rules and the owner in charge", async () => {
    vi.stubEnv("PLAID_ENV", "sandbox");
    vi.stubEnv("PLAID_CLIENT_ID", "synthetic");
    vi.stubEnv("PLAID_SECRET", "synthetic");
    vi.stubEnv("PLAID_TOKEN_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic");
    vi.stubEnv("CLAUDE_CATEGORIZATION_OWNER_UIDS", "");
    const { encryptPlaidAccessToken } = await import("@/lib/plaid-crypto");
    const { stablePlaidTransactionDocumentId } = await import("@/lib/plaid-mapping");
    const { POST: syncPost } = await import("@/app/api/plaid/sync/route");
    const { POST: applyPost } = await import("@/app/api/categorization/apply/route");
    const user = adminDb.collection("users").doc(UID);
    const rule = (id: string, value: string) => ({
      id, name: id, enabled: true, priority: 1, conditions: { merchantMatch: { operator: "contains", value } },
      actions: { categoryId: "office", categoryName: "Office", markReviewed: true },
    });
    await Promise.all([
      user.collection("plaidItems").doc("item").set({ status: "healthy" }),
      adminDb.collection("plaidSecrets").doc(UID).collection("items").doc("item").set({ encryptedAccessToken: encryptPlaidAccessToken("access-sandbox-synthetic"), environment: "sandbox" }),
      user.collection("accounts").doc("checking").set({ id: "checking", name: "Private Checking", type: "checking", plaidItemId: "item", plaidAccountId: "bank-checking", openingBalance: 0 }),
      user.collection("categories").doc("building").set({ id: "building", name: "Building", type: "expense", subCategories: [{ id: "repairs", name: "Repairs", subCategories: [] }] }),
      user.collection("categories").doc("office").set({ id: "office", name: "Office", type: "expense" }),
      user.collection("categories").doc("gifts").set({ id: "gifts", name: "Gifts", type: "income" }),
      user.collection("categorizationRules").doc("paper").set(rule("paper", "Paper Co")),
      user.collection("transactions").doc("earlier").set(transaction("earlier", "expense", 900, {
        merchantName: "Hardware", category: "Building > Repairs", categoryId: "repairs", classificationLocked: true, categorizationSource: "manual", categorizationStatus: "manually-categorized",
      })),
    ]);
    const bankEntry = (transaction_id: string, merchant_name: string, overrides = {}) => ({
      transaction_id, account_id: "bank-checking", amount: 20, date: "2026-11-10", name: `${merchant_name} CARD 4111111111111111`, merchant_name, pending: false,
      iso_currency_code: "USD", personal_finance_category: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_OTHER" }, ...overrides,
    });
    const entry = (id: string) => user.collection("transactions").doc(stablePlaidTransactionDocumentId("item", id));
    const read = async (id: string) => (await entry(id).get()).data();
    const decision = async (id: string) => (await user.collection("categorizationAudit").doc(`claude-${entry(id).id}`).get()).data();
    type Sent = { system: Array<{ text: string }>; messages: Array<{ content: string }> };
    const asked: Sent[] = [];
    let claudeWorks = true;
    let whileThinking = async () => {};
    const sync = async (updates: { added?: unknown[]; modified?: unknown[] }) => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const address = String(url instanceof Request ? url.url : url);
        if (address.includes("api.anthropic.com")) {
          if (!claudeWorks) return Response.json({ type: "error", error: { type: "api_error", message: "down" } }, { status: 500 });
          const body = JSON.parse(String(init?.body)) as Sent;
          asked.push(body);
          await whileThinking();
          const key = (path: string) => body.system[1].text.split("\n").find((line) => line.endsWith(`: ${path}`))!.split(":")[0];
          const answers: Record<string, object> = {
            Hardware: { kind: "category", category: key("Building > Repairs"), confidence: "high" },
            Touched: { kind: "category", category: key("Building > Repairs"), confidence: "high" },
            Bazaar: { kind: "category", category: key("Office"), confidence: "medium" },
            Swap: { kind: "transfer", category: null, confidence: "high" },
            Wrongway: { kind: "category", category: key("Office"), confidence: "high" },
          };
          const { entries } = JSON.parse(body.messages[0].content) as { entries: Array<{ ref: string; merchant: string }> };
          const decisions = entries.map(({ ref, merchant }) => ({ ref, reason: "Made up.", ...answers[merchant] }));
          return Response.json({ id: "msg", type: "message", role: "assistant", model: "m", stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ decisions }) }] });
        }
        return Response.json(address.includes("transactions/sync")
          ? { added: [], modified: [], removed: [], ...updates, next_cursor: "next", has_more: false }
          : { accounts: [], item: {} });
      }) as typeof fetch;
      try {
        const response = await syncPost(request("http://localhost/api/plaid/sync", { plaidItemId: "item" }));
        return { status: response.status, body: await response.json() };
      } finally { globalThis.fetch = realFetch; }
    };
    try {
      // Off for an owner who has not agreed, and a failure at Claude does not fail the sync.
      await sync({ added: [bankEntry("hardware", "Hardware")] });
      expect(asked).toHaveLength(0);
      vi.stubEnv("CLAUDE_CATEGORIZATION_OWNER_UIDS", `someone, ${UID}`);
      claudeWorks = false;
      expect(await sync({})).toMatchObject({ status: 200, body: { claude: { categorized: 0, suggested: 0 } } });
      expect(await read("hardware")).toMatchObject({ category: "Uncategorized", categorizationStatus: "needs-categorization" });
      claudeWorks = true;

      // The owner files "touched" themselves while Claude is still thinking.
      const byHand = { category: "Office", categoryId: "office", categorizationSource: "manual", categorizationStatus: "manually-categorized", classificationLocked: true };
      whileThinking = async () => { await entry("touched").update(byHand); };
      const added = [
        bankEntry("touched", "Touched"), bankEntry("bazaar", "Bazaar"), bankEntry("swap", "Swap"),
        bankEntry("wrongway", "Wrongway", { amount: -50 }), bankEntry("paper", "Paper Co"),
        bankEntry("pending", "Hardware", { pending: true }),
        bankEntry("flagged", "Flagged", { personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" } }),
      ];
      expect((await sync({ added })).body.claude).toEqual({ categorized: 1, suggested: 3 });
      whileThinking = async () => {};
      expect(await read("hardware")).toMatchObject({ category: "Building > Repairs", categoryId: "repairs", categorizationStatus: "auto-categorized", categorizationSource: "claude" });
      expect(await read("touched")).toMatchObject(byHand);
      expect(await read("paper")).toMatchObject({ categoryId: "office", categorizationSource: "rule" });
      for (const id of ["bazaar", "swap", "wrongway", "pending"]) {
        expect(await read(id)).toMatchObject({ category: "Uncategorized", categorizationStatus: "needs-categorization" });
        expect((await read(id))?.categoryId).toBeUndefined();
      }
      expect(await read("flagged")).toMatchObject({ possibleTransfer: true, categorizationStatus: "needs-review" });
      expect(await decision("bazaar")).toMatchObject({ type: "claude-suggestion", categoryId: "office", confidence: "medium" });
      expect(await decision("swap")).toMatchObject({ type: "claude-suggestion", kind: "transfer" });
      expect(await decision("wrongway")).toMatchObject({ type: "claude-suggestion", kind: "unsure" });
      expect(await decision("touched")).toBeUndefined();

      // Only what is needed is sent, and each entry is sent once.
      const sent = JSON.stringify(asked);
      expect(asked).toHaveLength(1);
      for (const secret of [UID, "Private Checking", "bank-checking", "4111", entry("hardware").id, "Paper Co", "Flagged"]) expect(sent).not.toContain(secret);
      expect(JSON.parse(asked[0].messages[0].content).ownersPastChoices).toEqual([expect.objectContaining({ merchant: "Hardware", times: 1 })]);
      await sync({});
      expect(asked).toHaveLength(1);

      // The bank resending an entry keeps Claude's category; a new amount asks for a look.
      await sync({ modified: [bankEntry("hardware", "Hardware")] });
      expect(await read("hardware")).toMatchObject({ categoryId: "repairs", categorizationStatus: "auto-categorized", categorizationSource: "claude" });
      await sync({ modified: [bankEntry("hardware", "Hardware", { amount: 25 })] });
      expect(await read("hardware")).toMatchObject({ amountMinor: 2500, categoryId: "repairs", categorizationStatus: "needs-review" });
      await sync({ modified: [bankEntry("hardware", "Hardware", { amount: 25, personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" } })] });
      expect(await read("hardware")).toMatchObject({ category: "Uncategorized", possibleTransfer: true });
      expect((await read("hardware"))?.categoryId).toBeUndefined();

      // A rule made later replaces Claude's category but not the owner's.
      await sync({ added: [bankEntry("hardware-2", "Hardware")] });
      expect(await read("hardware-2")).toMatchObject({ categorizationSource: "claude" });
      await user.collection("categorizationRules").doc("hardware").set(rule("hardware", "Hardware"));
      expect((await applyPost(request("http://localhost/api/categorization/apply", {}))).status).toBe(200);
      expect(await read("hardware-2")).toMatchObject({ categoryId: "office", categorizationSource: "rule" });
      expect((await user.collection("transactions").doc("earlier").get()).data()).toMatchObject({ categoryId: "repairs", categorizationSource: "manual" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("imports from the chosen day and holds back entries already in the books", async () => {
    vi.stubEnv("PLAID_ENV", "sandbox");
    vi.stubEnv("PLAID_CLIENT_ID", "synthetic");
    vi.stubEnv("PLAID_SECRET", "synthetic");
    vi.stubEnv("PLAID_TOKEN_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    const { encryptPlaidAccessToken } = await import("@/lib/plaid-crypto");
    const { stablePlaidTransactionDocumentId } = await import("@/lib/plaid-mapping");
    const { syncPlaidItem, removePlaidItemData } = await import("@/lib/plaid-sync");
    const { POST: mapPost } = await import("@/app/api/plaid/accounts/map/route");
    const { POST: answerPost } = await import("@/app/api/plaid/duplicates/route");
    const user = adminDb.collection("users").doc(UID);
    const mine = (id: string, amountMinor: number, overrides = {}) =>
      user.collection("transactions").doc(id).set(transaction(id, "expense", amountMinor, { source: "actual", provider: null, providerTransactionId: null, ...overrides }));
    await Promise.all([
      user.collection("plaidItems").doc("item").set({ status: "healthy", syncCursor: "too-early", availableAccounts: [{ plaidAccountId: "bank-checking", name: "Checking", type: "depository", subtype: "checking" }] }),
      user.collection("plaidItems").doc("old-item").set({ status: "disconnected" }),
      adminDb.collection("plaidSecrets").doc(UID).collection("items").doc("item").set({ encryptedAccessToken: encryptPlaidAccessToken("access-sandbox-synthetic"), environment: "sandbox" }),
      user.collection("accounts").doc("checking").set({ id: "checking", name: "Checking", type: "checking", classification: "asset", openingBalance: 100, plaidItemId: "old-item", plaidAccountId: "old-bank-checking" }),
      user.collection("settings").doc("main").set({ primaryAccountId: "checking" }),
      mine("rent", 10000), mine("lunch", 1200), mine("tip", 5000), mine("coffee", 400),
    ]);
    const bankEntry = (transaction_id: string, amount: number, overrides = {}) => ({
      transaction_id, account_id: "bank-checking", amount, date: "2026-11-11", name: `BANK ${transaction_id}`, pending: false, iso_currency_code: "USD", ...overrides,
    });
    const cursors: unknown[] = [];
    const sync = async (updates: { added?: unknown[]; modified?: unknown[]; removed?: unknown[] }) => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (!String(url).includes("transactions/sync")) return Response.json({ accounts: [], item: {} });
        cursors.push(JSON.parse(String(init?.body)).cursor);
        return Response.json({ added: [], modified: [], removed: [], ...updates, next_cursor: "next", has_more: false });
      }) as typeof fetch;
      try { return await syncPlaidItem({ uid: UID, plaidItemId: "item", reason: "manual" }); } finally { globalThis.fetch = realFetch; }
    };
    const idOf = (id: string) => stablePlaidTransactionDocumentId("item", id);
    const read = async (id: string) => (await user.collection("transactions").doc(idOf(id)).get()).data();
    const hold = async (id: string) => (await user.collection("categorizationAudit").doc(`duplicate-${idOf(id)}`).get()).data();
    const expenses = async () => (await user.collection("financialSummaries").doc("year-2026").get()).data()?.expenses;
    const map = (startDate?: string) => mapPost(request("http://localhost/api/plaid/accounts/map", {
      plaidItemId: "item", mappings: [{ plaidAccountId: "bank-checking", action: "existing", accountId: "checking", startDate }],
    }));
    const answer = (ids: string[], choice: string) => answerPost(request("http://localhost/api/plaid/duplicates", { transactionIds: ids.map(idOf), answer: choice }));
    try {
      // A sync before the accounts are chosen reads nothing, so no history is lost.
      await sync({ added: [bankEntry("early", 1)] });
      expect(cursors).toEqual([]);
      expect((await map()).status).toBe(500);
      expect((await map("2026-11-10")).status).toBe(200);

      const first = await sync({ added: [
        bankEntry("old", 77, { date: "2026-11-09" }), bankEntry("first-day", 5, { date: "2026-11-10" }),
        bankEntry("rent", 100), bankEntry("rent-again", 100), bankEntry("deposit", -100),
        bankEntry("lunch", 12), bankEntry("tip", 50, { pending: true }), bankEntry("coffee", 4, { date: "2026-11-14" }),
      ] });
      expect(cursors).toEqual([undefined]);
      expect(first.possibleDuplicates).toBe(3);
      expect(await read("old")).toBeUndefined();
      expect(await read("first-day")).toMatchObject({ amountMinor: 500 });
      expect(await read("rent")).toBeUndefined();
      expect(await hold("rent")).toMatchObject({ status: "waiting", matchedTransactionId: "rent" });
      // One entry in the books answers for one bank entry, in one direction, a few days apart.
      for (const id of ["rent-again", "deposit", "coffee"]) expect(await read(id)).toBeDefined();
      expect(await expenses()).toBe(100 + 12 + 50 + 4 + 5 + 100 + 4);

      expect((await answer(["rent", "missing"], "same")).status).toBe(200);
      expect((await answer(["lunch"], "separate")).status).toBe(200);
      expect(await (await answer(["lunch", "rent"], "separate")).json()).toEqual({ resolved: 0 });
      expect((await answer([], "same")).status).toBe(400);
      expect(await read("rent")).toBeUndefined();
      expect(await read("lunch")).toMatchObject({ amountMinor: 1200, provider: "plaid", categorizationStatus: "needs-categorization" });
      expect(await expenses()).toBe(275 + 12);

      // Answers hold when the bank resends. A pending entry carries its answer to the posted one.
      await answer(["tip"], "same");
      const again = await sync({
        added: [bankEntry("tip-posted", 50, { pending_transaction_id: "tip" })],
        modified: [bankEntry("rent", 100, { merchant_name: "Landlord" }), bankEntry("lunch", 12, { merchant_name: "Cafe" })],
        removed: [{ transaction_id: "tip" }],
      });
      expect(again.possibleDuplicates).toBe(0);
      expect(await hold("rent")).toMatchObject({ status: "same" });
      expect(await read("lunch")).toMatchObject({ description: "Cafe" });
      expect(await hold("tip")).toBeUndefined();
      expect(await hold("tip-posted")).toMatchObject({ status: "same", matchedTransactionId: "tip" });
      expect(await read("tip-posted")).toBeUndefined();

      // A new amount asks again instead of counting it twice.
      expect((await sync({ modified: [bankEntry("tip-posted", 58)] })).possibleDuplicates).toBe(1);
      expect(await hold("tip-posted")).toMatchObject({ status: "waiting", transaction: { amountMinor: 5800 } });
      expect(await read("tip-posted")).toBeUndefined();
      await sync({ removed: [{ transaction_id: "tip-posted" }] });
      expect(await hold("tip-posted")).toBeUndefined();

      await removePlaidItemData({ uid: UID, plaidItemId: "item" });
      expect(await hold("rent")).toBeUndefined();
      expect((await user.collection("transactions").get()).docs.map((document) => document.id).sort()).toEqual(["coffee", "lunch", "rent", "tip"]);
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
