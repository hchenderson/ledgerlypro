// Writes MCP_TOOLS.md from what the running server tells its clients, so the two cannot differ.
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = path.resolve(import.meta.dirname, "..");
const client = new Client({ name: "docs", version: "1" });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.join(root, "dist/main-stdio.js")], stderr: "ignore",
  env: { LEDGERLY_MCP_TOKEN_FILE: path.join(root, ".local/client-token") },
}));
const { tools } = await client.listTools();
await client.close();
const scopes = { accounts: "accounts:read", balances: "accounts:read", transaction: "transactions:read", budget: "budgets:read", categories: "categories:read", recurring: "recurring:read" };
const scopeOf = (name) => name === "get_recurring_transactions" ? scopes.recurring
  : Object.entries(scopes).find(([word]) => name.includes(word))?.[1] ?? "reports:read";
const type = (s) => s.enum ? s.enum.map((v) => `\`${v}\``).join(", ") : s.type === "array" ? `list of ${s.items.enum ? type(s.items) : `${s.items.type}s`}` : s.type;
const lines = [
  "# Tools", "",
  "Written by `node scripts/tool-docs.mjs` from the server's own tool list. All 14 tools only read.", "",
  "Every result also has `meta`: the data source, currency (USD), the owner's time zone, today's date there, when the records were read, and warnings about records that could not be read. Amounts come as exact cents (`minor`) and as text. Errors come as `{ \"error\": { \"code\", \"message\" } }` with one of `INVALID_INPUT`, `NOT_FOUND`, `UNAUTHENTICATED`, `FORBIDDEN`, `RATE_LIMITED`, `LEDGER_TOO_LARGE`, `DATA_UNAVAILABLE` or `INTERNAL`. Arguments of the wrong type, and arguments that do not exist, are refused by the protocol library before the tool runs.", "",
];
for (const tool of tools) {
  lines.push(`## ${tool.name}`, "", tool.description, "", `Permission: \`${scopeOf(tool.name)}\``, "");
  const inputs = Object.entries(tool.inputSchema.properties ?? {});
  if (inputs.length) {
    lines.push("| Argument | Type | Default | Notes |", "|---|---|---|---|");
    for (const [name, s] of inputs) {
      const required = tool.inputSchema.required?.includes(name) && s.default === undefined;
      lines.push(`| \`${name}\` | ${type(s)} | ${required ? "required" : s.default === undefined ? "" : `\`${s.default}\``} | ${(s.description ?? "").replaceAll("|", "\\|")} |`);
    }
    lines.push("");
  }
  lines.push(`Returns: ${Object.keys(tool.outputSchema.properties).filter((k) => k !== "meta").map((k) => `\`${k}\``).join(", ")}`, "");
}
fs.writeFileSync(path.join(root, "MCP_TOOLS.md"), `${lines.join("\n").trimEnd()}\n`);
console.log(`Wrote MCP_TOOLS.md with ${tools.length} tools.`);
