"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("App route error:", error);
  }, [error]);

  return (
    <div role="alert" className="max-w-xl space-y-4 border-l-2 border-destructive pl-4">
      <h1 className="text-[1.375rem] font-semibold leading-tight">This page could not load</h1>
      <p>Your saved records have not changed. Check your connection, then try again.</p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
