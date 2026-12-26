import Link from "next/link";
import type { ReactNode } from "react";
import { format, parseISO } from "date-fns";

import { LedgerlyBrand } from "@/components/icons";

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="min-h-dvh px-4 pb-[max(3rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] sm:px-6">
      <div className="mx-auto w-full max-w-2xl">
        <Link href="/" aria-label="Ledgerly Pro home" className="inline-block"><LedgerlyBrand /></Link>
        <header className="mt-10 border-b border-rule pb-4">
          <h1 className="text-2xl font-semibold leading-tight">{title}</h1>
          <p className="mt-1 text-muted-foreground">Last updated <time dateTime={updated}>{format(parseISO(updated), "MMMM d, yyyy")}</time></p>
        </header>
        <article className="mt-6 break-words leading-relaxed [&_a]:underline [&_a]:underline-offset-4 [&_h2]:mb-2 [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:mb-1 [&_p]:mb-3 [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5">
          {children}
        </article>
      </div>
    </main>
  );
}
