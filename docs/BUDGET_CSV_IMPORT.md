# Budget CSV import

## Scope

Budget import is available from the Budgets page for users who can already create or edit budgets. It is a review-first workflow: upload, map, match, validate, review, then explicitly confirm the writes. The importer never creates categories implicitly and never treats omitted rows as deletions.

## Supported representations

Ledgerly currently stores calendar-year allocations with `period: monthly | yearly`.

- Standard list: category/path, amount, period, and year.
- Full category hierarchy: `Category Path` values separated by `>`.
- Simple annual list: category and annual amount, with year/period selected during mapping.
- Monthly matrix: month-name columns are expanded into month-specific monthly budget documents. A blank cell is omitted; `0` is an explicit zero allocation.

Month-specific allocations use the backward-compatible optional `month` field (`1`–`12`). An omitted month means a recurring monthly allocation. This keeps a recurring `$1,000/month` budget distinct from twelve independently specified monthly allocations.

Quarterly, custom-period, and fiscal-year values are rejected with an actionable validation message. They are not silently converted to monthly or annual values because the current calculation and Budget Portal schemas do not represent those periods safely.

## Matching and conflict handling

Category matching uses an existing expense category ID, an exact full path, or a unique leaf name. Ambiguous leaf matches remain unresolved until the user selects the full hierarchy with the searchable leaf-first category selector. The identity of a budget is category ID + period + calendar year + optional month; display names are not used as identity.

The three conflict modes are:

- Create new only: existing identities are reported as conflicts.
- Update existing only: unmatched identities are reported and no new documents are created.
- Create and update: missing identities are created and reviewed differences update the existing document ID.

Parent rows that overlap child rows must explicitly declare `Allocation Type` (`independent` or `subtotal`) or be excluded during review. Ledgerly does not redistribute parent allocations or silently double-count parent and child rows.

## Money, persistence, and recovery

Amounts are parsed from the original decimal text into integer cents. Symbols and unambiguous thousands separators are accepted; fractional cents, negative allocations, non-finite values, and blank required amounts are rejected. Writes are bounded to 400 budget documents per batch, are safe to retry by identity, and report acknowledged partial completion. Primary writes are acknowledged before success is shown.

Each completed or partially attempted import records sanitized metadata in the owner's `budgetImports` collection: import ID, filename, timestamp, mode, year, counts, and status. Raw CSV content and financial values are not logged. There is no destructive replacement or automatic undo operation.

Firestore creates remain strict. Updates may preserve pre-existing unknown legacy fields, but only canonical budget fields can change and all canonical values remain validated. Budget import history is owner-only and Budget Portal permissions are not changed by import.

## Export and round trip

Budget export includes the stable budget ID, category path and ID, exact two-decimal amount, period, optional month, year, allocation type, monthly equivalent, yearly equivalent, and original allocation basis. Export cells are protected against spreadsheet formula injection. An unchanged export reimports to the same budget identities without creating duplicates.

## Unified monthly and yearly views

The stored budget document remains authoritative in its original `period` and `amountMinor`. New or edited recurring monthly and yearly records also carry an optional `annualAmountMinor` anchor. Legacy records derive the same anchor at read time, so no migration is required. Switching the view never creates another budget document or rewrites the saved allocation.

- A recurring monthly amount is multiplied by twelve for yearly views.
- A yearly amount is split into twelve integer-cent monthly allocations for monthly views.
- Remainder cents are assigned to the earliest months. For example, `$100,000.00` becomes four months of `$8,333.34` and eight months of `$8,333.33`, totaling exactly `$100,000.00`.
- Month-specific allocations are summed across their actual months for yearly views and only the selected month is shown in monthly views.
- If a category has month-specific, yearly, and recurring records together, month-specific records take precedence for that month; otherwise yearly records take precedence over recurring monthly records. The UI marks this as an overlapping-structure conflict instead of double-counting it.

The Budgets page, Dashboard cards, reports, CSV review, and Budget Portal use the shared cent-based calculation utility. Actual spending is always taken from transactions in the selected month or calendar year; it is never multiplied or divided to approximate actuals. The selected Budgets-page basis is saved in the existing user settings document as `budgetViewBasis`.

## Hierarchical rollups and consolidated totals

Ledgerly treats category budgets as a tree. A parent row with no explicit allocation is a calculated rollup of its children. An explicit parent row is a limit by default: its approved amount remains authoritative, while child allocations are shown as diagnostics beneath it. The parent is not added to its children a second time. An intentionally additive parent must opt in with `Allocation Behavior=additive` in the CSV or the manual budget editor. The older `Allocation Type` column describes the source row and does not by itself make an allocation additive.

Each hierarchy node exposes its explicit allocation, calculated child allocation, effective allocation, unallocated amount, overallocated amount, direct spending, descendant spending, total spending, remaining amount, and utilization. Over-allocation (children exceed a parent limit) is distinct from over-spending (actual expenses exceed the effective allocation). Category traversal is cycle-safe and duplicate category IDs are reported rather than counted twice.

The importer shows both the raw row sum and the consolidated top-level total. The raw sum is diagnostic and may include every parent and child row; only root effective allocations are used for organization-level totals. For the 87-row hierarchical regression fixture, the raw diagnostic total is `$749,950.00` while the consolidated top-level total is `$248,750.00`. Existing document IDs, approved amounts, category IDs, and Budget Portal assignments are preserved; this repair changes calculation semantics only and does not rewrite production budget records.

The Budgets page and Budget Portal present parent and child context with parent-limit, calculated-total, additive, unallocated, and overallocated indicators while monthly/yearly views use the same calculation engine. A transaction assigned to a leaf contributes to that leaf and each ancestor's displayed spending, but the consolidated organization spending total includes the transaction once.

## Verification

The importer has unit coverage for standard lists, alternative headers, exact monetary parsing, missing context, fractional cents, monthly matrices, duplicate identity detection, legacy month semantics, exports, and reconciliation. Firestore emulator coverage includes month bounds, import-history shape, owner isolation, and legacy-field-preserving updates.

The current repository architecture remains user-scoped rather than organization-scoped for budgets; the existing `isOwner(userId)` rule is therefore the authorization boundary. No organization or Budget Portal leader permission is expanded by this feature.
