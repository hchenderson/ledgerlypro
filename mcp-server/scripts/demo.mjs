// Asks the nine sample questions through a real stdio connection and prints the figures.
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = path.resolve(import.meta.dirname, "..");
const client = new Client({ name: "ledgerly-demo", version: "1" });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.join(root, "dist/main-stdio.js")], stderr: "ignore",
  env: { LEDGERLY_MCP_TOKEN_FILE: process.env.LEDGERLY_MCP_TOKEN_FILE ?? path.join(root, ".local/client-token") },
}));
const ask = async (question, name, args, show) => {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(result.content[0].text);
  console.log(`\n${question}\n  ${name} ${JSON.stringify(args)}`);
  for (const line of show(result.structuredContent)) console.log(`  - ${line}`);
  return result.structuredContent;
};
const budget = (row) => `${row.category}: ${row.actual.text} of ${row.budgeted.text} (${row.percent_used}%)`;

const { meta } = await ask("What is my total available cash?", "get_account_balances", {}, (r) => [
  `Cash on hand ${r.cash_on_hand.text}; after cards ${r.after_cards.text}`, ...r.accounts.map((a) => `${a.name}: ${a.balance.text}`)]);
await ask("How much did I spend this month?", "get_expense_summary", { period: "this_month" }, (r) => [
  `${r.total.text} across ${r.transaction_count} transactions; pending, not included: ${r.pending_not_included.amount.text}`]);
await ask("Which categories are over budget?", "get_budget_vs_actual", { period: "this_month", status: "over" }, (r) => r.categories.map(budget));
await ask("Compare this year's income with expenses.", "get_cash_flow", { period: "year_to_date" }, (r) => [
  `Income ${r.income.text}, expenses ${r.expenses.text}, net ${r.net.text}`]);
await ask("Show all uncategorized transactions.", "get_uncategorized_transactions", {}, (r) => [
  `${r.paging.total_matching} transactions, ${r.total_amount.text}`, ...r.transactions.map((t) => `${t.date} ${t.amount.text} ${t.description.slice(0, 50)} (${t.reason})`)]);
await ask("What recurring expenses are coming up?", "get_recurring_transactions", { type: "expense" }, (r) => [
  `${r.upcoming_expenses.text} by ${r.to}`, ...r.upcoming.map((u) => `${u.due_date} ${u.description} ${u.amount.text}`)]);
await ask("Generate a quarterly financial report.", "get_financial_report", { period: "this_quarter" }, (r) => [
  `${r.period.start_date} to ${r.period.end_date}: income ${r.income.text}, expenses ${r.expenses.text}, net ${r.net.text}, savings rate ${r.savings_rate_percent}%`,
  `Budget ${r.budget.budgeted.text}, spent ${r.budget.actual.text} (${r.budget.percent_used}%)`,
  ...r.expenses_by_category.map((c) => `${c.category}: ${c.amount.text}`)]);
await ask("Compare spending between two months.", "get_expense_summary", { period: "last_month", compare_to: "previous_period" }, (r) => [
  `${r.period.start_date.slice(0, 7)}: ${r.total.text}; ${r.comparison.period.start_date.slice(0, 7)}: ${r.comparison.total.text}; change ${r.comparison.change.text}`,
  ...r.comparison.categories.slice(0, 3).map((c) => `${c.category}: ${c.change.text}`)]);
await ask("Which budgets are approaching their limits?", "get_budget_vs_actual", { period: "this_year", status: "approaching" }, (r) => r.categories.map(budget));
console.log(`\nToday ${meta.today}. Data source: ${meta.data_source}.`);
await client.close();
