import { NextResponse } from "next/server";
import { z } from "zod";

import { bankDuplicateId, type BankDuplicate } from "@/lib/bank-duplicates";
import { envelopeEventForTransaction } from "@/lib/envelopes";
import { adminDb } from "@/lib/firebaseAdmin";
import { withoutUndefined } from "@/lib/firestore-values";
import { transactionLedgerDate } from "@/lib/ledger-date";
import { estimateOpeningBalances, rebuildServerAggregates } from "@/lib/plaid-sync";
import { AuthenticationError, requireUid } from "@/lib/requireUid";

export const runtime = "nodejs";
export const maxDuration = 300;

const requestSchema = z.object({
  transactionIds: z.array(z.string().min(1).max(500).refine((id) => !id.includes("/"))).min(1).max(100),
  answer: z.enum(["same", "separate"]),
});

/**
 * The owner says whether a held bank entry is one they already have. "same" leaves it out for
 * good. "separate" adds it to the books. Answers already given are left as they are.
 */
export async function POST(request: Request) {
  try {
    const uid = await requireUid(request);
    if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
    const input = requestSchema.parse(await request.json());
    const user = adminDb.collection("users").doc(uid);
    const ids = [...new Set(input.transactionIds)];
    const now = new Date().toISOString();
    const resolved = await adminDb.runTransaction(async (write) => {
      const [holds, ledger, settings] = await Promise.all([
        write.getAll(...ids.map((id) => user.collection("categorizationAudit").doc(bankDuplicateId(id)))),
        write.getAll(...ids.map((id) => user.collection("transactions").doc(id))),
        write.get(user.collection("settings").doc("main")),
      ]);
      const answered: BankDuplicate[] = [];
      holds.forEach((snapshot, index) => {
        const hold = snapshot.data() as BankDuplicate | undefined;
        if (hold?.type !== "bank-duplicate" || hold.status !== "waiting") return;
        write.update(snapshot.ref, { status: input.answer, updatedAt: now });
        answered.push(hold);
        if (input.answer === "same" || ledger[index].exists) return;
        write.set(ledger[index].ref, hold.transaction);
        const event = envelopeEventForTransaction(hold.transaction, settings.data()?.primaryAccountId);
        if (event) write.set(user.collection("envelopeEvents").doc(event.id), withoutUndefined(event));
      });
      return answered;
    });
    // The answers are saved by now, so a summary problem must not report them as lost.
    if (input.answer === "separate" && resolved.length > 0) {
      try {
        for (const plaidItemId of new Set(resolved.map((hold) => hold.plaidItemId))) await estimateOpeningBalances(uid, plaidItemId);
        await rebuildServerAggregates(uid, new Set(resolved.map((hold) => Number(transactionLedgerDate(hold.transaction).slice(0, 4)))));
      } catch (error) {
        console.error("Balances were not refreshed after adding bank entries:", error);
      }
    }
    return NextResponse.json({ resolved: resolved.length });
  } catch (error) {
    if (error instanceof AuthenticationError) return NextResponse.json({ error: error.message }, { status: 401 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Choose up to 100 entries." }, { status: 400 });
    console.error("Bank duplicate route failed:", error);
    return NextResponse.json({ error: "Your answer was not saved." }, { status: 500 });
  }
}
