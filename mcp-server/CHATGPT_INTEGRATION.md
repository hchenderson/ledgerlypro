# ChatGPT

Read from OpenAI's pages on 2026-12-26. Nothing was published, connected or bought, and no ChatGPT account was tested.

## Short answer

ChatGPT cannot use this server as it is. It cannot reach this Mac's localhost or a private Tailscale network. It needs a public HTTPS address or OpenAI's own tunnel, and an account that may add custom MCP servers.

**Do not upgrade yet.** OpenAI's pages disagree about ChatGPT Plus:

| Page | What it says |
|---|---|
| [Help Center](https://help.openai.com/en/articles/12584461) | Custom MCP servers are for Business, Enterprise and Edu, on the web |
| [Pricing](https://chatgpt.com/pricing) | "Developer mode (beta)" is marked yes for two of the four personal plans. By the order of the columns these are Plus and Pro. |

The free way to settle it: sign in at chatgpt.com on a computer, open Plugins, press +, and see whether **Add custom MCP server** is offered. If it is, Plus is enough.

## Questions

| Question | Answer |
|---|---|
| Read-only or read and write | Developer mode supports both. ChatGPT treats a tool as a write unless it is marked read-only. All 14 tools are marked. |
| Where it works | ChatGPT on the web. There is no mobile setup. |
| Sign-in | OAuth, none, or mixed. This server must use OAuth. |
| Private test without opening the Mac to the internet | OpenAI's Secure MCP Tunnel. A small program on the Mac connects outward to OpenAI. It needs a tunnel and a runtime API key from an OpenAI Platform account. OpenAI's guide does not state a price. It does not add permission to use custom servers: the account still needs that. |
| Other temporary tunnels | Possible, but they create a public address. OAuth should be finished first. |
| Would a public plugin avoid upgrading? | Possibly for people who install it, but it is a poor fit for private use. It needs identity verification, a permanent public address, domain verification, a privacy policy and OpenAI's review. |
| Desktop-only plugin with a local server | Exists, but limited to partners OpenAI approves. |

## Suggested path

1. Check the account as above.
2. Approve the tunnel with made-up data only, if the option is there.
3. Build the Cloud Run service with OAuth before any real figures go to ChatGPT.
4. Upgrade only if step 1 shows Plus cannot do it.

Guides: [developer mode](https://developers.openai.com/api/docs/guides/custom-mcp-server), [tunnels](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels).
