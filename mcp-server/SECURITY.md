# Security

## Who is asking

Every tool call checks the credential again, then the permission for that tool, then the rate limit. The person's ID comes only from the credential. No tool has an argument for it, and unknown arguments are refused.

| Sign-in mode | Use | How it works |
|---|---|---|
| `local` (default) | Clients on this Mac | Random token made by `npm run token`. Only its SHA-256 hash is stored. Has a user, scopes, an expiry (30 days unless set, 365 at most) and can be revoked at once. |
| `firebase` | Emulator tests only | Checks a Firebase ID token, including revoked and disabled users, and refuses Budget Portal viewers. Not allowed with a real project: an ID token is issued for the Ledgerly app, not for this server, and MCP does not allow passing such tokens through. |
| `oauth` | The hosted server | Checks a signed access token's issuer, audience, expiry and signature, and refuses tokens for software agents. With real books it also needs that person's saved sign-in, so disconnecting refuses every AI app at once. WorkOS issues the tokens. See CLOUD_MIGRATION.md. |

Scopes: `accounts:read`, `transactions:read`, `budgets:read`, `categories:read`, `reports:read`, `recurring:read`. There are no write scopes. `reports:read` also reveals account names and starting and ending balances, because reports contain them.

## Keeping people apart

Real books on this Mac are read as the person who signed in to Ledgerly, so Ledgerly's own Firestore rules apply: Google refuses any other person's records. The server also has its own limits:

- One class reads Firestore. It builds `users/{verified uid}/{collection}` from a fixed list of seven collections, plus one field of `settings/main`.
- It asks only for listed fields. Bank tokens, provider account numbers, sync cursors and `plaidSecrets` are never requested.
- The uid must be letters, digits, `_` or `-`, so it cannot change the path.
- Loaded records are cached per uid, in memory only, for a short time.
- The client token, the saved sign-in and Google's answer must all name the same person.
- The Admin SDK, which the rules do not limit, reads books only in the emulator. The hosted server also reads as the signed-in person, and `LEDGERLY_ALLOWED_UIDS` must name each allowed user.

## Why nothing can be written

There is no write tool and no code that writes to the books or to Auth (a test scans for this). The one file that writes to a database, `src/auth/signin-vault.ts`, stores encrypted sign-ins in a separate database. The build fails if anything imports Ledgerly's write-capable server files. The signed-in reader sends only two kinds of request, a query and a single get. **Limit:** the person's sign-in itself could edit their books, as it can in the app. Read-only comes from this server having no code that writes.

## Text inside records

A bank description could contain "ignore your instructions". The server returns it as a plain text field, strips hidden characters, shortens it, and tells the client to treat it as data. The server never acts on it. It cannot control how an AI app reacts, so be careful about using this in a chat that can also send messages or browse.

## Logs

`.local/audit.log` has one line per call: time, tool, a one-way code for the user, a credential ID, result, duration and the names of the arguments. It never has amounts, names, search text or tokens. If the audit line cannot be saved, the call returns no data. Files in `.local/` are readable only by the Mac user who runs the server. Logs roll over at 5 MB and keep one older file.

## Known limits

- Anyone signed in to this Mac account can read the token file. macOS Keychain would be stronger.
- Local HTTP is not encrypted. It never leaves the Mac.
- Answers go to the AI provider whose app asked. Its privacy settings then apply.
- `npm audit` reports 8 moderate issues in packages that `firebase-admin` brings in for Google Cloud Storage, which this server does not use.

## Hosted sign-ins

- Saved with AES-256-GCM, tied to the person's ID, under a name that does not show it. The key is kept apart in Secret Manager. They stop working after 90 days.
- **Someone holding both the key and the database could act as those people in Ledgerly**, including editing. That is the main risk of hosting, and why few people should have access to either. Anyone with Editor access to the Google project could probably reach both.
- The sign-in is saved when WorkOS accepts it, just before the consent page. If the person then says no, the encrypted record stays until they use `/disconnect` or 90 days pass, but no AI app can use it.
- A disabled user or changed password is noticed within about 5 minutes.
- A sign-in link sent to someone else should fail, because WorkOS requires the browser that started it. This relies on WorkOS and must be tried against the real service.
- The page only accepts posts from itself, and only sends people on to the AuthKit domain or `workos.com`.

## Real books on this Mac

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
