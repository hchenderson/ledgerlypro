"use client";

import { useState } from "react";
import { useTheme } from "next-themes";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import {
  LEDGERLY_LAYOUT_LABELS,
  LEDGERLY_LAYOUTS,
  type LedgerlyLayout,
} from "@/lib/ui-layout";

const THEMES = [
  ["light", "Light"],
  ["dark", "Dark"],
  ["system", "Match device"],
] as const;

/** Row density and theme, in one place for every page. */
export function DisplayMenu() {
  const { uiLayout, setUiLayout } = useAuth();
  const { theme = "system", setTheme } = useTheme();
  const { toast } = useToast();
  const [isSaving, setIsSaving] = useState(false);

  const selectLayout = async (layout: LedgerlyLayout) => {
    if (layout === uiLayout) return;
    setIsSaving(true);
    try {
      await setUiLayout(layout);
    } catch {
      toast({
        variant: "destructive",
        title: "Row spacing was not saved",
        description: "Your previous setting is back in place. Try again.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Popover>
      <PopoverTrigger className="flex min-h-11 w-full items-center rounded-md px-2 text-left text-base outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring md:min-h-8 md:text-[0.9375rem]">
        Display
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        className="w-[19rem] max-w-[calc(100vw-1.5rem)] space-y-4"
        data-testid="view-switcher"
        data-saving={isSaving ? "true" : "false"}
        aria-label="Display"
      >
        <div>
          <p className="mb-1.5 text-sm text-muted-foreground">Row spacing</p>
          <Segmented
            label="Row spacing"
            className="flex w-full"
            value={uiLayout}
            options={LEDGERLY_LAYOUTS.map((layout) => [layout, LEDGERLY_LAYOUT_LABELS[layout]] as const)}
            onChange={(layout) => void selectLayout(layout)}
            disabled={isSaving}
          />
        </div>
        <div>
          <p className="mb-1.5 text-sm text-muted-foreground">Theme</p>
          <Segmented
            label="Theme"
            className="flex w-full"
            value={(THEMES.find(([value]) => value === theme)?.[0]) ?? "system"}
            options={THEMES}
            onChange={setTheme}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
