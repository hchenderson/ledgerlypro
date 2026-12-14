import { Timestamp } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { z } from "zod";

import { adminDb } from "@/lib/firebaseAdmin";
import { AuthenticationError, requireRecentUid, requireUid } from "@/lib/requireUid";
import { chunkBudgetIds, deletionConfirmationPhrase, deletionTargetBudgets, sameBudgetIdSet, type BudgetDeletionScope } from "@/lib/budget-deletion";
import type { Budget } from "@/types";

const scopeSchema = z.enum(["selected", "year", "all"]);
const requestSchema = z.object({
  scope: scopeSchema,
  selectedIds: z.array(z.string().min(1).max(200)).max(5000).default([]),
  year: z.number().int().min(1900).max(2200).optional(),
  expectedIds: z.array(z.string().min(1).max(200)).max(5000),
  confirmation: z.string().max(64),
});

function budgetDocuments(uid: string) {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  return adminDb.collection("users").doc(uid).collection("budgets");
}

async function snapshotForOwner(uid: string) {
  const snapshot = await budgetDocuments(uid).get();
  return snapshot.docs.map((document) => ({ ...document.data(), id: document.id }) as Budget);
}

async function portalAssignments(uid: string, deletedIds: Set<string>) {
  if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
  const snapshot = await adminDb.collection("budgetPortalGrants").where("ownerUid", "==", uid).get();
  return snapshot.docs.filter((document) => Array.isArray(document.data().budgetIds)
    && document.data().budgetIds.some((id: unknown) => typeof id === "string" && deletedIds.has(id)));
}

function summary(budgets: Budget[]) {
  return {
    ids: budgets.map((budget) => budget.id),
    count: budgets.length,
    years: [...new Set(budgets.map((budget) => budget.year))].sort(),
    allocationMinor: budgets.reduce((sum, budget) => sum + (budget.amountMinor ?? Math.round(budget.amount * 100)), 0),
  };
}

export async function GET(request: Request) {
  try {
    const uid = await requireUid(request);
    const url = new URL(request.url);
    const scope = scopeSchema.parse(url.searchParams.get("scope") ?? "selected") as BudgetDeletionScope;
    const selectedIds = (url.searchParams.get("selectedIds") ?? "").split(",").filter(Boolean);
    const yearValue = url.searchParams.get("year");
    const year = yearValue ? Number(yearValue) : undefined;
    const budgets = await snapshotForOwner(uid);
    const targets = deletionTargetBudgets(budgets, scope, selectedIds, year);
    const assignments = await portalAssignments(uid, new Set(targets.map((budget) => budget.id)));
    return NextResponse.json({ ...summary(targets), portalAssignmentCount: assignments.length });
  } catch (error) {
    const status = error instanceof AuthenticationError ? 401 : 400;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Budget deletion preview failed." }, { status });
  }
}

export async function POST(request: Request) {
  try {
    const uid = await requireRecentUid(request);
    if (!adminDb) throw new Error("Firebase Admin SDK is not initialized.");
    const input = requestSchema.parse(await request.json());
    if (input.confirmation !== deletionConfirmationPhrase(input.scope, input.year)) {
      return NextResponse.json({ error: "The deletion confirmation phrase did not match." }, { status: 400 });
    }

    const currentBudgets = await snapshotForOwner(uid);
    const targets = deletionTargetBudgets(currentBudgets, input.scope, input.selectedIds, input.year);
    if (!sameBudgetIdSet(targets.map((budget) => budget.id), input.expectedIds)) {
      return NextResponse.json({ error: "The budget list changed. Review the deletion scope again before confirming." }, { status: 409 });
    }

    const targetIds = targets.map((budget) => budget.id);
    const deletedIdSet = new Set(targetIds);
    const grants = await portalAssignments(uid, deletedIdSet);
    const now = Timestamp.now();
    let deletedCount = 0;
    let updatedGrantCount = 0;

    // Keep each commit below Firestore's 500-operation limit. Grant cleanup is
    // included in the same commit as the budget deletes whenever possible.
    const grantOperations = grants.map((grant) => ({
      ref: grant.ref,
      budgetIds: (grant.data().budgetIds as string[]).filter((id) => !deletedIdSet.has(id)),
    }));
    const budgetChunks = chunkBudgetIds(targetIds, grantOperations.length > 0 ? Math.max(1, 400 - grantOperations.length) : 400);
    if (budgetChunks.length === 0 && grantOperations.length > 0) budgetChunks.push([]);
    let grantsUpdated = false;
    for (const [index, ids] of budgetChunks.entries()) {
      const batch = adminDb.batch();
      ids.forEach((id) => batch.delete(budgetDocuments(uid).doc(id)));
      if (index === 0 && grantOperations.length <= 400 && ids.length + grantOperations.length <= 500) {
        grantOperations.forEach(({ ref, budgetIds }) => {
          batch.update(ref, {
            budgetIds,
            ...(budgetIds.length === 0 ? { status: "revoked", revokedAt: now } : {}),
            updatedAt: now,
          });
        });
        grantsUpdated = true;
      }
      await batch.commit();
      deletedCount += ids.length;
    }

    if (!grantsUpdated && grantOperations.length > 0) {
      for (let index = 0; index < grantOperations.length; index += 400) {
        const batch = adminDb.batch();
        grantOperations.slice(index, index + 400).forEach(({ ref, budgetIds }) => {
          batch.update(ref, {
            budgetIds,
            ...(budgetIds.length === 0 ? { status: "revoked", revokedAt: now } : {}),
            updatedAt: now,
          });
        });
        await batch.commit();
      }
    }
    if (grantOperations.length > 0) {
      updatedGrantCount = grantOperations.length;
      const audit = adminDb.collection("budgetPortalAuditEvents").doc();
      await audit.set({
        ownerUid: uid,
        actorType: "owner",
        actorUid: uid,
        action: "budgets-deleted",
        budgetIds: targetIds,
        grantIds: grants.map((grant) => grant.id),
        createdAt: now,
      });
    }

    return NextResponse.json({
      ok: true,
      deletedCount,
      updatedGrantCount,
      failedBudgetIds: [],
      operation: "budgets.bulk-delete",
    });
  } catch (error) {
    const status = error instanceof AuthenticationError ? 401 : error instanceof z.ZodError ? 400 : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Budget deletion failed." }, { status });
  }
}
