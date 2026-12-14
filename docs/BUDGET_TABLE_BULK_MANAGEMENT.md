# Budget table and bulk management

The Budgets page uses the shared hierarchical budget engine for a dense table view. Rows are category nodes, not independent totals: calculated parent rows are derived from descendants and are never selectable or persisted as additional budgets. Explicit parent limits and additive allocations retain the engine’s existing semantics.

## Table behavior

The table supports hierarchy-aware search, filters, sorting, compact or comfortable density, optional columns, expand/collapse controls, and a persisted per-user view preference. Searches match category names, category paths, and identifiers while retaining ancestor context. Financial totals come from root effective allocations and root rolled-up spending, so expanding, collapsing, filtering, or sorting cannot change the organization total.

The summary freshness label is derived from the latest posted transaction in the selected reporting period. It does not use the current date or a page-refresh timestamp.

## Deletion safety

Only explicitly persisted budget records can be selected. Calculated rollups cannot be edited or deleted. Selected, year-scoped, and all-budget deletion uses `/api/budgets/bulk-delete`, which re-reads the owner’s budget collection at confirmation time and rejects a stale preview. Deletion requires a CSV backup and an exact phrase:

- selected records: `DELETE SELECTED BUDGETS`
- a year: `DELETE BUDGETS FOR YYYY`
- all records: `DELETE ALL BUDGETS`

The server processes bounded batches and reports acknowledged deletions. It updates owner-managed Budget Portal grants to remove deleted budget IDs; grants with no remaining budgets are revoked. Transactions, categories, accounts, receipts, and unrelated settings are not touched. A CSV backup restores allocation records and identifiers through the existing importer, but does not restore Budget Portal permissions.

No production budget deletion is performed by development or automated tests.
