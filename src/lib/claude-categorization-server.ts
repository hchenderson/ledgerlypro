import "server-only";

import { adminDb } from "@/lib/firebaseAdmin";
import {
  canClaudeCategorize,
  categoryOptions,
  claudeDecisionId,
  describeEntries,
  ownerExamples,
  readDecisions,
  type ClaudeOutcome,
} from "@/lib/claude-categorization";
import { askClaudeForCategories, claudeCategorizationEnabled } from "@/lib/claude-categorization-client";
import { transactionLedgerDate } from "@/lib/ledger-date";
import { rebuildServerAggregates } from "@/lib/plaid-sync";
import { logServerEvent } from "@/lib/server-logger";
import type { CategorizationRule, Category, Transaction } from "@/types";

const BATCH_SIZE = 40;
const PARALLEL = 3;
const MIN_CALL_MS = 20_000;
const MAX_CALL_MS = 90_000;

const asTransaction = (document: FirebaseFirestore.DocumentSnapshot) =>
  ({ ...document.data(), id: document.id }) as Transaction;

const chunk = <T>(items: T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

async function enabledRules(user: FirebaseFirestore.DocumentReference) {
  const snapshot = await user.collection("categorizationRules").where("enabled", "==", true).get();
  return snapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as CategorizationRule);
}

async function waitingEntries(user: FirebaseFirestore.DocumentReference) {
  const [snapshot, rules] = await Promise.all([
    user.collection("transactions").where("categorizationStatus", "==", "needs-categorization").get(),
    enabledRules(user),
  ]);
  const eligible = snapshot.docs.map(asTransaction).filter((transaction) => canClaudeCategorize(transaction, rules));
  if (eligible.length === 0 || !adminDb) return [];
  // An entry Claude has already looked at waits for the owner instead of being asked about again.
  const asked = new Set<string>();
  for (const group of chunk(eligible, 300)) {
    const decisions = await adminDb.getAll(
      ...group.map((transaction) => user.collection("categorizationAudit").doc(claudeDecisionId(transaction.id))),
    );
    decisions.filter((decision) => decision.exists).forEach((decision) => asked.add(decision.id));
  }
  return eligible
    .filter((transaction) => !asked.has(claudeDecisionId(transaction.id)))
    .sort((left, right) => transactionLedgerDate(right).localeCompare(transactionLedgerDate(left)));
}

async function merchantHistory(user: FirebaseFirestore.DocumentReference, transactions: Transaction[]) {
  const merchants = [...new Set(transactions.map((transaction) => transaction.merchantName).filter((name): name is string => Boolean(name)))];
  const snapshots = await Promise.all(
    chunk(merchants, 30).map((names) => user.collection("transactions").where("merchantName", "in", names).limit(500).get()),
  );
  return snapshots.flatMap((snapshot) => snapshot.docs.map(asTransaction));
}

/** Everything is read again here, so a choice made while Claude was thinking always wins. */
async function saveOutcomes(user: FirebaseFirestore.DocumentReference, outcomes: ClaudeOutcome[]) {
  if (!adminDb || outcomes.length === 0) return [];
  const now = new Date().toISOString();
  return adminDb.runTransaction(async (write) => {
    const transactionRefs = outcomes.map((outcome) => user.collection("transactions").doc(outcome.transactionId));
    const decisionRefs = outcomes.map((outcome) => user.collection("categorizationAudit").doc(claudeDecisionId(outcome.transactionId)));
    const [transactions, decisions, rulesSnapshot, categoriesSnapshot] = await Promise.all([
      write.getAll(...transactionRefs),
      write.getAll(...decisionRefs),
      write.get(user.collection("categorizationRules").where("enabled", "==", true)),
      write.get(user.collection("categories")),
    ]);
    const rules = rulesSnapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as CategorizationRule);
    const currentOptions = new Map(
      categoryOptions(categoriesSnapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as Category))
        .map((option) => [option.id, option]),
    );
    const applied: Transaction[] = [];
    outcomes.forEach((outcome, index) => {
      if (!transactions[index].exists || decisions[index].exists) return;
      const current = asTransaction(transactions[index]);
      if (!canClaudeCategorize(current, rules)) return;
      const option = outcome.categoryId ? currentOptions.get(outcome.categoryId) : undefined;
      if (outcome.categoryId && option?.type !== current.type) return;
      if (outcome.apply && option) {
        write.update(transactionRefs[index], {
          category: option.path,
          categoryId: option.id,
          categorizationStatus: "auto-categorized",
          categorizationSource: "claude",
          categorizedAt: now,
        });
        applied.push(current);
      }
      write.set(decisionRefs[index], {
        type: outcome.apply ? "claude-categorized" : "claude-suggestion",
        transactionId: outcome.transactionId,
        kind: outcome.kind,
        ...(option ? { categoryId: option.id, categoryName: option.path } : {}),
        confidence: outcome.confidence,
        reason: outcome.reason,
        createdAt: now,
      });
    });
    return applied;
  });
}

/**
 * Give new bank entries a category after a sync. Rules have already run by then.
 * This never throws: a sync that worked must not be reported as failed because Claude did not answer.
 * Entries it does not reach before the deadline are picked up after the next sync.
 */
export async function categorizeWithClaude(uid: string, deadline: number) {
  const result = { categorized: 0, suggested: 0 };
  if (!adminDb || !claudeCategorizationEnabled(uid)) return result;
  const years = new Set<number>();
  try {
    const user = adminDb.collection("users").doc(uid);
    const waiting = await waitingEntries(user);
    if (waiting.length === 0) return result;
    const categories = await user.collection("categories").get();
    const options = categoryOptions(categories.docs.map((document) => ({ ...document.data(), id: document.id }) as Category));
    if (options.length === 0) return result;

    const batches = chunk(waiting, BATCH_SIZE);
    let failed = false;
    const work = async () => {
      while (!failed && batches.length > 0 && deadline - Date.now() >= MIN_CALL_MS) {
        const transactions = batches.shift()!;
        try {
          const decisions = await askClaudeForCategories({
            options,
            examples: ownerExamples(await merchantHistory(user, transactions), options),
            entries: describeEntries(transactions),
            timeoutMs: Math.min(MAX_CALL_MS, deadline - Date.now()),
          });
          const outcomes = readDecisions(decisions, transactions, options);
          const applied = await saveOutcomes(user, outcomes);
          result.categorized += applied.length;
          result.suggested += outcomes.filter((outcome) => !outcome.apply).length;
          applied.forEach((transaction) => years.add(Number(transactionLedgerDate(transaction).slice(0, 4))));
        } catch (error) {
          failed = true;
          logServerEvent("warn", "claude.categorization.batch-failed", { entries: transactions.length }, error);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
  } catch (error) {
    logServerEvent("error", "claude.categorization.failed", {}, error);
  }
  try {
    if (years.size > 0) await rebuildServerAggregates(uid, years);
  } catch (error) {
    logServerEvent("error", "claude.categorization.summaries-failed", {}, error);
  }
  return result;
}
