# Claude

Uses the Claude plan you already have. No API key and no API billing.

## Claude Code (connected)

Registered on this Mac with:

```bash
claude mcp add --transport stdio --scope local ledgerly -e LEDGERLY_MCP_TOKEN_FILE=/PATH/TO/mcp-server/.local/client-token -- /usr/local/bin/node /PATH/TO/mcp-server/dist/main-stdio.js
```

For real books, sign in first (LOCAL_SETUP.md), then use `-e LEDGERLY_ENV_FILE=/PATH/TO/mcp-server/.local/live/settings.env` in place of the token setting.

`claude mcp get ledgerly` reports **Connected**. The setting is private to this Mac user and applies to new Claude Code sessions in any folder of the Ledgerly repository. Sessions that were already open do not get it.

To try it, start a new session in the Ledgerly project and ask, for example, "Using Ledgerly, which categories are over budget this month?" Claude Code may ask before it first uses each tool. To remove it: `claude mcp remove ledgerly -s local`.

## Claude Desktop chat (not changed)

The chat side of the app reads `~/Library/Application Support/Claude/claude_desktop_config.json`. That file has other settings in it, so it was left alone. To add Ledgerly, put this inside `mcpServers` and restart the app:

```json
"ledgerly": {
  "command": "/usr/local/bin/node",
  "args": ["/PATH/TO/mcp-server/dist/main-stdio.js"],
  "env": { "LEDGERLY_MCP_TOKEN_FILE": "/PATH/TO/mcp-server/.local/client-token" }
}
```

## Local HTTP

After `npm run server -- start`, a client on this Mac can use `http://127.0.0.1:8790/mcp` with the header `Authorization: Bearer TOKEN`. Prefer the first method: it keeps the token out of the client's settings.

## Limits

- Local servers work only in Claude on this Mac, not on claude.ai in a browser or on a phone.
- claude.ai connectors run from Anthropic's cloud. They need a public HTTPS address and OAuth, which is the Cloud Run plan. Free accounts can add one custom connector; paid plans can add more.
- Claude decides which tool to use. The descriptions steer it, but check important figures.

Sources, read 2026-12-26: [Claude Code MCP](https://code.claude.com/docs/en/mcp), [custom connectors](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp).
