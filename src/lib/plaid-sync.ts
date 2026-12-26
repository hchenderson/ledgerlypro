import "server-only";

import { createHash } from "node:crypto";

import { FieldValue, Timestamp } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { transactionBalanceDelta } from "@/lib/accounts";
import { buildFinancialAggregateDocuments } from "@/lib/financial-aggregates";
import { envelopeEventForTransaction } from "@/lib/envelopes";
import {
  PlaidApiError,
  PlaidEnvironmentMismatchError,
  plaidConfigurationStatus,
  plaidEnvironmentFromAccessToken,
  plaidRequest,
  type PlaidEnvironment,
} from "@/lib/plaid-client";
import { decryptPlaidAccessToken } from "@/lib/plaid-crypto";
import { bankDuplicateId, findBankDuplicate, type BankDuplicate } from "@/lib/bank-duplicates";
import { claudeDecisionId } from "@/lib/claude-categorization";
import { withoutUndefined } from "@/lib/firestore-values";
import {
  normalizePlaidTransaction,
  stablePlaidTransactionDocumentId,
  type PlaidAccountPayload,
  type PlaidTransactionPayload,
} from "@/lib/plaid-mapping";
import type {
  Account,
  CategorizationRule,
  PlaidItemStatus,
  Transaction,
} from "@/types";
import { synchronizeLinkedRecurringActual } from "@/lib/recurring-reconciliation-server";

interface PlaidSyncResponse {
  added: PlaidTransactionPayload[];
  modified: PlaidTransactionPayload[];
  removed: Array<{ transaction_id: string }>;
  next_cursor: string;
  has_more: boolean;
}

interface PlaidAccountsResponse {
  accounts: PlaidAccountPayload[];
  item?: {
    item_id: string;
    institution_id?: string | null;
    institution_name?: string | null;
    consent_expiration_time?: string | null;
    error?: { error_code?: string; error_message?: string } | null;
  };
}

interface PlaidItemSecret {
  encryptedAccessToken: string;
  environment?: PlaidEnvironment;
}

const MAX_SYNC_RESTARTS = 3;
const WRITE_CHUNK_SIZE = 120;

function userRef(uid: string) {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  return adminDb.collection("users").doc(uid);
}

function privateItemRef(uid: string, plaidItemId: string) {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  return adminDb
    .collection("plaidSecrets")
    .doc(uid)
    .collection("items")
    .doc(plaidItemId);
}

export async function getPlaidAccessTokenRecord(
  uid: string,
  plaidItemId: string,
) {
  const snapshot = await privateItemRef(uid, plaidItemId).get();
  if (!snapshot.exists) throw new Error("Plaid connection secret was not found.");
  const secret = snapshot.data() as PlaidItemSecret;
  const accessToken = decryptPlaidAccessToken(secret.encryptedAccessToken);
  const environment =
    secret.environment ?? plaidEnvironmentFromAccessToken(accessToken);
  return { accessToken, environment };
}

export async function getPlaidAccessToken(uid: string, plaidItemId: string) {
  const record = await getPlaidAccessTokenRecord(uid, plaidItemId);
  const currentEnvironment = plaidConfigurationStatus().environment;
  if (
    !record.environment ||
    record.environment !== currentEnvironment
  ) {
    throw new PlaidEnvironmentMismatchError(
      record.environment,
      currentEnvironment,
    );
  }
  return record.accessToken;
}

export async function fetchPlaidSyncUpdates(
  accessToken: string,
  initialCursor?: string | null,
) {
  for (let attempt = 0; attempt < MAX_SYNC_RESTARTS; attempt += 1) {
    const added: PlaidTransactionPayload[] = [];
    const modified: PlaidTransactionPayload[] = [];
    const removed: Array<{ transaction_id: string }> = [];
    let cursor = initialCursor ?? undefined;
    try {
      do {
        const response = await plaidRequest<PlaidSyncResponse>(
          "transactions/sync",
          {
            access_token: accessToken,
            ...(cursor ? { cursor } : {}),
            options: {
              include_original_description: true,
              personal_finance_category_version: "v2",
            },
          },
        );
        added.push(...response.added);
        modified.push(...response.modified);
        removed.push(...response.removed);
        cursor = response.next_cursor;
        if (!response.has_more) {
          return { added, modified, removed, nextCursor: cursor ?? "" };
        }
      } while (true);
    } catch (error) {
      if (
        error instanceof PlaidApiError &&
        error.errorCode === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" &&
        attempt < MAX_SYNC_RESTARTS - 1
      ) {
        continue;
      }
      throw error;
    }
  }
  throw new Error("Plaid transaction synchronization could not stabilize.");
}

function preserveUserClassification(
  incoming: Transaction,
  existing?: Transaction | null,
) {
  if (!existing) return incoming;
  const manuallyControlled =
    existing.classificationLocked ||
    existing.categorizationSource === "manual" ||
    existing.type === "transfer";
  if (!manuallyControlled) return incoming;
  const providerChanged =
    (existing.sourceAmountMinor ?? Math.round(existing.amount * 100)) !== incoming.sourceAmountMinor ||
    (existing.sourceTransactionDate ?? existing.date.slice(0, 10)) !== incoming.sourceTransactionDate ||
    existing.postingStatus !== incoming.postingStatus;
  return {
    ...incoming,
    description: existing.description,
    category: existing.category,
    categoryId: existing.categoryId,
    envelopeId: existing.envelopeId,
    allocations: existing.allocations,
    allocationStatus: existing.allocationStatus,
    transferId: existing.transferId,
    transferDirection: existing.transferDirection,
    transferPurpose: existing.transferPurpose,
    relatedEnvelopeId: existing.relatedEnvelopeId,
    linkedTransactionId: existing.linkedTransactionId,
    type: existing.type,
    // Once the owner has said it is not a transfer, the bank's guess stays off.
    possibleTransfer: existing.possibleTransfer === false ? false : incoming.possibleTransfer,
    categorizationStatus: providerChanged
      ? "needs-review" as const
      : existing.categorizationStatus,
    categorizationSource: existing.categorizationSource,
    categorizationRuleId: existing.categorizationRuleId,
    classificationLocked: existing.classificationLocked,
    categorizedAt: existing.categorizedAt,
    reviewedAt: existing.reviewedAt,
    refundOfTransactionId: existing.refundOfTransactionId,
    refundStatus: existing.refundStatus,
  };
}

/**
 * A category Claude chose stays when the bank resends the entry. A rule that now matches, or the
 * bank now calling it a transfer, takes over instead.
 */
function preserveClaudeClassification(
  incoming: Transaction,
  existing?: Transaction | null,
): Transaction {
  if (
    existing?.categorizationSource !== "claude" ||
    incoming.categorizationSource !== "uncategorized" ||
    incoming.categorizationStatus !== "needs-categorization"
  ) {
    return incoming;
  }
  const providerChanged =
    existing.sourceAmountMinor !== incoming.sourceAmountMinor ||
    existing.sourceTransactionDate !== incoming.sourceTransactionDate ||
    existing.postingStatus !== incoming.postingStatus;
  return {
    ...incoming,
    category: existing.category,
    categoryId: existing.categoryId,
    categorizationStatus: providerChanged ? "needs-review" : existing.categorizationStatus,
    categorizationSource: existing.categorizationSource,
    categorizedAt: existing.categorizedAt,
  };
}

function inheritPendingClassification(
  incoming: Transaction,
  pending?: Transaction | null,
) {
  if (!pending) return incoming;
  if (
    !pending.classificationLocked &&
    pending.categorizationSource !== "manual" &&
    !pending.categoryId
  ) {
    return incoming;
  }
  return preserveUserClassification(incoming, pending);
}

function preserveRecurringReconciliation(
  incoming: Transaction,
  existing?: Transaction | null,
) {
  if (!existing?.recurringOccurrenceId) return incoming;
  return {
    ...incoming,
    recurringOccurrenceId: existing.recurringOccurrenceId,
    recurringOriginalDueDate: existing.recurringOriginalDueDate,
    recurringExpectedAmount: existing.recurringExpectedAmount,
    recurringReconciliationStatus: existing.recurringReconciliationStatus,
  };
}

export async function rebuildServerAggregates(uid: string, years: Set<number>) {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  const transactionsRef = userRef(uid).collection("transactions");
  const summariesRef = userRef(uid).collection("financialSummaries");
  for (const year of years) {
    const start = new Date(year, 0, 1).toISOString();
    const end = new Date(year, 11, 31, 23, 59, 59, 999).toISOString();
    const snapshot = await transactionsRef
      .where("date", ">=", start)
      .where("date", "<=", end)
      .get();
    const transactions = snapshot.docs.map(
      (document) => ({ ...document.data(), id: document.id }) as Transaction,
    );
    const accountIds = new Set(
      transactions
        .map((transaction) => transaction.accountId)
        .filter((accountId): accountId is string => Boolean(accountId)),
    );
    const documents = [
      ...buildFinancialAggregateDocuments(transactions, year),
      ...[...accountIds].flatMap((accountId) =>
        buildFinancialAggregateDocuments(transactions, year, accountId),
      ),
    ];
    for (let index = 0; index < documents.length; index += 400) {
      const batch = adminDb.batch();
      documents.slice(index, index + 400).forEach((summary) => {
        batch.set(summariesRef.doc(summary.id), summary);
      });
      await batch.commit();
    }
  }
}

export async function removePlaidItemData({
  uid,
  plaidItemId,
}: {
  uid: string;
  plaidItemId: string;
}) {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  const user = userRef(uid);
  const [transactionsSnapshot, accountsSnapshot, balanceSnapshot, duplicatesSnapshot] =
    await Promise.all([
      user
        .collection("transactions")
        .where("providerItemId", "==", plaidItemId)
        .get(),
      user.collection("accounts").where("plaidItemId", "==", plaidItemId).get(),
      user
        .collection("balanceSnapshots")
        .where("plaidItemId", "==", plaidItemId)
        .get(),
      user
        .collection("categorizationAudit")
        .where("plaidItemId", "==", plaidItemId)
        .get(),
    ]);
  const affectedYears = new Set<number>();
  for (const document of transactionsSnapshot.docs) {
    const transaction = {
      ...document.data(),
      id: document.id,
    } as Transaction;
    if (!transaction.recurringOccurrenceId) continue;
    await synchronizeLinkedRecurringActual({
      uid,
      transaction: {
        ...transaction,
        postingStatus: "removed",
        providerRemovedAt: new Date().toISOString(),
        recurringReconciliationStatus: "exception",
      },
      reason: "linked-bank-connection-disconnected",
    });
  }
  const references = [
    ...transactionsSnapshot.docs.flatMap((document) => {
      const transaction = document.data() as Transaction;
      const year = Number((transaction.ledgerDate ?? transaction.date.slice(0, 10)).slice(0, 4));
      if (Number.isFinite(year)) affectedYears.add(year);
      return [
        document.ref,
        user.collection("envelopeEvents").doc(`transaction-${document.id}`),
        user.collection("categorizationAudit").doc(claudeDecisionId(document.id)),
      ];
    }),
    ...balanceSnapshot.docs.map((document) => document.ref),
    ...duplicatesSnapshot.docs.map((document) => document.ref),
  ];
  for (let index = 0; index < references.length; index += 450) {
    const batch = adminDb.batch();
    references.slice(index, index + 450).forEach((reference) => batch.delete(reference));
    await batch.commit();
  }
  for (let index = 0; index < accountsSnapshot.docs.length; index += 150) {
    const batch = adminDb.batch();
    accountsSnapshot.docs.slice(index, index + 150).forEach((document) => {
      batch.set(
        document.ref,
        {
          plaidItemId: FieldValue.delete(),
          plaidAccountId: FieldValue.delete(),
          institutionId: FieldValue.delete(),
          institutionName: FieldValue.delete(),
          institutionCurrentBalance: FieldValue.delete(),
          institutionAvailableBalance: FieldValue.delete(),
          institutionCreditLimit: FieldValue.delete(),
          institutionBalanceUpdatedAt: FieldValue.delete(),
          institutionBalanceIsRealtime: FieldValue.delete(),
          plaidConnectionStatus: "disconnected",
        },
        { merge: true },
      );
    });
    await batch.commit();
  }
  if (affectedYears.size > 0) await rebuildServerAggregates(uid, affectedYears);
  return {
    deletedTransactions: transactionsSnapshot.size,
    unlinkedAccounts: accountsSnapshot.size,
  };
}

export async function refreshPlaidBalances({
  uid,
  plaidItemId,
  realtime = false,
}: {
  uid: string;
  plaidItemId: string;
  realtime?: boolean;
}) {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  const accessToken = await getPlaidAccessToken(uid, plaidItemId);
  const response = await plaidRequest<PlaidAccountsResponse>(
    realtime ? "accounts/balance/get" : "accounts/get",
    { access_token: accessToken },
  );
  const accountsSnapshot = await userRef(uid)
    .collection("accounts")
    .where("plaidItemId", "==", plaidItemId)
    .get();
  const byProviderId = new Map(
    accountsSnapshot.docs.map((document) => [
      (document.data() as Account).plaidAccountId,
      document,
    ]),
  );
  const recordedAt = new Date().toISOString();
  const retentionDays = Math.max(
    30,
    Number(process.env.PLAID_BALANCE_SNAPSHOT_RETENTION_DAYS) || 400,
  );
  const batch = adminDb.batch();
  let updated = 0;
  for (const account of response.accounts) {
    const mappedDocument = byProviderId.get(account.account_id);
    if (!mappedDocument) continue;
    updated += 1;
    batch.set(
      mappedDocument.ref,
      {
        institutionCurrentBalance: account.balances.current ?? null,
        institutionAvailableBalance: account.balances.available ?? null,
        institutionCreditLimit: account.balances.limit ?? null,
        institutionBalanceUpdatedAt: recordedAt,
        institutionBalanceIsRealtime: realtime,
        plaidConnectionStatus: "healthy",
      },
      { merge: true },
    );
    const snapshotId = `${mappedDocument.id}-${createHash("sha256")
      .update(recordedAt)
      .digest("hex")
      .slice(0, 16)}`;
    batch.set(userRef(uid).collection("balanceSnapshots").doc(snapshotId), {
      id: snapshotId,
      accountId: mappedDocument.id,
      plaidItemId,
      currentBalance: account.balances.current ?? null,
      availableBalance: account.balances.available ?? null,
      creditLimit: account.balances.limit ?? null,
      isRealtime: realtime,
      recordedAt,
      expiresAt: Timestamp.fromMillis(
        Date.now() + retentionDays * 24 * 60 * 60 * 1000,
      ),
    });
  }
  batch.set(
    userRef(uid).collection("plaidItems").doc(plaidItemId),
    {
      status: "healthy",
      lastBalanceUpdate: recordedAt,
      consentExpiresAt: response.item?.consent_expiration_time ?? null,
      updatedAt: recordedAt,
    },
    { merge: true },
  );
  await batch.commit();
  return { updated, recordedAt, realtime };
}

export async function estimateOpeningBalances(uid: string, plaidItemId: string) {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  const accountsSnapshot = await userRef(uid)
    .collection("accounts")
    .where("plaidItemId", "==", plaidItemId)
    .get();
  const transactionsSnapshot = await userRef(uid)
    .collection("transactions")
    .where("providerItemId", "==", plaidItemId)
    .get();
  const transactions = transactionsSnapshot.docs.map(
    (document) => ({ ...document.data(), id: document.id }) as Transaction,
  );
  const batch = adminDb.batch();
  let changed = 0;
  for (const accountDocument of accountsSnapshot.docs) {
    const account = { ...accountDocument.data(), id: accountDocument.id } as Account;
    if (!account.openingBalanceEstimated) continue;
    if (account.institutionCurrentBalance === null || account.institutionCurrentBalance === undefined) {
      continue;
    }
    const signedInstitutionBalance =
      account.classification === "liability"
        ? -Math.abs(account.institutionCurrentBalance)
        : account.institutionCurrentBalance;
    const activity = transactions
      .filter((transaction) => transaction.accountId === account.id)
      .reduce(
        (total, transaction) =>
          total + transactionBalanceDelta(transaction),
        0,
      );
    batch.set(
      accountDocument.ref,
      {
        openingBalance: signedInstitutionBalance - activity,
        openingBalanceEstimated: true,
      },
      { merge: true },
    );
    changed += 1;
  }
  if (changed > 0) await batch.commit();
}

export async function syncPlaidItem({
  uid,
  plaidItemId,
  reason,
}: {
  uid: string;
  plaidItemId: string;
  reason: "initial" | "webhook" | "manual" | "scheduled";
}) {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  const itemRef = userRef(uid).collection("plaidItems").doc(plaidItemId);
  const leaseId = createHash("sha256")
    .update(`${uid}:${plaidItemId}:${Date.now()}:${Math.random()}`)
    .digest("hex")
    .slice(0, 24);
  const now = new Date();
  await adminDb.runTransaction(async (transaction) => {
    const item = await transaction.get(itemRef);
    if (!item.exists) throw new Error("Plaid connection was not found.");
    const leaseExpiresAt = item.data()?.syncLeaseExpiresAt as Timestamp | undefined;
    if (leaseExpiresAt && leaseExpiresAt.toMillis() > now.getTime()) {
      throw new Error("This institution is already syncing.");
    }
    transaction.set(
      itemRef,
      {
        status: "syncing",
        syncLeaseId: leaseId,
        syncLeaseExpiresAt: Timestamp.fromMillis(now.getTime() + 5 * 60_000),
        updatedAt: now.toISOString(),
      },
      { merge: true },
    );
  });

  try {
    const [itemSnapshot, rulesSnapshot, accountsSnapshot, settingsSnapshot] =
      await Promise.all([
        itemRef.get(),
        userRef(uid).collection("categorizationRules").where("enabled", "==", true).get(),
        userRef(uid).collection("accounts").where("plaidItemId", "==", plaidItemId).get(),
        userRef(uid).collection("settings").doc("main").get(),
      ]);
    const item = itemSnapshot.data() ?? {};
    const accessToken = await getPlaidAccessToken(uid, plaidItemId);
    const rules = rulesSnapshot.docs.map(
      (document) => ({ ...document.data(), id: document.id }) as CategorizationRule,
    );
    const accountByProviderId = new Map(
      accountsSnapshot.docs
        .map(
          (document) =>
            ({ ...document.data(), id: document.id }) as Account,
        )
        .filter((account) => account.plaidAccountId)
        .map((account) => [account.plaidAccountId!, account.id]),
    );
    const savedCursor = typeof item.syncCursor === "string" ? item.syncCursor : undefined;
    // Plaid can announce new entries before the owner has said where the accounts belong.
    // Reading them then would move the cursor past history nobody has stored.
    const updates = accountByProviderId.size > 0
      ? await fetchPlaidSyncUpdates(accessToken, savedCursor)
      : { added: [], modified: [], removed: [], nextCursor: savedCursor ?? null };
    const transactionsRef = userRef(uid).collection("transactions");
    const envelopeEventsRef = userRef(uid).collection("envelopeEvents");
    const primaryAccountId = settingsSnapshot.data()?.primaryAccountId as
      | string
      | undefined;
    const providerUpdates = [...updates.added, ...updates.modified].filter(
      (transaction) => accountByProviderId.has(transaction.account_id),
    );
    const idsToLoad = new Set<string>();
    providerUpdates.forEach((transaction) => {
      idsToLoad.add(
        stablePlaidTransactionDocumentId(plaidItemId, transaction.transaction_id),
      );
      if (transaction.pending_transaction_id) {
        idsToLoad.add(
          stablePlaidTransactionDocumentId(
            plaidItemId,
            transaction.pending_transaction_id,
          ),
        );
      }
    });
    updates.removed.forEach((removed) =>
      idsToLoad.add(
        stablePlaidTransactionDocumentId(plaidItemId, removed.transaction_id),
      ),
    );
    const existingSnapshots = await Promise.all(
      [...idsToLoad].map((id) => transactionsRef.doc(id).get()),
    );
    const existingById = new Map(
      existingSnapshots
        .filter((snapshot) => snapshot.exists)
        .map((snapshot) => [
          snapshot.id,
          { ...snapshot.data(), id: snapshot.id } as Transaction,
        ]),
    );
    const importStartDates = (item.importStartDates ?? {}) as Record<string, string>;
    const auditRef = userRef(uid).collection("categorizationAudit");
    const holdsSnapshot = await auditRef.where("type", "==", "bank-duplicate").get();
    const holdById = new Map(
      holdsSnapshot.docs.map((document) => {
        const hold = document.data() as BankDuplicate;
        return [hold.transactionId, hold];
      }),
    );
    const claimedMatches = new Set(
      [...holdById.values()]
        .filter((hold) => hold.status !== "separate")
        .map((hold) => hold.matchedTransactionId),
    );
    // Only entries near the new ones can repeat them. A week covers the time zone edges too.
    const newDates = providerUpdates.map((transaction) => transaction.date).sort();
    const shiftDay = (date: string, days: number) =>
      new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
    const ledgerNearby = newDates.length > 0
      ? (await transactionsRef
          .where("date", ">=", shiftDay(newDates[0], -7))
          .where("date", "<=", shiftDay(newDates.at(-1)!, 7))
          .get()).docs.map((document) => ({ ...document.data(), id: document.id }) as Transaction)
      : [];
    const heldForReview = new Set<string>();
    const replacedPendingIds = new Set<string>();
    const operations: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
    const linkedRecurringUpdates: Transaction[] = [];
    const refundOriginalsNeedingReview = new Set<string>();
    const refundCreditsNeedingReview = new Set<string>();
    const affectedYears = new Set<number>();
    const syncedAt = new Date().toISOString();

    for (const providerTransaction of providerUpdates) {
      const accountId = accountByProviderId.get(providerTransaction.account_id)!;
      const documentId = stablePlaidTransactionDocumentId(
        plaidItemId,
        providerTransaction.transaction_id,
      );
      const pendingId = providerTransaction.pending_transaction_id
        ? stablePlaidTransactionDocumentId(
            plaidItemId,
            providerTransaction.pending_transaction_id,
          )
        : undefined;
      let next = normalizePlaidTransaction({
        plaidItemId,
        accountId,
        transaction: providerTransaction,
        rules,
        now: syncedAt,
      });
      const existingProviderRecord = existingById.get(documentId);
      const startDate = importStartDates[providerTransaction.account_id];
      const hold = holdById.get(documentId) ?? (pendingId ? holdById.get(pendingId) : undefined);
      const alreadyImported = Boolean(existingProviderRecord || (pendingId && existingById.has(pendingId)));
      if (!alreadyImported) {
        if (startDate && providerTransaction.date < startDate && !hold) continue;
        if (hold?.status !== "separate") {
          const changed = Boolean(hold) && hold!.transaction.sourceAmountMinor !== next.sourceAmountMinor;
          // An answer the owner gave stands until the bank changes the amount. Then they are asked again.
          let matchedTransactionId = hold && (!changed || hold.status === "same") ? hold.matchedTransactionId : undefined;
          if (!matchedTransactionId) {
            if (hold) claimedMatches.delete(hold.matchedTransactionId);
            matchedTransactionId = findBankDuplicate(next, ledgerNearby, claimedMatches, primaryAccountId)?.id;
          }
          if (hold && hold.transactionId !== documentId) {
            operations.push((batch) => batch.delete(auditRef.doc(bankDuplicateId(hold.transactionId))));
          }
          if (matchedTransactionId) {
            claimedMatches.add(matchedTransactionId);
            const held: BankDuplicate = {
              id: bankDuplicateId(documentId),
              type: "bank-duplicate",
              status: hold && !changed ? hold.status : "waiting",
              transactionId: documentId,
              matchedTransactionId,
              plaidItemId,
              transaction: withoutUndefined(next),
              createdAt: hold?.createdAt ?? syncedAt,
              updatedAt: syncedAt,
            };
            if (held.status === "waiting") heldForReview.add(documentId);
            operations.push((batch) => batch.set(auditRef.doc(held.id), held));
            continue;
          }
          if (hold?.transactionId === documentId) {
            operations.push((batch) => batch.delete(auditRef.doc(bankDuplicateId(documentId))));
          }
        }
      }
      if (
        existingProviderRecord &&
        ((existingProviderRecord.sourceAmountMinor ?? Math.round(existingProviderRecord.amount * 100)) !== next.sourceAmountMinor ||
          (existingProviderRecord.sourceTransactionDate ?? existingProviderRecord.date.slice(0, 10)) !== next.sourceTransactionDate)
      ) {
        if (existingProviderRecord.refundOfTransactionId) refundCreditsNeedingReview.add(documentId);
        else refundOriginalsNeedingReview.add(documentId);
      }
      next = inheritPendingClassification(
        preserveClaudeClassification(
          preserveUserClassification(next, existingProviderRecord),
          existingProviderRecord,
        ),
        pendingId ? existingById.get(pendingId) : undefined,
      );
      next = preserveRecurringReconciliation(
        next,
        existingById.get(documentId),
      );
      if (next.recurringOccurrenceId) linkedRecurringUpdates.push(next);
      if (pendingId && pendingId !== documentId) replacedPendingIds.add(pendingId);
      operations.push((batch) => {
        batch.set(
          transactionsRef.doc(documentId),
          {
            ...withoutUndefined(next),
            // The write merges, so a category that no longer applies has to be removed by name.
            ...(existingProviderRecord?.categoryId && !next.categoryId
              ? { categoryId: FieldValue.delete() }
              : {}),
          },
          { merge: true },
        );
        const event =
          next.postingStatus === "posted"
            ? envelopeEventForTransaction(next, primaryAccountId)
            : null;
        const eventRef = envelopeEventsRef.doc(`transaction-${documentId}`);
        if (event) batch.set(eventRef, event, { merge: true });
        else batch.delete(eventRef);
        if (pendingId && pendingId !== documentId) {
          batch.delete(transactionsRef.doc(pendingId));
          batch.delete(envelopeEventsRef.doc(`transaction-${pendingId}`));
        }
      });
      const year = Number(next.ledgerDate?.slice(0, 4));
      if (Number.isFinite(year)) affectedYears.add(year);
    }

    for (const removed of updates.removed) {
      const documentId = stablePlaidTransactionDocumentId(
        plaidItemId,
        removed.transaction_id,
      );
      const existing = existingById.get(documentId);
      if (holdById.has(documentId)) {
        operations.push((batch) => batch.delete(auditRef.doc(bankDuplicateId(documentId))));
      }
      if (!existing) continue;
      // Any later write to a deleted entry would bring it back as a blank record.
      const deleted = replacedPendingIds.has(documentId) ||
        (existing.postingStatus === "pending" && !existing.classificationLocked);
      if (!existing.refundOfTransactionId) refundOriginalsNeedingReview.add(documentId);
      else if (!deleted) refundCreditsNeedingReview.add(documentId);
      if (existing.recurringOccurrenceId) {
        linkedRecurringUpdates.push({
          ...existing,
          postingStatus: "removed",
          providerRemovedAt: syncedAt,
          recurringReconciliationStatus: "exception",
        });
      }
      operations.push((batch) => {
        if (deleted) {
          batch.delete(transactionsRef.doc(documentId));
        } else {
          batch.set(
            transactionsRef.doc(documentId),
            {
              postingStatus: "removed",
              providerRemovedAt: syncedAt,
              categorizationStatus: "needs-review",
              providerLastSyncedAt: syncedAt,
            },
            { merge: true },
          );
        }
        batch.delete(envelopeEventsRef.doc(`transaction-${documentId}`));
      });
      const year = Number((existing.ledgerDate ?? existing.date.slice(0, 10)).slice(0, 4));
      if (Number.isFinite(year)) affectedYears.add(year);
    }

    for (let index = 0; index < operations.length; index += WRITE_CHUNK_SIZE) {
      const batch = adminDb.batch();
      operations
        .slice(index, index + WRITE_CHUNK_SIZE)
        .forEach((operation) => operation(batch));
      await batch.commit();
    }
    for (const originalTransactionId of refundOriginalsNeedingReview) {
      const linkedRefunds = await transactionsRef
        .where("refundOfTransactionId", "==", originalTransactionId)
        .get();
      if (linkedRefunds.empty) continue;
      const batch = adminDb.batch();
      linkedRefunds.docs.forEach((document) => {
        batch.set(document.ref, {
          refundStatus: "exception",
          categorizationStatus: "needs-review",
        }, { merge: true });
      });
      await batch.commit();
    }
    if (refundCreditsNeedingReview.size > 0) {
      const batch = adminDb.batch();
      refundCreditsNeedingReview.forEach((transactionId) => {
        batch.set(transactionsRef.doc(transactionId), {
          refundStatus: "exception",
          categorizationStatus: "needs-review",
        }, { merge: true });
      });
      await batch.commit();
    }
    for (const linkedTransaction of linkedRecurringUpdates) {
      await synchronizeLinkedRecurringActual({
        uid,
        transaction: linkedTransaction,
        reason:
          linkedTransaction.postingStatus === "removed"
            ? "linked-provider-transaction-removed"
            : "linked-provider-transaction-became-ineligible",
        now: syncedAt,
      });
    }

    await refreshPlaidBalances({ uid, plaidItemId, realtime: false });
    await estimateOpeningBalances(uid, plaidItemId);
    if (affectedYears.size > 0) {
      await rebuildServerAggregates(uid, affectedYears);
    }
    await itemRef.set(
      {
        status: "healthy",
        syncCursor: updates.nextCursor,
        lastSuccessfulSync: syncedAt,
        lastSyncReason: reason,
        errorCode: null,
        errorMessage: null,
        syncLeaseId: FieldValue.delete(),
        syncLeaseExpiresAt: FieldValue.delete(),
        updatedAt: syncedAt,
      },
      { merge: true },
    );
    return {
      added: updates.added.length,
      modified: updates.modified.length,
      removed: updates.removed.length,
      possibleDuplicates: heldForReview.size,
      affectedYears: [...affectedYears],
      completedAt: syncedAt,
    };
  } catch (error) {
    const plaidError = error instanceof PlaidApiError ? error : null;
    const attentionCodes = new Set([
      "ITEM_LOGIN_REQUIRED",
      "PENDING_EXPIRATION",
      "PENDING_DISCONNECT",
    ]);
    const status: PlaidItemStatus =
      plaidError?.errorCode && attentionCodes.has(plaidError.errorCode)
        ? "needs-attention"
        : "delayed";
    await itemRef.set(
      {
        status,
        errorCode: plaidError?.errorCode ?? "SYNC_FAILED",
        errorMessage:
          error instanceof Error ? error.message : "Synchronization failed.",
        syncLeaseId: FieldValue.delete(),
        syncLeaseExpiresAt: FieldValue.delete(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
    throw error;
  }
}
