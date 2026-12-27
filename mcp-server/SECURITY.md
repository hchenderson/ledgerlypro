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

The Firebase Admin SDK is not limited by Firestore rules, so the server has its own limits:

- One class reads Firestore. It builds `users/{verified uid}/{collection}` from a fixed list of seven collections, plus one field of `settings/main`.
- It asks only for listed fields. Bank tokens, provider account numbers, sync cursors and `plaidSecrets` are never requested.
- The uid must be letters, digits, `_` or `-`, so it cannot change the path.
- Loaded records are cached per uid, in memory only, for a short time.
- For live data, `LEDGERLY_ALLOWED_UIDS` must name each allowed user.

## Why nothing can be written

There is no write tool and no code that calls a Firestore or Auth write method (a test scans for this). The build fails if anything imports Ledgerly's write-capable server files. Live access would also use a Google role that cannot write.

## Text inside records

A bank description could contain "ignore your instructions". The server returns it as a plain text field, strips hidden characters, shortens it, and tells the client to treat it as data. The server never acts on it. It cannot control how an AI app reacts, so be careful about using this in a chat that can also send messages or browse.

## Logs

`.local/audit.log` has one line per call: time, tool, a one-way code for the user, a credential ID, result, duration and the names of the arguments. It never has amounts, names, search text or tokens. If the audit line cannot be saved, the call returns no data. Files in `.local/` are readable only by the Mac user who runs the server. Logs roll over at 5 MB and keep one older file.

## Known limits

- Anyone signed in to this Mac account can read the token file. macOS Keychain would be stronger.
- Local HTTP is not encrypted. It never leaves the Mac.
- Answers go to the AI provider whose app asked. Its privacy settings then apply.
- `npm audit` reports 8 moderate issues in packages that `firebase-admin` brings in for Google Cloud Storage, which this server does not use.

## Live, read-only data: what approval would mean

**Not active.** The server refuses to start in live mode unless all of these are set: the approval phrase, a project ID and the allowed user IDs. The live path has been tested only against the emulator.

| Question | Answer |
|---|---|
| How it signs in to Google | Application Default Credentials on this Mac, impersonating a new service account made only for this server. Short-lived access; no key file. |
| Permissions | A custom role with only `datastore.entities.get` and `datastore.entities.list`, or Google's `roles/datastore.viewer`. The Mac user also needs permission to impersonate that one account. |
| Collections read | `accounts`, `transactions`, `categories`, `budgets`, `recurringTransactions`, `recurringOccurrences`, `plaidItems` (status, bank name, last sync only), and the time zone from `settings/main`. |
| Isolation | The rules above. **Limit:** Google cannot restrict a Firestore role to one user or collection, so the credential itself could read the whole database. The server's code is what narrows it. |
| Credentials | gcloud keeps a sign-in file in `~/.config/gcloud`. It belongs to the Mac user's Google account, so protect it. |
| Audit | The local log above. Google's own Data Access logs can be added; they are off by default and may cost money. |
| Cost | One read per document each time the ledger is loaded. A ledger with 5,000 documents loaded 20 times in a day is 100,000 reads. The first 50,000 a day are free and shared with the Ledgerly app; after that the US list price is about $0.03 per 100,000 (us-central1; check the database's region). Raise `LEDGERLY_CACHE_SECONDS` to 300 to load less often. |
| Privacy | Balances, descriptions and names used in an answer are sent to the AI app's provider. |
| Evidence that writes are unavailable | No write code (scanned), emulator records unchanged after every tool, and a role without write permission. After setup, confirm with a permission test on the service account before first use. |

**Turning it off at once**, fastest first:

1. `npm run token -- revoke TOKEN_ID`. Works on the next call.
2. `npm run server -- stop`, and `claude mcp remove ledgerly -s local`.
3. Remove the service account's role, or disable it, in Google Cloud IAM. Google may take a few minutes to apply it.
