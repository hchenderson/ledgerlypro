"use client";

import { usePathname } from "next/navigation";

import { useAuth } from "@/hooks/use-auth";
import { useComparison } from "@/hooks/use-comparison";

/** Comparing makes some pages read only, so say so and offer the way out. */
export function ComparisonStatus() {
  const pathname = usePathname();
  const { activeYear } = useAuth();
  const { comparisonYear, setComparisonYear, isComparing } = useComparison();
  if (!isComparing || pathname === "/compare") return null;

  return (
    <p className="border-b bg-secondary px-4 py-2 text-[0.9375rem] md:px-8 xl:px-12">
      Comparing {activeYear} with {comparisonYear}.{" "}
      <button type="button" className="text-link" onClick={() => setComparisonYear(undefined)}>
        Stop comparing
      </button>
    </p>
  );
}
