import { Skeleton } from "@/components/ui/skeleton";

export default function AppLoading() {
  return (
    <div className="space-y-6" role="status" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-10 w-64 max-w-full" />
      <Skeleton className="h-96 w-full" />
    </div>
  );
}
