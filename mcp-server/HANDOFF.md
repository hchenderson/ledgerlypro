# Handoff

**State:** working local proof of concept, read-only. It answers from made-up books, or from the real books of whoever signs in to Ledgerly on the Mac. Branch `claude/mcp-server`, on GitHub. Not merged. The hosted version is live with real books for the owner only, at `https://mcp.ledgerly.business/mcp` (CLOUD_MIGRATION.md).

This GitHub repository is public, and merging to `main` deploys the Ledgerly app.

## Changed outside this folder

- `tsconfig.json` and `eslint.config.mjs` skip `mcp-server`, so the app's build does not try to compile it.
- Claude Code on the Mac mini has a local connection named `ledgerly`.

## Where things are

| Path | What |
|---|---|
| `src/tools/` | The 14 tools |
| `src/finance/` | Periods, budget totals, paging, text cleaning |
| `src/data/` | Read-only access and the made-up books |
| `src/auth/` | Tokens, scopes and the Ledgerly sign-in |
| `signin-page/` | The page where a person signs in |
| `src/http/`, `src/main-*.ts` | Transports, the hosted sign-in and commands |
| `.local/` | Tokens and logs, not in Git |

To add a tool: define it with `defineTool`, give it a scope, add it to `src/tools/index.ts`, test it, then run `node scripts/tool-docs.mjs`.

If Ledgerly's calculation files in `../src/lib` change, rebuild and run `npm test`. That is the point of sharing them.

## Decisions for the owner

1. ChatGPT: check whether the account offers custom MCP servers, then decide on a tunnel or upgrade.
2. Create the WorkOS account, then approve each step in CLOUD_MIGRATION.md.
3. Start at login: on or off.
4. Whether and when to merge the branch.
