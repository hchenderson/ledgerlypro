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

## Open before release

- **Possible transfers and the stricter rules.** Those rules stop the app from clearing
  the bank's "possible transfer" flag. Choosing a category for a flagged entry will fail
  once they are published, and needs a small server route first.
- Publishing the Firestore rules is a separate step from releasing the app.
- Not tested: a real iPhone, a screen reader, printing on paper, a live bank
  connection, and real answers from Ask Ledgerly.
- A printed report lists the first 100 transactions and says so.
