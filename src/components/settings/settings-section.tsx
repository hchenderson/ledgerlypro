import type { ReactNode } from "react";

/** A ruled settings row: what it is on the left, the controls on the right. */
export function SettingsSection({ id, title, note, children }: {
  id: string;
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="grid scroll-mt-20 gap-x-10 gap-y-4 border-b py-6 lg:grid-cols-[17rem_minmax(0,40rem)]">
      <div>
        <h2 id={`${id}-heading`} className="font-semibold">{title}</h2>
        {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
      </div>
      <div className="min-w-0 space-y-5">{children}</div>
    </section>
  );
}
