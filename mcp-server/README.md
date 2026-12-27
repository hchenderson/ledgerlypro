# Ledgerly MCP server

Lets an AI app such as Claude answer questions about Ledgerly's books. The AI app does the thinking with its own plan; this server only looks up and adds up records. It calls no AI service.

- **Read-only.** 14 tools, none of which can change a record.
- **Local.** Runs on this Mac and listens only on 127.0.0.1.
- **Made-up data by default.** Production data is off and needs the owner's approval.

## Quick start

Needs Node 22 or later. From this folder:

```bash
npm ci
npm run build
npm run token -- create
npm run demo
```

`npm run demo` asks nine sample questions over a real connection.

| Command | What it does |
|---|---|
| `npm run dev` | Build, then run the HTTP server in this window |
| `npm start` | Run the built HTTP server in this window (production style) |
| `npm run server -- start` | Run it in the background. Also `stop`, `restart`, `status`, `health`, `logs`, `audit` |
| `npm run stdio` | Run over standard input and output, as Claude does |
| `npm test` | Accuracy, security and connection tests |
| `npm run test:emulator` | The same tools against a private Firestore and sign-in emulator (needs Java and the Firebase CLI) |
| `npm run typecheck`, `npm run measure` | Check types; measure CPU and memory |

## Documents

[ARCHITECTURE](ARCHITECTURE.md) · [MCP_TOOLS](MCP_TOOLS.md) · [SECURITY](SECURITY.md) · [LOCAL_SETUP](LOCAL_SETUP.md) · [CLAUDE_INTEGRATION](CLAUDE_INTEGRATION.md) · [CHATGPT_INTEGRATION](CHATGPT_INTEGRATION.md) · [TEST_REPORT](TEST_REPORT.md) · [CLOUD_MIGRATION](CLOUD_MIGRATION.md) · [HANDOFF](HANDOFF.md)
