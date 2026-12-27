# Security

## Who is asking

Every tool call checks the credential again, then the permission for that tool, then the rate limit. The person's ID comes only from the credential. No tool has an argument for it, and unknown arguments are refused.

| Sign-in mode | Use | How it works |
|---|---|---|
| `local` (default) | Clients on this Mac | Random token made by `npm run token`. Only its SHA-256 hash is stored. Has a user, scopes, an expiry (30 days unless set, 365 at most) and can be revoked at once. |
| `firebase` | Emulator tests only | Checks a Firebase ID token, including revoked and disabled users, and refuses Budget Portal viewers. Not allowed with a real project: an ID token is issued for the Ledgerly app, not for this server, and MCP does not allow passing such tokens through. |
| `oauth` | A future hosted server | Checks a signed access token's issuer, audience, expiry and signature, then asks Firebase whether the user is disabled or signed out everywhere. Publishes the metadata clients need to find the sign-in service. That sign-in service does not exist yet. See CLOUD_MIGRATION.md. |

Scopes: `accounts:read`, `transactions:read`, `budgets:read`, `categories:read`, `reports:read`, `recurring:read`. There are no write scopes. `reports:read` also reveals account names and starting and ending balances, because reports contain them.

## Keeping people apart

Real books on this Mac are read as the person who signed in to Ledgerly, so Ledgerly's own Firestore rules apply: Google refuses any other person's records. The server also has its own limits:

- One class reads Firestore. It builds `users/{verified uid}/{collection}` from a fixed list of seven collections, plus one field of `settings/main`.
- It asks only for listed fields. Bank tokens, provider account numbers, sync cursors and `plaidSecrets` are never requested.
- The uid must be letters, digits, `_` or `-`, so it cannot change the path.
- Loaded records are cached per uid, in memory only, for a short time.
- The client token, the saved sign-in and Google's answer must all name the same person.
- The Admin SDK, which the rules do not limit, is used only with the emulator and by a future hosted server. There, `LEDGERLY_ALLOWED_UIDS` must name each allowed user.

## Why nothing can be written

There is no write tool and no code that calls a Firestore or Auth write method (a test scans for this). The build fails if anything imports Ledgerly's write-capable server files. The signed-in reader sends only two kinds of request, a query and a single get. **Limit:** the person's sign-in itself could edit their books, as it can in the app. Read-only comes from this server having no code that writes.

## Text inside records

A bank description could contain "ignore your instructions". The server returns it as a plain text field, strips hidden characters, shortens it, and tells the client to treat it as data. The server never acts on it. It cannot control how an AI app reacts, so be careful about using this in a chat that can also send messages or browse.

## Logs

`.local/audit.log` has one line per call: time, tool, a one-way code for the user, a credential ID, result, duration and the names of the arguments. It never has amounts, names, search text or tokens. If the audit line cannot be saved, the call returns no data. Files in `.local/` are readable only by the Mac user who runs the server. Logs roll over at 5 MB and keep one older file.

## Known limits

- Anyone signed in to this Mac account can read the token file. macOS Keychain would be stronger.
- Local HTTP is not encrypted. It never leaves the Mac.
- Answers go to the AI provider whose app asked. Its privacy settings then apply.
- `npm audit` reports 8 moderate issues in packages that `firebase-admin` brings in for Google Cloud Storage, which this server does not use.

## Real books

**Approved by the owner on 2026-12-26.** Off until someone runs `npm run signin`.

| Question | Answer |
|---|---|
| How it signs in | The person signs in to Ledgerly on a page served by this Mac, with Google or a password. The password goes from the page to Google and never reaches this server. |
| The page | Listens on this Mac only, at an address with a random part, for up to 15 minutes. It refuses other sites, other host names and unverified emails. The browser keeps nothing. |
| What is saved | A Firebase refresh token in `.local/live/`, readable only by this Mac user. It is used to get ID tokens that last an hour, which stay in memory. |
| Permissions | What Ledgerly's rules give that person: their own records. No service account, no Google Cloud role. Budget Portal viewers are refused. |
| Collections read | `accounts`, `transactions`, `categories`, `budgets`, `recurringTransactions`, `recurringOccurrences`, `plaidItems` (status, bank name, last sync only), and the time zone from `settings/main`. |
| Audit | The local log above. |
| Cost | One read per document each time the ledger is loaded. A ledger with 5,000 documents loaded 20 times in a day is 100,000 reads. The first 50,000 a day are free and shared with the Ledgerly app; after that it is cents per 100,000. |
| Privacy | Balances, descriptions and names used in an answer are sent to the AI app's provider. |
| Evidence | Emulator tests with Ledgerly's real rules: every tool gives the right answers and changes nothing, and another person's records are refused in all seven collections even with this server's own check removed. On 2026-12-26 the live rules were identical to `firestore.rules`. |

**Turning it off at once:** `npm run signout`. It works on the next question. If the Mac is lost, change the Ledgerly password, which ends saved sign-ins. For a Google sign-in, revoke that user's sessions in Firebase.
