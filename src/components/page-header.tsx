import type { ReactNode } from "react";

/** One heading line per page: title, the facts that date it, then its actions. */
export function PageHeader({
  title,
  meta,
  actions,
}: {
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-rule pb-4">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-1">
        <h1 className="text-[1.375rem] font-semibold leading-tight">{title}</h1>
        {meta ? (
          <div className="flex flex-wrap gap-x-5 gap-y-0.5 text-[0.9375rem] text-muted-foreground">{meta}</div>
        ) : null}
      </div>
      {actions}
    </div>
  );
}
