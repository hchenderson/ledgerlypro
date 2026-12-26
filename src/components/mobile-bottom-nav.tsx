"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";

import { useSidebar } from "@/components/ui/sidebar";
import { activeNavigationHref } from "@/lib/navigation";
import { cn } from "@/lib/utils";

const itemClass =
  "flex min-h-11 min-w-0 touch-manipulation items-center justify-center gap-1 rounded-md px-1 text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function MobileBottomNav({
  needsCategory,
  canAdd,
  onAdd,
}: {
  needsCategory: number;
  canAdd: boolean;
  onAdd: () => void;
}) {
  const activeHref = activeNavigationHref(usePathname());
  const { openMobile, setOpenMobile } = useSidebar();
  const isMoreActive = !["/dashboard", "/transactions", "/budgets"].includes(activeHref ?? "");

  const link = (title: string, href: string, count = 0) => {
    const active = activeHref === href;
    return (
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn(itemClass, active && "bg-secondary font-semibold")}
        onClick={() => setOpenMobile(false)}
      >
        <span className="truncate">{title}</span>
        {count > 0 ? (
          <span className="tabular-nums text-warning">
            {count}
            <span className="sr-only"> need a category</span>
          </span>
        ) : null}
      </Link>
    );
  };

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-background pb-[env(safe-area-inset-bottom)] print:hidden md:hidden"
      aria-label="Primary mobile navigation"
    >
      <div className="mx-auto grid h-16 max-w-lg grid-cols-[1fr_1.45fr_3.5rem_1fr_1fr] items-stretch gap-1 p-1">
        {link("Home", "/dashboard")}
        {link("Transactions", "/transactions", needsCategory)}
        <button
          type="button"
          disabled={!canAdd}
          aria-label={canAdd ? "Add transaction" : "Adding transactions is unavailable for past years"}
          onClick={onAdd}
          className="flex h-12 w-12 touch-manipulation items-center justify-center self-center justify-self-center rounded-full bg-primary text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50"
        >
          <Plus className="h-6 w-6" aria-hidden="true" />
        </button>
        {link("Budgets", "/budgets")}
        <button
          type="button"
          aria-label="Open all navigation"
          aria-haspopup="dialog"
          aria-expanded={openMobile}
          className={cn(itemClass, isMoreActive && "bg-secondary font-semibold")}
          onClick={() => setOpenMobile(true)}
        >
          More
        </button>
      </div>
    </nav>
  );
}
