# Financial freshness, Budget Portal periods, and report customization

## Financial freshness

`src/lib/financial-freshness.ts` derives the newest canonical `ledgerDate` from finalized financial reporting lines. It accepts account, category, and calendar-date scopes, so a dashboard, report, account, or Budget Portal grant cannot advertise activity outside the data it is allowed to display. Refresh time, report generation time, bank synchronization time, and owner review time remain separate metadata.

The dashboard and report workspace now use “Transactions through …”. The Budget Portal retains its calculation and bank-sync timestamps and adds the newest transaction date visible to the assigned category subtrees and selected reporting period.

## Budget Portal reporting periods

`src/lib/reporting-period.ts` is the canonical month-range model. The portal supports current/previous month, current/previous quarter, year to date, full year, previous year, and custom month ranges. A partial range sums monthly allocations and actual transactions within the range; a full-year yearly view uses the authoritative annual allocation. Month-specific allocations are evaluated month by month. The server computes the range after resolving the owner’s reporting time zone and continues to filter budgets by the access-code grant before calculating results.

## Report customization and hierarchy

Saved report views can include independent visualization settings for cash flow, income breakdown, and expense breakdown. Supported presentation types are columns, line, area, donut (category breakdowns), and table. These settings affect rendering only.

Budget vs. Actual display rows are built by `buildHierarchicalReportBudgetRows`. Missing ancestors are calculated display rows; explicit parent rows retain their approved allocation and use subtree actuals for context. The report total remains the shared hierarchical-engine total and is never computed by adding all visible parent and child rows. Expand All/Collapse All and per-row disclosure controls are presentation state only.

## Compatibility and verification

No Firestore rules or financial-record schema changes are required. Existing report-view documents remain valid because visualization settings are optional. Legacy portal callers without a period continue to receive the existing single-period semantics.

The implementation is covered by reporting-period, freshness, portal range, and hierarchical report-row regression tests. Authenticated production acceptance still requires an authorized isolated Budget Portal test account; no real financial records are used by the test fixtures.
