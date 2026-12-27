# Handoff

**State:** working local proof of concept, read-only, made-up data. Branch `claude/mcp-server`, local only. Not pushed, merged or deployed.

This GitHub repository is public, and merging to `main` deploys the Ledgerly app. Pushing the branch would publish this code, including the notes on possible defects in TEST_REPORT.md.

## Changed outside this folder

- `tsconfig.json` and `eslint.config.mjs` skip `mcp-server`, so the app's build does not try to compile it.
- Claude Code on the Mac mini has a local connection named `ledgerly`.

## Where things are

| Path | What |
|---|---|
| `src/tools/` | The 14 tools |
| `src/finance/` | Periods, budget totals, paging, text cleaning |
| `src/data/` | Read-only access and the made-up books |
| `src/auth/` | Tokens and scopes |
| `src/http/server.ts`, `src/main-*.ts` | Transports and commands |
| `.local/` | Tokens and logs, not in Git |

To add a tool: define it with `defineTool`, give it a scope, add it to `src/tools/index.ts`, test it, then run `node scripts/tool-docs.mjs`.

If Ledgerly's calculation files in `../src/lib` change, rebuild and run `npm test`. That is the point of sharing them.

## Decisions for the owner

1. Try it in a new Claude Code session with the made-up data.
2. Live read-only data: approve the setup in SECURITY.md, or not.
3. ChatGPT: check whether the account offers custom MCP servers, then decide on a tunnel or upgrade.
4. Sign-in service for remote use (CLOUD_MIGRATION.md).
5. Start at login: on or off.
6. Whether to push the branch.
7. Whether to fix the refund balance in Reports, as separate work.
