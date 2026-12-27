# Architecture

Status: local proof of concept. Read-only. Synthetic data by default.

## Where it lives

`mcp-server/` is an independent TypeScript package with its own `package.json`, lockfile and
build. It sits inside a dedicated worktree (`ledgerly-mcp`, branch `claude/mcp-server`, cut from
the released `main` at 53c1eec) so it can compile Ledgerly's own calculation files from `../src/lib`
without copying them. The Ledgerly web app does not import anything from it.

## Audit summary

| Area | Finding |
|---|---|
| Mac mini | Apple M4, 16 GB, macOS 26.6.1. Node 24.18.0, npm 11.16.0, Java 26, Firebase CLI, gcloud, gh. No Docker. Tailscale app installed. |
| App | Next.js 15.5, TypeScript 5, React 18, zod 3, firebase-admin 13, npm. |
| Sign-in | Firebase Authentication. Server routes verify an ID token (`src/lib/requireUid.ts`) and take the user ID only from it. A `ledgerlyRole: budget_viewer` claim marks Budget Portal viewers, who are refused by owner routes. |
| Permission model | Single owner. Everything a person owns is under `users/{uid}/…`, and Firestore rules allow only that uid. There are no shared ledgers. |
| Data | `accounts`, `transactions`, `categories` (nested `subCategories` inside each document), `budgets`, `recurringTransactions`, `recurringOccurrences`, `plaidItems`, `settings/main`, plus goals, envelopes, reports and server-only top-level collections such as `plaidSecrets`. |
| Money | Integer cents in `amountMinor`; `amount` is a legacy decimal copy. USD only. |
| Dates | `ledgerDate` is `YYYY-MM-DD`. Older records may hold a timestamp in `date`, read in the owner's `reportingTimeZone`. |
| Existing MCP | Only `.idx/mcp.json`, an editor setting for Firebase's own tool. No Ledgerly MCP server existed. |

## Shape

```
client ──stdio──▶ main-stdio ─┐
client ──HTTP───▶ main-http ──┤ Host/Origin check, sign-in, rate limit
                              ▼
                        tool registry: scope check, rate limit, audit, error mapping
                              ▼
                        finance layer: adapts Ledgerly's calculation code
                              ▼
                        LedgerReader: read-only, bound to one uid
                         ├─ synthetic (in memory)
                         └─ Firestore (emulator, or live after approval)
```

- **One server factory, two transports.** Uses the official SDK v2 (`@modelcontextprotocol/server`
  2.6.0), which implements the current 2026-07-28 specification and still serves 2025-era clients.
  HTTP is stateless, so it can run on Cloud Run unchanged.
- **Reused Ledgerly code.** Money, ledger dates, reporting periods, split and refund handling,
  account balances, cash position, category resolution, budget rollups, quarterly report, report
  analytics, recurring schedules, freshness and review status are imported, not rewritten. The
  bundler resolves `@/…` to `../src/…`. Files marked `server-only`, which open Firebase Admin with
  write access, are never imported.
- **New arithmetic is limited to** adding up Ledgerly results across months, converting its decimal
  outputs back to cents, filtering, sorting and paging.
- **Reader bound to one person.** Code that handles a tool call receives a reader already tied to the
  verified uid. No tool accepts a user ID, and unknown arguments are rejected.
- **Whole-ledger reads.** An account balance is the opening balance plus every posted entry, and
  older records have mixed date formats, so a date-limited query could be wrong. The reader loads the
  person's ledger, with a field allowlist, keeps it for a short time in memory and refuses ledgers
  over a set size rather than answer from part of one. Clients only ever get filtered, paged or
  aggregated results.

## Decisions

| Decision | Why |
|---|---|
| No Docker | Nothing here needs it locally. A Dockerfile is only for Cloud Run. |
| Node's own HTTP server, no Express | The SDK provides the adapter and Host/Origin guards. Fewer dependencies. |
| esbuild bundle | One step resolves the shared Ledgerly files and gives a deployable `dist/`. |
| Opaque local tokens, stored as hashes | Gives local clients an identity, scopes, expiry and revocation without a public sign-in server. |
| OAuth resource server only | The SDK and specification advise a dedicated identity provider to issue tokens. This service checks them. |
| Money as cents plus text | Cents are exact; the text stops an AI client from misplacing the decimal point. |

See SECURITY.md for identity and isolation, and CLOUD_MIGRATION.md for Cloud Run.
