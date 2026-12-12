# Transaction date integrity investigation

## Finding

The production CSV import defect was caused by treating a date-only CSV value as
an instant. The import workflow used `new Date(dateStr)` and then read local
calendar getters. ECMAScript interprets an ISO date-only string such as
`2026-10-29` as UTC midnight. In `America/New_York` and
`America/Los_Angeles`, that instant is still October 28 locally. The importer
therefore could persist the wrong `date` and `ledgerDate`; this was not only a
display defect.

Reproduction from the affected code:

| Zone | `new Date("2026-10-29").toISOString()` | Local calendar value |
|---|---|---|
| America/New_York | `2026-10-29T00:00:00.000Z` | `2026-10-28` |
| America/Los_Angeles | `2026-10-29T00:00:00.000Z` | `2026-10-28` |
| UTC | `2026-10-29T00:00:00.000Z` | `2026-10-29` |
| Asia/Tokyo | `2026-10-29T00:00:00.000Z` | `2026-10-29` |

The previous monetary precision repair and interface preference repair were not
involved. Firestore rules accept canonical `YYYY-MM-DD` strings, and the
corrected importer now produces that shape before duplicate detection or any
write batch is created.

## Repair

- `parseCalendarDate` parses supported CSV calendar forms without creating a
  JavaScript instant: ISO, year-first slash/dash, US numeric slash/dash, and
  month-name forms.
- Invalid dates, including impossible month/day combinations, are rejected.
- `date` and `ledgerDate` are normalized once to the same canonical
  `YYYY-MM-DD` value.
- `ledgerDateToDate` creates a local-noon adapter only when a UI/date-fns
  `Date` is required; it is not used for persistence.
- Transaction filters, exports, budget/account calculations, envelope activity,
  transfer matching, and key transaction displays use canonical date comparisons
  or the shared adapter instead of parsing a date-only string as UTC.
- Existing timestamp fields such as `createdAt`, synchronization timestamps, and
  audit timestamps remain UTC instants.

## Historical records and migration status

No production financial records were modified. No indiscriminate one-day
adjustment is safe. The current client normalizes legacy transaction strings in
memory through the configured reporting time zone, but this does not prove that
stored historical values are correct.

A production migration, if later approved, must be preceded by:

1. A read-only export limited to an authorized test organization or an
   explicitly approved account set.
2. Reconciliation against each original bank/CSV source, including duplicate
   and report-period impact.
3. A per-record dry run identifying the source value, stored value, proposed
   value, and confidence/reason.
4. A verified backup, bounded batches, audit log, and rollback plan.

Records without a trustworthy source date must remain unchanged and be surfaced
for review. Production migration remains approval-gated.

## Verification

The regression suite covers date parsing across month/year boundaries, leap-year
validation, canonical display adapters, mixed legacy/canonical records, CSV
imports, duplicate fingerprints, reporting, budgets, reconciliation, and
Firestore rules. The exact `2026-10-29` regression is exercised without relying
on the host time zone. Production authenticated acceptance testing still requires
an authorized isolated synthetic account; no real financial account was used.
