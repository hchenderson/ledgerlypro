export interface NavigationItem {
  title: string;
  href: string;
  /** Other routes that belong to this destination. */
  also?: readonly string[];
}

export const NAVIGATION: ReadonlyArray<{ group: string; items: readonly NavigationItem[] }> = [
  {
    group: "Books",
    items: [
      { title: "Home", href: "/dashboard" },
      { title: "Transactions", href: "/transactions" },
      { title: "Accounts", href: "/accounts" },
    ],
  },
  {
    group: "Plan",
    items: [
      { title: "Budgets", href: "/budgets" },
      { title: "Recurring", href: "/recurring" },
      { title: "Forecast", href: "/projections" },
      { title: "Goals", href: "/goals" },
    ],
  },
  {
    group: "Report",
    items: [{ title: "Reports", href: "/reports", also: ["/compare"] }],
  },
  {
    group: "Setup",
    items: [
      { title: "Categories", href: "/categories" },
      { title: "Budget access", href: "/settings/budget-access" },
      { title: "Settings", href: "/settings" },
      { title: "Help", href: "/how-to-use" },
    ],
  },
];

const covers = (route: string, pathname: string) =>
  pathname === route || pathname.startsWith(`${route}/`);

/** The most specific destination wins, so Budget access does not also light Settings. */
export function activeNavigationHref(pathname: string): string | null {
  let best: { href: string; length: number } | null = null;
  for (const { items } of NAVIGATION) {
    for (const item of items) {
      for (const route of [item.href, ...(item.also ?? [])]) {
        if (covers(route, pathname) && (!best || route.length > best.length)) {
          best = { href: item.href, length: route.length };
        }
      }
    }
  }
  return best?.href ?? null;
}
