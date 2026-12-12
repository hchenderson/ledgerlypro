# Persistence failure investigation

## Floating-point monetary validation repair — 2026-12-10

The remaining CSV import failure was reproduced independently of the reported
spreadsheet. The validator added in PR #16 canonicalized valid decimal input to
integer cents, then compared those cents with `Math.trunc(amount * 100)`. That
comparison rejects valid IEEE-754 values such as `312.28`, whose multiplied
runtime value is `31227.999999999996`. The exact examples from the incident
were reproduced in Node and are now permanent regression cases.

The Firestore rules contained the same precision-sensitive condition through
`int(data.amount * 100)`. This was the source of the original
`permission-denied` possibility for a canonical import payload: even after the
client validator was bypassed or corrected, a valid `{ amount: 312.28,
amountMinor: 31228 }` payload could be rejected by the transaction money rule.
The client now validates cents by parsing the decimal representation, and the
rules accept only a sub-micro-cent representation error around the integer
cents value. A genuine fractional-cent amount such as `1.005` remains
rejected by the client and by the rules-equivalent regression tests.

The CSV review path now carries `amountMinor` directly from the original
credit/debit string through preview, duplicate fingerprinting, validation, and
persistence. A 97-row synthetic fixture covers the incident values and
reconciles to $24,975.40 debits, $23,168.68 credits, and -$1,806.72 net
activity. The Firestore emulator verifies the complete 97-row batch and
cross-user denial under the repository rules.

The interface preference repair from PR #15/#16 remains unchanged. Production
acceptance using the reported account is still required before this incident
can be classified as fully closed; no production financial records are used by
the regression tests.

## Reopened production CSV incident — 2026-12-07

The interface preference repair remains verified and was not changed in this
follow-up. The production CSV report included a Firebase `permission-denied`
from the primary `transactions.import` persistence path with zero acknowledged
writes. The exact user account and browser session were not available for
authorized reproduction, so the historical rejected document cannot be named
as a verified fact.

### Production parity checks

- App Hosting backend: `studio`, project `ledgerly-pro`.
- Serving application commit: `4beac2c57842a774ed522d3c2376a4505557e8be`
  (the PR #15 merge), revision `studio-build-2026-12-06-002`.
- The redundant same-commit rollout completed successfully and is receiving
  100% of traffic.
- Active Firestore ruleset: `0ed0cf55-2934-4b10-822a-73098cd6bef4`, released
  2026-12-10. Its transaction and legacy-settings rules match the repository
  `firestore.rules`.
- The production custom domain and App Hosting origin returned the same
  App Hosting cache tag. The browser bundle selected the managed Firebase web
  configuration for project `ledgerly-pro` and app
  `1:518656526145:web:21f0d6737e3fe1fa5b03c0`.
- No Firestore permission-denied audit entries or current App Hosting server
  errors identified a rejected production operation. Firestore App Check
  enforcement did not reject the ordinary client smoke account.

### Targeted production-equivalent smoke test

An ephemeral synthetic Firebase user was created with client email/password
authentication. Admin SDK access was used only to seed legacy-shaped fixture
documents and clean them up; all transaction writes under test used the normal
client SDK and user authentication. Manual and CSV-shaped transaction writes
passed at 1, 2, 10, 20, 50, 100, 225, and 500 operations. A read-after-write
check passed, and the user plus all synthetic transactions were deleted.

This rules out a general production ruleset failure, the current Firestore
batch boundary, legacy account fields, and a missing parent account/category as
the cause. It does not prove that the unavailable production account has no
custom claim, stale session, or invalid row payload.

### Follow-up repair and diagnostics

The import path now validates the client-writable transaction contract before
the first write. Overlong descriptions, invalid money rollups, invalid account
or category identifiers, ledger-date mismatches, and forbidden source values
produce an actionable import error instead of allowing a batch-wide
`permission-denied` to obscure the offending row.

Batch failure logging now records only sanitized metadata: correlation ID,
stage, batch number and size, operation count, transaction/event write counts,
path patterns, attempted and acknowledged counts, error code, App Check
configuration state, and build identifier. It does not log descriptions,
amounts, raw CSV data, UIDs, tokens, or credentials.

The remaining production incident is therefore classified as **awaiting
production acceptance testing for the reported account**. A reproduction with
the new build and the reported account is required before attributing the
historical denial to a specific auth claim, browser state, or row field.

Prepared: 2026-12-06

## Historical baseline for the original PR #15 investigation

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

No production records were written, deleted, or migrated during the original
investigation. At that time, production smoke testing and rollout remained
pending repository authentication, CI/PR approval, and an authorized test
account. The reopened follow-up's synthetic production smoke results are
recorded above.
