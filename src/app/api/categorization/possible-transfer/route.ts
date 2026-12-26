import { NextResponse } from "next/server";
import { z } from "zod";

import { findCategoryWithPathById } from "@/lib/category-tree";
import { envelopeEventForTransaction } from "@/lib/envelopes";
import { adminDb } from "@/lib/firebaseAdmin";
import { withoutUndefined } from "@/lib/firestore-values";
import { transactionLedgerDate } from "@/lib/ledger-date";
import { rebuildServerAggregates } from "@/lib/plaid-sync";
import { AuthenticationError, requireUid } from "@/lib/requireUid";
import type { Category, Transaction } from "@/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const requestSchema = z.object({
  transactionId: z.string().min(1).max(500).refine((id) => !id.includes("/")),
  categoryId: z.string().min(1).max(500).optional(),
});

class ConflictError extends Error {}

/**
 * The owner chose a category for an entry the bank marked as a possible transfer.
 * `possibleTransfer` is server-owned, so the flag and the category are saved here together.
 * Without a category, it clears the flag on an entry the owner has already categorized,
 * which is how an edit or a split finishes.
 */
export async function POST(request: Request) {
  try {
    const uid = await requireUid(request);
    if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
    const input = requestSchema.parse(await request.json());
    const user = adminDb.collection("users").doc(uid);
    const reference = user.collection("transactions").doc(input.transactionId);
    const year = await adminDb.runTransaction(async (write) => {
      const [snapshot, categories, settings] = await Promise.all([
        write.get(reference),
        write.get(user.collection("categories")),
        write.get(user.collection("settings").doc("main")),
      ]);
      if (!snapshot.exists) throw new ConflictError("The transaction was not found.");
      const current = { ...snapshot.data(), id: snapshot.id } as Transaction;
      if (typeof current.possibleTransfer !== "boolean" || current.type === "transfer" || current.providerRemovedAt) {
        throw new ConflictError("This transaction is not waiting as a possible transfer.");
      }
      if (!input.categoryId) {
        if (current.categorizationStatus !== "manually-categorized") throw new ConflictError("Choose a category first.");
        write.update(reference, { possibleTransfer: false });
        return Number(transactionLedgerDate(current).slice(0, 4));
      }
      const path = findCategoryWithPathById(
        input.categoryId,
        categories.docs.map((document) => ({ ...document.data(), id: document.id }) as Category),
      )?.path.map((item) => item.name).join(" > ");
      if (!path) throw new ConflictError("The category was not found.");

      const now = new Date().toISOString();
      const changes = {
        category: path,
        categoryId: input.categoryId,
        possibleTransfer: false,
        categorizationStatus: "manually-categorized" as const,
        categorizationSource: "manual" as const,
        classificationLocked: true,
        categorizedAt: now,
        reviewedAt: now,
      };
      write.update(reference, changes);
      const event = envelopeEventForTransaction({ ...current, ...changes }, settings.data()?.primaryAccountId);
      const eventReference = user.collection("envelopeEvents").doc(`transaction-${current.id}`);
      if (event) write.set(eventReference, withoutUndefined(event));
      else write.delete(eventReference);
      return Number(transactionLedgerDate(current).slice(0, 4));
    });
    // The category is already saved, so a summary problem must not report it as lost.
    try {
      if (Number.isFinite(year)) await rebuildServerAggregates(uid, new Set([year]));
    } catch (error) {
      console.error("Summaries were not rebuilt after categorizing:", error);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthenticationError) return NextResponse.json({ error: error.message }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Choose a transaction and a category." }, { status: 400 });
    if (error instanceof ConflictError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Possible transfer route failed:", error);
    return NextResponse.json({ error: "The category was not saved." }, { status: 500 });
  }
}
