"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import type { useForwardForecast } from "@/hooks/use-forward-forecast";
import { authenticatedFetch } from "@/lib/authenticated-fetch";

/** Sends the calculated forecast to the assistant. The assistant explains the figures; it never sets them. */
export function AskForecast({ forecast }: { forecast: ReturnType<typeof useForwardForecast> }) {
  const { user } = useAuth();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const hasHistory = forecast.historicalActuals.length > 0;

  useEffect(() => {
    if (!busy && (answer || error)) resultRef.current?.focus();
  }, [answer, busy, error]);

  const ask = async (event: FormEvent) => {
    event.preventDefault();
    if (!user) return;
    setBusy(true);
    setError(null);
    setAnswer(null);
    try {
      const response = await authenticatedFetch(user, "/api/ai/projections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          historicalData: JSON.stringify(forecast.historicalActuals),
          deterministicForecast: JSON.stringify({
            period: {
              start: forecast.contract.start.toISOString(),
              endInclusive: forecast.contract.endInclusive.toISOString(),
              horizonDays: forecast.contract.horizonDays,
              reportingTimeZone: forecast.contract.reportingTimeZone,
            },
            accountScope: forecast.accountScope,
            totals: forecast.totals,
            openingBalance: forecast.openingBalance,
            projectedEndingBalance: forecast.projectedEndingBalance,
            components: forecast.components,
            diagnostics: forecast.diagnostics,
          }),
          userPrompt: question.trim() || undefined,
        }),
      });
      const result = (await response.json()) as { projection?: string; error?: string };
      if (!response.ok || !result.projection) throw new Error(result.error ?? "No answer came back.");
      setAnswer(result.projection);
    } catch (askError) {
      console.error(askError);
      setError("An answer could not be prepared. Your forecast above is not affected. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="ask-forecast" className="max-w-3xl">
      <h2 id="ask-forecast" className="font-semibold">Ask about this forecast</h2>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">Ledgerly&apos;s AI explains the figures above using your transactions. It can be wrong, so check anything important against your records.</p>
      <form onSubmit={ask} className="space-y-3">
        <Label htmlFor="forecast-question" className="sr-only">Your question (optional)</Label>
        <Textarea id="forecast-question" rows={2} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Leave blank for a general explanation" />
        <Button type="submit" variant="outline" disabled={busy || forecast.loading || !hasHistory}>{busy ? "Preparing an answer…" : question.trim() ? "Ask" : "Explain this forecast"}</Button>
      </form>
      <div ref={resultRef} tabIndex={-1} aria-live="polite" className="mt-4 scroll-mt-24 outline-none">
        {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-destructive">{error}</p> : null}
        {answer ? <div className="whitespace-pre-wrap break-words border-t border-rule pt-4">{answer}</div> : null}
      </div>
    </section>
  );
}
