export type ReportVisualizationId = "cash-flow" | "income-breakdown" | "expense-breakdown";
export type ReportVisualizationType = "columns" | "line" | "area" | "donut" | "table";

export type ReportVisualizationConfig = {
  type: ReportVisualizationType;
  showLegend: boolean;
};

export type ReportVisualizations = Record<ReportVisualizationId, ReportVisualizationConfig>;

export const DEFAULT_REPORT_VISUALIZATIONS: ReportVisualizations = {
  "cash-flow": { type: "columns", showLegend: true },
  "income-breakdown": { type: "columns", showLegend: true },
  "expense-breakdown": { type: "columns", showLegend: true },
};

export function normalizeReportVisualizations(value: unknown): ReportVisualizations {
  const candidate = value && typeof value === "object" ? value as Partial<ReportVisualizations> : {};
  const result = { ...DEFAULT_REPORT_VISUALIZATIONS };
  for (const id of Object.keys(result) as ReportVisualizationId[]) {
    const item = candidate[id];
    if (!item || typeof item !== "object") continue;
    const type = item.type;
    if (["columns", "line", "area", "donut", "table"].includes(type)) {
      result[id] = { type: type as ReportVisualizationType, showLegend: item.showLegend !== false };
    }
  }
  return result;
}
