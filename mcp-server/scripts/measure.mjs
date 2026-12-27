// Measures the built HTTP server with the made-up books. Takes about 40 seconds.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const root = path.resolve(import.meta.dirname, "..");
const token = fs.readFileSync(path.join(root, ".local/client-token"), "utf8").trim();
const PORT = "8791";
const began = performance.now();
const child = spawn(process.execPath, [path.join(root, "dist/main-http.js")], {
  stdio: "ignore", env: { ...process.env, LEDGERLY_MCP_PORT: PORT, LEDGERLY_RATE_LIMIT_PER_MINUTE: "10000" },
});
const base = `http://127.0.0.1:${PORT}`;
while (!(await fetch(`${base}/healthz`).then((r) => r.ok, () => false))) {
  if (child.exitCode !== null) throw new Error("The server did not start.");
  await sleep(10);
}
console.log(`Start to first answer: ${Math.round(performance.now() - began)} ms`);
const ps = () => {
  const [rss, time] = execFileSync("ps", ["-o", "rss=,time=", "-p", String(child.pid)], { encoding: "utf8" }).trim().split(/\s+/);
  const [minutes, seconds] = time.split(":").map(Number);
  return { mb: Math.round(rss / 1024), cpu: minutes * 60 + seconds };
};
try {
  await sleep(2_000);
  const idle = ps();
  await sleep(20_000);
  const after = ps();
  console.log(`Idle: ${after.mb} MB, ${(((after.cpu - idle.cpu) / 20) * 100).toFixed(1)}% of one core`);
  const call = async (name) => {
    const t = performance.now();
    const response = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }),
    });
    const text = await response.text();
    if (!response.ok || !text.includes("structuredContent")) throw new Error(`${name} failed: ${response.status}`);
    return performance.now() - t;
  };
  const names = ["get_account_balances", "get_transactions", "get_budget_vs_actual", "get_expense_summary", "get_cash_flow", "get_financial_report", "get_uncategorized_transactions"];
  const times = [];
  const before = ps();
  const start = performance.now();
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < 2_000) times.push(await call(names[next++ % names.length])); }));
  const seconds = (performance.now() - start) / 1000;
  const load = ps();
  times.sort((a, b) => a - b);
  console.log(`Load: ${times.length} calls, 4 at a time, ${Math.round(times.length / seconds)} per second`);
  console.log(`  typical ${times[times.length / 2].toFixed(1)} ms, slowest 5% over ${times[Math.floor(times.length * 0.95)].toFixed(1)} ms`);
  console.log(`  ${(((load.cpu - before.cpu) / seconds) * 100).toFixed(0)}% of one core, ${load.mb} MB`);
} finally {
  child.kill("SIGTERM");
}
