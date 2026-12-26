import Link from "next/link";

const STEPS = [
  ["/accounts", "Check your accounts", "Name your main account and enter what it held before its first entry here."],
  ["/categories", "Set up categories", "Use the names you want to see in reports."],
  ["/transactions?import=1", "Bring in transactions", "Import a file from your bank, or add them one at a time."],
  ["/budgets", "Set a budget", "Start with the categories you watch most closely."],
] as const;

export function InstructionsGuide() {
  return (
    <section aria-labelledby="getting-started">
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <h2 id="getting-started" className="font-semibold">Getting started</h2>
        <Link href="/how-to-use" className="text-link text-[0.9375rem]">Open Help</Link>
      </div>
      <ol className="border-t border-rule">
        {STEPS.map(([href, title, note], index) => (
          <li key={href} className="flex gap-4 border-b py-2.5">
            <span className="w-4 shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
            <span><Link href={href} className="text-link font-medium">{title}</Link><span className="block text-sm text-muted-foreground">{note}</span></span>
          </li>
        ))}
      </ol>
    </section>
  );
}
