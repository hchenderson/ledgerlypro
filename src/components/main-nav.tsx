"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { activeNavigationHref, NAVIGATION } from "@/lib/navigation";

export function MainNav({ needsCategory }: { needsCategory: number }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const previousPathname = useRef(pathname);
  const activeHref = activeNavigationHref(pathname);

  useEffect(() => {
    // The mobile sidebar is rendered inside a Sheet, so MainNav mounts when
    // the drawer opens. Closing on that initial mount makes the drawer appear
    // to retract immediately. Only close it when an already-mounted menu sees
    // an actual route change; link clicks below still close it immediately.
    if (previousPathname.current !== pathname) {
      previousPathname.current = pathname;
      setOpenMobile(false);
    }
  }, [pathname, setOpenMobile]);

  return (
    <nav aria-label="Main">
      {NAVIGATION.map(({ group, items }) => (
        <SidebarGroup key={group} className="py-1.5">
          <SidebarGroupLabel className="h-7 text-sm font-normal text-muted-foreground">
            {group}
          </SidebarGroupLabel>
          <SidebarMenu className="gap-0.5">
            {items.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  asChild
                  isActive={item.href === activeHref}
                  onClick={() => setOpenMobile(false)}
                >
                  <Link href={item.href} aria-current={item.href === activeHref ? "page" : undefined}>
                    <span className="flex-1">{item.title}</span>
                    {item.href === "/transactions" && needsCategory > 0 ? (
                      <span className="tabular-nums text-warning">
                        {needsCategory}
                        <span className="sr-only"> need a category</span>
                      </span>
                    ) : null}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      ))}
    </nav>
  );
}
