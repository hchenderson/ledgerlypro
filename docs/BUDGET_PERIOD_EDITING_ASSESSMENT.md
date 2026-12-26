# Budgets changed by the monthly/yearly editing defect

## What happened

From commit `db3434d` (2026-12-13) the Budgets page passed the edit form a table
row whose amount had already been converted for the period on screen. Saving
stored that converted amount and period on the budget. `updateBudget` could also
keep the old yearly figure beside a new amount. Editing a budget for a single
month stored twelve times its amount as the yearly figure.

Only budgets saved through the edit form while that version was live can be
affected. New budgets, CSV imports, favorites and deletions do not use that path.

## What the check can and cannot show

`npm run assess:budget-allocations -- <export.json> [--detail]` reads a file on
disk. It opens no network connection and changes nothing.

| Finding | Meaning |
| --- | --- |
| `contradicts-yearly-figure` | The amount and the yearly figure disagree. Totals may be wrong. |
| `month-with-yearly-figure` | One month's budget also stores a different yearly figure. The app now ignores it. |
| `saved-as-monthly-share` | A yearly budget was rewritten as monthly. The year is right; months differ by cents. |
| `possible-cent-drift` | Twelve times the amount misses a whole-dollar year by cents. Often intended. |

It cannot find a parent budget that was saved with its lines' total included,
because the result looks like any other budget. The check for that is a parent
whose budget is larger than you remember setting. It also cannot tell which
amount was intended, so any correction is a decision for the owner, budget by
budget, in the edit form.

On 2026-12-26, with the owner's permission, the owner's live budgets were read
once and assessed. Nothing was written and the copy was deleted. No budget was
flagged. Firestore's own timestamps agree: no budget had been changed since the
defect was introduced on 2026-12-13, so none needs correcting.
