"use client";

import Link from "next/link";
import { useState } from "react";

import { PageHeader } from "@/components/page-header";
import { CustomReportWorkspace } from "@/components/reports/custom-report-workspace";
import { DesignatedFundsReport } from "@/components/reports/designated-funds-report";
import { EnvelopeReportView } from "@/components/reports/envelope-report";
import { QuarterlyReports } from "@/components/reports/quarterly-reports";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";

export default function ReportsPage() {
  const { budgetingMode, uiLayout } = useAuth();
  const [activeTab, setActiveTab] = useState("monthly");
  const tabs = [
    ["monthly", "Monthly"],
    ["yearly", "Yearly"],
    ["quarterly", "Quarterly"],
    ["funds", "Designated funds"],
    ...(budgetingMode === "tracking" ? [] : [["envelopes", "Envelopes"]]),
  ];

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
      <div className="print:hidden">
        <PageHeader
          title="Reports"
          meta={
            <>
              <Link href="/reports/eoy" className="text-link">End-of-year report</Link>
              <Link href="/compare" className="text-link">Compare years</Link>
            </>
          }
        />
        <TabsList className="mt-2 flex h-auto w-full justify-start gap-6 overflow-x-auto rounded-none border-b bg-transparent p-0">
          {tabs.map(([value, label]) => (
            <TabsTrigger
              key={value}
              value={value}
              className="-mb-px min-h-11 shrink-0 rounded-none border-b-2 border-transparent bg-transparent px-0 text-[0.9375rem] font-normal shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:shadow-none"
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      <TabsContent value={activeTab} className="mt-0 pt-5 print:pt-0">
        {activeTab === "monthly" || activeTab === "yearly" ? (
          <CustomReportWorkspace key={activeTab} period={activeTab} layout={uiLayout} />
        ) : activeTab === "quarterly" ? (
          <QuarterlyReports />
        ) : activeTab === "funds" ? (
          <DesignatedFundsReport />
        ) : (
          <EnvelopeReportView />
        )}
      </TabsContent>
    </Tabs>
  );
}
