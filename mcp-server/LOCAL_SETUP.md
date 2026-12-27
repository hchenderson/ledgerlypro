# Running it on the Mac mini

## Set up

```bash
npm ci
npm run build
npm run token -- create --label "Claude on this Mac"
```

Settings are optional. To change one, copy `.env.example` to `.env.local`. Neither tokens nor `.env.local` are tracked by Git.

## Everyday commands

| Task | Command |
|---|---|
| Start in the background | `npm run server -- start` |
| Stop | `npm run server -- stop` |
| Restart | `npm run server -- restart` |
| Is it answering? | `npm run server -- health` |
| CPU, memory, uptime | `npm run server -- status` |
| Last 50 log lines | `npm run server -- logs` |
| Last 50 audit lines | `npm run server -- audit` |
| List or revoke tokens | `npm run token -- list`, `npm run token -- revoke TOKEN_ID` |

The address is `http://127.0.0.1:8790/mcp`. Claude's local connection does not need the background server: Claude starts its own copy and stops it when it closes.

`stop` lets requests finish for up to 5 seconds. It only ever stops a process that is this server.

## If something is wrong

| Message or symptom | Fix |
|---|---|
| `Port 8790 is already in use` | Another program has the port. Set `LEDGERLY_MCP_PORT` in `.env.local`. |
| `token is missing, expired or revoked` | Delete `.local/client-token` and create a new token. |
| `Build it first` | `npm run build` |
| `Invalid setting: NAME` | Fix that line in `.env.local`. |
| `Live data is off` | Expected. See SECURITY.md. |
| Tool error with a reference number | Search for it: `npm run server -- logs 500` |
| Claude does not show the tools | Run `claude mcp get ledgerly`, then start a new Claude session. |

## Starting at login (off)

`ops/business.ledgerly.mcp.plist.example` is ready but not installed. It needs approval, and is only useful for the HTTP server. To turn it on: replace `/PATH/TO`, save it as `~/Library/LaunchAgents/business.ledgerly.mcp.plist`, then:

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/business.ledgerly.mcp.plist
```

To turn it off:

```bash
launchctl bootout gui/$(id -u)/business.ledgerly.mcp
```

Do not mix it with `npm run server -- start`; both use the same port. It does not read a shell profile, but it does read `.env.local`.
