# Category selector

Ledgerly uses `CategorySelector` and `CategoryMultiSelect` for category
selection across transaction, import, budgeting, recurring, reporting,
envelope, goal, dashboard, and categorization-rule workflows.

The components are presentation-only. They flatten the existing nested
category tree into ID-backed options without changing category IDs, hierarchy,
stored transaction values, or financial calculations. Options retain traversal
order when the search field is empty and render the selected leaf first, with
reversed ancestor context and transaction type below it.

Search is case-insensitive, accepts multiple terms, and searches the leaf name,
every ancestor, transaction type, and any category numbers included in names.
Direct leaf-name matches are ranked ahead of ancestor-only matches. Callers can
restrict the transaction type, selectable IDs, or value format to preserve
existing workflow permissions and report preference keys.

The selector uses the existing Radix popover and command primitives, focuses
the search field when opened, supports keyboard navigation, and constrains
labels to avoid horizontal overflow on small or dark-mode layouts.

Regression coverage lives in `src/lib/category-selector.test.ts` and verifies
hierarchical order, leaf-first context, multi-term searching, category-number
matching, and direct-match ranking. The existing import, interface preference,
rules, and financial reconciliation suites remain unchanged and are run as
part of release verification.
