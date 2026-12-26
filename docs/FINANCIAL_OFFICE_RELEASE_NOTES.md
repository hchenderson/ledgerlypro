# Financial Office: notes for release review

Status: on the local branch `claude/redesign-exploration`. Not pushed, merged or deployed.

## Money validation

- Opening balances such as $19.99 are accepted. $19.999 is still refused.
- One rule helper now checks cents for transactions, transfers, budgets, recurring
  items, envelope adjustments and opening balances. It keeps the PR 17 tolerance and
  also accepts the exact stored value, because the tolerance alone refuses some valid
  amounts above about $268 million.
- Who may read or write each record has not changed.
- Goals, designated funds, statement checks and envelope targets have no cent check in
  the rules. Their forms now refuse fractional cents instead of rounding them.

## Budget editing

- Switching between monthly and yearly never changes the saved allocation.
- Changing the amount and the period together keeps the new amount.
- A budget for one month no longer stores twelve times its amount as the year.
- A yearly budget kept as monthly adds up to the exact year.
- Past budgets: see `BUDGET_PERIOD_EDITING_ASSESSMENT.md`.

## Changes people will notice

- The Receipts page and its scanner are gone. Stored records were not touched.
- The three views are now one design with Standard, Compact and Roomy spacing. Saved
  choices carry over.
- Imports show every skipped row and the reason.
- Clearing data asks for a typed phrase. Deleting a schedule asks first.
- Reconciling starts with an empty statement balance.

## Possible transfers

- Choosing a category in the review list for an entry the bank flagged now goes through a
  small server route, `/api/categorization/possible-transfer`. It clears the flag and saves
  the category together, for the signed-in owner's own entries only. It works under the
  stricter rules.

## Open before release

- **Editing or splitting a bank entry under the stricter rules.** The Edit window rewrites
  the entry's stored date in a shorter form. The stricter rules treat that as changing the
  bank's date and refuse the save, for every bank entry whose stored date includes a time.
  The Edit window also leaves the "possible transfer" flag on. Fix before publishing them.
- **Bank updates bring the flag back.** When the bank resends an entry, or a pending entry
  posts, the sync keeps the chosen category but sets "possible transfer" again, so the
  entry drops out of totals. Found by reading the sync code, which this branch has not changed.
- Publishing the Firestore rules is a separate step from releasing the app.
- Not tested: a real iPhone, a screen reader, printing on paper, a live bank
  connection, and real answers from Ask Ledgerly.
- A printed report lists the first 100 transactions and says so.
