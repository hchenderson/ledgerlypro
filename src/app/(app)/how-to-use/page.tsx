"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { PageHeader } from "@/components/page-header";

const A = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="text-link">{children}</Link>;

type Topic = { question: string; answer: ReactNode };

const SECTIONS: Array<{ id: string; title: string; topics: Topic[] }> = [
  {
    id: "transactions",
    title: "Transactions and accounts",
    topics: [
      { question: "What counts as a transfer?", answer: <p>Money moving between two of your own accounts, including a credit card payment. Transfers change balances but are never income or spending. If a bank import brings in both sides separately, link them under Possible transfers on the <A href="/accounts">Accounts</A> page, or both totals will be too high.</p> },
      { question: "How do I split one deposit between categories?", answer: <p>Edit the transaction and turn on Split transaction. The lines must add up to the full amount before it can be saved. Save the split as a template if you use the same shares each week.</p> },
      { question: "How do I stop choosing the same category?", answer: <p>Add a rule on the <A href="/transactions/review">Needs a category</A> page. It runs on what is waiting and on every later import, and never changes a category you chose yourself.</p> },
      { question: "What is an opening balance?", answer: <p>What the account held just before its first transaction in Ledgerly. Do not change it to hide a recent difference, because that makes every earlier balance wrong.</p> },
      { question: "How do I check an account against its statement?", answer: <p>Open the account, choose Reconcile, then enter the ending date and balance from the statement. If they differ, look for a missing or repeated entry, or one in the wrong account.</p> },
      { question: "Can I change something in a past year?", answer: <p>You can correct income and expenses, and Ledgerly asks you to confirm first. Every report for that year is then worked out again. New entries, imports, deletions, transfers and planning changes are closed for past years.</p> },
    ],
  },
  {
    id: "budgets",
    title: "Budgets and envelopes",
    topics: [
      { question: "How do a main category and its parts add up?", answer: <p>If you budget the parts, the main category is their sum. A $23,000 budget and a $12,000 budget inside Building make $35,000, even when Building has its own $35,000 line. It is never counted twice.</p> },
      { question: "Which files can I import?", answer: <p>A CSV with a category, an amount, and monthly or yearly as the period. Quarterly, fiscal-year and custom periods are not supported, and those rows are shown to you instead of being guessed. You review every row before anything is saved.</p> },
      { question: "What happens when I delete a budget?", answer: <p>Only the budget goes. Transactions, categories, accounts and history stay.</p> },
      { question: "How do envelopes work?", answer: (
        <>
          <p>An envelope keeps real money in one of your accounts for one purpose. Turn them on under <A href="/settings#budgeting-method">Budgeting method</A>.</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Income arrives in your main account.</li>
            <li>Fund moves money from there to the envelope&apos;s account.</li>
            <li>Release brings it back to the main account when you are ready to spend. It still belongs to the envelope.</li>
            <li>Assign the purchase to the envelope. Only then does its balance go down.</li>
            <li>Return unused sends back what you did not spend. Unassign frees it for anything.</li>
          </ol>
        </>
      ) },
      { question: "Why does an envelope differ from its bank account?", answer: <p>Released money sits in the main account but still belongs to the envelope. Interest, fees and unassigned purchases also make them differ. The envelope&apos;s page shows its full history.</p> },
      { question: "How do I share a budget with a leader?", answer: <p>Invite them under <A href="/settings/budget-access">Budget access</A> and choose the budgets they may see. They sign in with a one-time code sent to their email. They cannot change anything or see the rest of your books.</p> },
    ],
  },
  {
    id: "reports",
    title: "Reports and planning",
    topics: [
      { question: "A total looks wrong. What should I check?", answer: <p>Look at the dates first, then the year and accounts chosen at the top of the page, then Filters. A filtered report says so. Unlinked transfers and entries without a category are the other usual causes.</p> },
      { question: "Which report should I use?", answer: <p>Monthly and Yearly always show your books as they are now, and you can choose their sections and save them as a view. A Quarterly report is kept as it was on the day you made it. Designated funds shows gifts for a purpose apart from regular operations.</p> },
      { question: "What does Transactions through mean?", answer: <p>The date of the latest posted transaction in Ledgerly. Anything after that date is not in the figures yet.</p> },
      { question: "How is the forecast worked out?", answer: <p>From your recurring items, plus an estimate based on recent transactions. The two are shown separately on the <A href="/projections">Forecast</A> page. To keep one-time spending from raising the estimate, leave it out in <A href="/settings#forecast">Settings</A>.</p> },
      { question: "Do recurring items add transactions?", answer: <p>No. They are what you expect to happen. When the real transaction arrives, confirm the match on the <A href="/recurring">Recurring</A> page so it is not expected again.</p> },
      { question: "Can I rely on Ask Ledgerly?", answer: <p>Use it to find and explain things. It can be wrong, so check anything important against your records. The figures in reports and forecasts are calculated by Ledgerly, not by AI.</p> },
    ],
  },
];

const SETUP: Array<[string, string, string]> = [
  ["/accounts", "Add your accounts", "Make everyday checking the main one."],
  ["/categories", "Set up categories", "Use the names you want to see in reports."],
  ["/transactions", "Import or add transactions", "Choose the account each one belongs to."],
  ["/budgets", "Set your budget", "Start with the categories you watch most closely."],
  ["/reports", "Read your first report", "Fix anything that looks wrong at its source."],
];

const ROUTINE = [
  "Import or add everything recent.",
  "Give each entry a category.",
  "Link transfers between your accounts.",
  "Reconcile each account against its statement.",
  "Compare budgets with what was spent.",
  "Print or export the month's report.",
];

export default function HelpPage() {
  return (
    <div className="space-y-8">
      <PageHeader title="Help" meta={<span>Questions about your account? <a className="text-link" href="mailto:support@ledgerly.business">support@ledgerly.business</a></span>} />

      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-2">
        <section aria-labelledby="setup">
          <h2 id="setup" className="mb-2 font-semibold">Setting up</h2>
          <ol className="border-t border-rule">
            {SETUP.map(([href, title, note], index) => (
              <li key={href} className="flex gap-4 border-b py-2.5">
                <span className="w-4 shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
                <span><Link href={href} className="text-link font-medium">{title}</Link><span className="block text-sm text-muted-foreground">{note}</span></span>
              </li>
            ))}
          </ol>
        </section>
        <section aria-labelledby="routine">
          <h2 id="routine" className="mb-2 font-semibold">Closing a month</h2>
          <ol className="border-t border-rule">
            {ROUTINE.map((step, index) => (
              <li key={step} className="flex gap-4 border-b py-2.5"><span className="w-4 shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>{step}</li>
            ))}
          </ol>
        </section>
      </div>

      {SECTIONS.map((section) => (
        <section key={section.id} aria-labelledby={section.id} className="max-w-3xl">
          <h2 id={section.id} className="mb-2 font-semibold">{section.title}</h2>
          <div className="border-t border-rule">
            {section.topics.map((topic) => (
              <details key={topic.question} className="border-b">
                <summary className="flex min-h-11 cursor-pointer items-center py-2">{topic.question}</summary>
                <div className="pb-4 pr-4">{topic.answer}</div>
              </details>
            ))}
          </div>
        </section>
      ))}

      <p className="max-w-3xl text-sm text-muted-foreground">Ledgerly keeps records and helps you plan. It does not give financial, tax or legal advice.</p>
    </div>
  );
}
