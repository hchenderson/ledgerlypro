# Persistence failure investigation

Prepared: 2026-12-06

## Scope and production baseline

Investigation branch: `codex/persistence-failure-fix`.

The active App Hosting rollout was read without accessing user financial data.
Production was running commit `6a0756cc9482b31858062de860865172d5115f2d`
(`build-2026-11-19-002`). The active Firestore rules release was
`fa88bc7e-923b-486d-83c9-268dc142fc07`, released on 2026-11-18. The
production application and rules therefore predated this repair.

## Findings

### Interface preference persistence — verified root cause

`users/{uid}/settings/main` was protected by a `hasOnly(...)` check against the
entire merged Firestore document. Older settings documents can contain fields
that are no longer in the current schema. Firestore evaluates an update against
the merged document, so a valid `uiLayout` update from an older account was
rejected with `permission-denied` even though the changed field was allowed.

The repair keeps strict validation for new settings documents, while updates
may change only current allow-listed fields and must preserve unknown legacy
fields. The preference writer also serializes rapid changes and prevents an
older failed request from rolling back a newer selection.

### Transaction import — verified reliability defect; production trigger not
reproduced

The import path acknowledged transaction batches and then treated the separate
financial-summary rebuild request as if it were part of the primary import.
That made a successful transaction write appear to the user as a total import
failure when the derived-summary request failed. Chunked writes could also
partially commit before a later batch failed, while the UI reported that
nothing was complete.

The repair distinguishes primary writes from derived-cache refreshes, strips
undefined Firestore values, reports acknowledged partial progress, and keeps
retry idempotence through the existing duplicate fingerprinting. Summary
rebuild failures are logged and surfaced as a refresh warning only after all
transaction writes have been acknowledged.

The clean synthetic browser flow did not reproduce a Firestore rejection for a
valid import, and production browser authentication was unavailable during
this investigation. Consequently, the exact production error code that
triggered the reported import message remains unverified; the former error
classification and partial-write behavior are verified code defects.

### Configuration drift

App Hosting metadata showed a stale `NEXT_PUBLIC_FIREBASE_APP_ID` override
that differed from the registered Ledgerly web app, while the managed
`FIREBASE_WEBAPP_CONFIG` contained the registered app ID. Client initialization
now prefers the validated managed web configuration when present and falls
back to the explicit variables for local builds. The App Hosting override
should still be cleaned up in a separately reviewed configuration change.

## Verification

- Unit suite: PASS — 41 files, 193 tests.
- Firestore emulator rules suite: PASS — 2 files, 18 tests, including a
  legacy-settings update regression and attempted legacy-field mutation denial.
- TypeScript: PASS.
- Lint: PASS with the existing `no-page-custom-font` warning only.
- Synthetic production build: PASS — Next.js 15.5.29, 54 static pages.
- Focused authenticated Chromium flow: PASS — CSV import, all three supported
  layouts, refresh/listener checks, and financial-summary refresh behavior.
- Existing full browser suite: two unrelated pre-existing failures remain in
  the budgets-month label and Budget Portal spending expectation.

No production records were written, deleted, migrated, or used as test data.
Production smoke testing and rollout remain pending repository authentication,
CI/PR approval, and an authorized test account.
