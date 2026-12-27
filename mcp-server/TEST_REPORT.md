# Test report

Run on 2026-12-26 on the Mac mini (M4, 16 GB, Node 24.18.0) with made-up data.

| Check | Result |
|---|---|
| `npm test` | 145 passed |
| `npm run test:emulator` (Firestore and sign-in emulators, project `demo-ledgerly-mcp`) | 15 passed |
| MCP Inspector 2.13.0 (newer versions need a newer Node) | All 14 tools answered over stdio; tool list over HTTP |
| `claude mcp get ledgerly` | Connected |
| Ledgerly app at this branch: tests, types, lint | 344 passed; no errors |

## Accuracy

Three independent comparisons, all to the cent:

1. **By hand.** A small ledger with typed-in answers: opening balances, transfers, a refund, a split, a pending entry, month ends, a time-zone edge, and a yearly budget that does not divide by 12.
2. **Separate calculation.** Seven periods recalculated from raw records without Ledgerly's code.
3. **Ledgerly's own screens.** Cash matches the Home page calculation, every row matches the Budgets page (monthly and yearly), and a quarter matches the quarterly report. This compares the same calculation code the app uses, not pictures of the live site.

A full run of the accuracy and security tests also passed with the computer set to four other time zones. Deliberately breaking the budget total, the permission check and the user lookup made 8, 14 and 24 tests fail, so the tests do notice.

## Security

Passed: each tool refused without its permission; access ending in the middle of a connection; expired, revoked, forged and wrong-audience tokens; disabled users and Budget Portal viewers; another person's IDs treated as nonexistent; 40 mixed calls from two people at once; extra user ID arguments refused; 22 kinds of bad input; foreign Host and Origin; oversized requests; rate limits; no secrets, names or amounts in logs; records identical before and after every tool; tokens still valid after a restart; no answer on the Mac's network address.

Hosted version, with a real MCP client, a stand-in for WorkOS, the Firebase emulators and Ledgerly's real rules: two people connect and each reads only their own books; uninvited accounts, unverified emails, agent tokens, other sites, made-up requests and redirects elsewhere are refused; saved sign-ins are unreadable and stay out of the books' database; disconnecting stops access at once. The built server's page was also used in a browser with a made-up account. Not tested: the real WorkOS, the Google window on the hosted page, the container, and Google Cloud permissions.

These tests cover the cases tried. They are not an outside security review.

## Sample questions

`npm run demo`, today being 2026-12-26 in the made-up books:

| Question | Answer |
|---|---|
| Total available cash | $181,360.32 ($180,494.97 after the card) |
| Spent this month | $15,286.03 |
| Over budget this month | Youth 134.5%, Utilities 130.9%, Programs 126.8% |
| Income and expenses this year | $280,608.16 and $188,257.81, net $92,350.35 |
| Uncategorized | 5 transactions, $634.68 |
| Recurring expenses, next 30 days | $13,425.00 |
| Quarter to date | Income $70,387.52, expenses $46,474.54, net $23,912.98 |
| November against October | $15,901.86 against $15,286.65, up $615.21 |
| Close to a yearly limit | Rent, Insurance, Payroll, Food, Office Supplies (and Staff, which contains Payroll) |

**Not yet done:** a Claude chat asking these in plain language. The app would not let this work start a separate Claude session, so the questions were asked by a program over the same connection Claude uses.

## Resources

| Measure | Result |
|---|---|
| Start to first answer | 0.13 s |
| Idle | 108 MB, 0.0% CPU |
| 2,000 calls, 4 at a time | 861 a second; typical 4.7 ms, 95% under 7.0 ms; 1.3 cores; 409 MB at the end |
| Ledger of 50,000 transactions | Six tools in about a second in total |

## Things found in Ledgerly

This work did not change the app.

1. **Fixed: refunds in Reports account balances.** A confirmed refund was subtracted from the ending balance instead of added. This is corrected in the live app since PR 28, and this branch includes the fix.
2. **Reports balances skip possible transfers.** Money held for transfer review is left out of that same ending balance until it is settled.
3. **Reports starting balance outside the Americas.** With the browser set to Tokyo, entries on the day before the period are left out of the starting balance. US time zones are fine.
4. **"Year to date" has two meanings.** The Reports page ends it today; the shared period function ends it at the end of the month. This server ends it today, except for budgets, which are kept by month.
5. **Average monthly net counts future months.** Partway through a quarter it still divides by three.
6. **Budget totals leave out uncategorized spending; report totals include it.** Both are reasonable. The budget tool reports the difference.
