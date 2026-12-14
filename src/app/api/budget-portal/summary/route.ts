import { Timestamp } from "firebase-admin/firestore";
import { NextResponse } from "next/server";

import { requireBudgetViewer } from "@/lib/budget-portal-auth";
import { buildBudgetPortalSummary } from "@/lib/budget-portal-summary";
import { AuthenticationError } from "@/lib/auth-token";
import { adminDb } from "@/lib/firebaseAdmin";
import type { ReportingPeriodPreset } from "@/lib/reporting-period";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const viewBasis = url.searchParams.get("basis") === "yearly" ? "yearly" : "monthly";
    const parsedMonth = Number(url.searchParams.get("month"));
    const selectedMonth = Number.isInteger(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12 ? parsedMonth : undefined;
    const requestedPreset = url.searchParams.get("preset");
    const allowedPresets: ReportingPeriodPreset[] = ["current-month", "previous-month", "current-quarter", "previous-quarter", "year-to-date", "full-year", "previous-year", "custom"];
    const preset = allowedPresets.includes(requestedPreset as ReportingPeriodPreset)
      ? requestedPreset as ReportingPeriodPreset
      : selectedMonth ? "custom" : "current-month";
    const startMonth = url.searchParams.get("startMonth") || undefined;
    const endMonth = url.searchParams.get("endMonth") || undefined;
    const viewer = await requireBudgetViewer(request);
    const results = await Promise.all(viewer.grants.map(async (grant) => ({
      grant,
      summary: await buildBudgetPortalSummary({
        ownerUid: grant.ownerUid,
        budgetIds: grant.budgetIds,
        displayName: grant.displayName,
        viewBasis,
        selectedMonth,
        periodSelection: { preset, startMonth, endMonth },
      }),
    })));
    const primary = results[0].summary;
    const combined = {
      ...primary,
      viewBasis,
      budgets: results.flatMap(({ grant, summary }) => summary.budgets.map((budget) => ({ ...budget, id: `${grant.id}:${budget.id}` }))),
      unavailableAssignments: results.reduce((total, item) => total + item.summary.unavailableAssignments, 0),
      notice: results.some((item) => item.summary.notice) ? "Some budget cards overlap by category. Each card is accurate on its own; do not add overlapping cards together." : null,
    };
    if (adminDb) {
      await adminDb.collection("budgetPortalViewerMappings").doc(viewer.uid).set({ lastPortalRefreshAt: Timestamp.now() }, { merge: true });
    }
    return NextResponse.json(combined, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    const status = error instanceof AuthenticationError ? 401 : 500;
    return NextResponse.json(
      { error: status === 401 ? "Your budget access is no longer active. Request a new code or contact the budget owner." : "Budget information could not be loaded." },
      { status, headers: { "cache-control": "private, no-store" } },
    );
  }
}
