import Link from "next/link";

import { LedgerlyBrand } from "@/components/icons";
import { Button } from "@/components/ui/button";

const FEATURES = [
  ["Accounts and transactions", "Connect a bank, import a file or type entries in. Split a deposit between categories, and check every account against its statement."],
  ["Budgets", "Set monthly or yearly limits by category and see what is left. Import a budget from a spreadsheet and check each row before it is saved."],
  ["Reports", "Monthly, quarterly and yearly statements that print cleanly, export to PDF or CSV, and compare one year with another."],
  ["Designated funds", "Keep building, missions and benevolence money apart from regular operations."],
  ["Shared budgets", "Let a ministry leader see their own budget on a phone, with a one-time code and no access to the rest of your books."],
  ["Forecast", "See where your balance is heading over the next 90 days, with scheduled and estimated amounts kept apart."],
] as const;

const SAMPLE = [
  ["Income", "$24,310", "$22,875"],
  ["Personnel", "$12,490", "$12,490"],
  ["Building", "$2,744", "$2,683"],
  ["Ministries", "$1,184", "$1,176"],
] as const;

export default function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b px-4 pt-[env(safe-area-inset-top)] sm:px-6">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between">
          <LedgerlyBrand />
          <Button asChild variant="outline"><Link href="/signin">Sign in</Link></Button>
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-6">
        <div className="mx-auto max-w-5xl">
          <section className="grid gap-10 border-b border-rule py-12 md:grid-cols-[minmax(0,1fr)_24rem] md:items-center md:py-16">
            <div>
              <h1 className="max-w-lg text-3xl font-semibold leading-tight sm:text-4xl">Bookkeeping, budgets and reports in one ledger</h1>
              <p className="mt-4 max-w-md text-lg text-muted-foreground">For churches, small organizations and households that keep their own books.</p>
              <Button asChild size="lg" className="mt-6"><Link href="/signin">Create an account</Link></Button>
            </div>
            <figure>
              <table className="w-full tabular-nums">
                <caption className="pb-2 text-left font-document text-lg">Statement of activity</caption>
                <thead>
                  <tr className="border-y border-foreground text-sm">
                    <th scope="col" className="py-1.5 text-left font-medium"><span className="sr-only">Line</span></th>
                    <th scope="col" className="py-1.5 text-right font-medium">June</th>
                    <th scope="col" className="py-1.5 text-right font-medium">May</th>
                  </tr>
                </thead>
                <tbody>
                  {SAMPLE.map(([label, now, before]) => (
                    <tr key={label} className="border-b">
                      <th scope="row" className="py-1.5 text-left font-normal">{label}</th>
                      <td className="py-1.5 text-right">{now}</td>
                      <td className="py-1.5 text-right text-muted-foreground">{before}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-foreground font-semibold">
                    <th scope="row" className="py-1.5 text-left">Net</th>
                    <td className="py-1.5 text-right">$7,892</td>
                    <td className="py-1.5 text-right">$6,526</td>
                  </tr>
                </tfoot>
              </table>
              <figcaption className="mt-2 text-sm text-muted-foreground">Example figures</figcaption>
            </figure>
          </section>

          <section aria-labelledby="features" className="py-10 md:py-12">
            <h2 id="features" className="mb-3 text-lg font-semibold">What it does</h2>
            <dl className="border-t border-rule">
              {FEATURES.map(([title, description]) => (
                <div key={title} className="grid gap-x-10 gap-y-1 border-b py-4 md:grid-cols-[16rem_minmax(0,1fr)]">
                  <dt className="font-semibold">{title}</dt>
                  <dd className="max-w-2xl">{description}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </main>

      <footer className="border-t px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6 text-sm text-muted-foreground sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap justify-between gap-x-8 gap-y-3">
          <p>© {new Date().getFullYear()} Ledgerly Pro</p>
          <nav aria-label="Footer" className="flex gap-6">
            <Link href="/terms" className="text-link">Terms</Link>
            <Link href="/privacy" className="text-link">Privacy</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
