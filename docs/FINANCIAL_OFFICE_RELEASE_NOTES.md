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
- Editing or splitting a bank entry now works under the stricter rules. The bank's date and
  amount are left as stored unless someone changes them, and then the window explains why
  that is refused.
- When the bank resends an entry, or a pending one posts, a category chosen by hand now
  keeps the entry in the totals. Entries flagged again before this fix are not repaired;
  choosing the category again in the Edit window clears the flag.

## Open before release

- **A leftover blank record.** When a pending bank entry that already had a category posts,
  the sync deletes the pending copy and then writes a "removed" note for it, which leaves a
  record with no date or amount. Reproduced with made-up data. Not fixed.
- Publishing the Firestore rules is a separate step from releasing the app.
- Not tested: a real iPhone, a screen reader, printing on paper, a live bank
  connection, and real answers from Ask Ledgerly.
- A printed report lists the first 100 transactions and says so.
