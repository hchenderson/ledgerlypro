"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { generateReportPdf, type ReportPdfData } from "@/lib/report-pdf";

/** Saves a finished report as a PDF with real text, not a picture of the page. */
export function DownloadPdfButton({ report }: { report: Omit<ReportPdfData, "transactions" | "accountName"> }) {
  const { toast } = useToast();
  const [working, setWorking] = useState(false);

  const download = async () => {
    setWorking(true);
    try {
      await generateReportPdf({ ...report, transactions: [], accountName: () => "" }, "summary");
    } catch (error) {
      console.error("PDF export error:", error);
      toast({
        variant: "destructive",
        title: "The PDF was not made",
        description: "Try again, or use Print and choose Save as PDF.",
      });
    } finally {
      setWorking(false);
    }
  };

  return (
    <Button variant="outline" className="font-normal" disabled={working} aria-busy={working} aria-label={`Export ${report.title}`} onClick={() => void download()}>
      {working ? "Making the PDF…" : "Export PDF"}
    </Button>
  );
}
