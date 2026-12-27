import { isOutgoingReportingLine } from "@/lib/financial-summary";
import type { Transaction } from "@/types";

export interface ReportPdfMetric {
  label: string;
  value: string;
  note?: string;
}

export interface ReportPdfTable {
  title: string;
  description?: string;
  columns: string[];
  rows: string[][];
  /** The last row is a total: ruled above and set in bold. */
  totalRow?: boolean;
  summaryOnly?: boolean;
}

export interface ReportPdfData {
  title: string;
  dateRange: string;
  generatedAt: string;
  metadata: { label: string; value: string }[];
  metrics: ReportPdfMetric[];
  insights: string[];
  tables: ReportPdfTable[];
  chartElementIds: string[];
  transactions: Transaction[];
  accountName: (accountId?: string) => string;
}

export type ReportPdfMode = "summary" | "detailed";

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN_X = 54;
const TOP_CONTENT = 60;
const BOTTOM_CONTENT = 56;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const CELL_GAP = 12;
const INK: [number, number, number] = [30, 36, 33];
const MUTED: [number, number, number] = [90, 99, 93];
const RULE: [number, number, number] = [169, 175, 167];
const HAIRLINE: [number, number, number] = [220, 221, 214];

/** The built-in PDF fonts have no true minus sign or thin arrows. */
function pdfText(value: unknown) {
  return String(value ?? "").replace(/\u2212/g, "-").replace(/\u203a/g, ">");
}

/** Figures line up on the right; words start on the left. */
function isFigure(value: string) {
  return value === "" || /^[+-]?\$?[\d,]+(\.\d+)?%?( pts)?( (over|under))?$/.test(value) || value === "None";
}

function safeFilename(value: string) {
  return (
    value
      .trim()
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "ledgerly-report"
  );
}

function currencyAmount(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(Math.abs(value));
}

async function createReportPdf(
  data: ReportPdfData,
  mode: ReportPdfMode,
) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: "letter",
    compress: true,
  });
  let y = TOP_CONTENT;

  const setFont = (family: "times" | "helvetica", style: "normal" | "bold", size: number, color = INK) => {
    pdf.setFont(family, style);
    pdf.setFontSize(size);
    pdf.setTextColor(...color);
  };

  const rule = (color: [number, number, number], width: number, at = y) => {
    pdf.setDrawColor(...color);
    pdf.setLineWidth(width);
    pdf.line(MARGIN_X, at, PAGE_WIDTH - MARGIN_X, at);
  };

  const drawPageFooter = (pageNumber: number, totalPages: number) => {
    setFont("helvetica", "normal", 8, MUTED);
    pdf.text(pdfText(`${data.title}, ${data.dateRange}`), MARGIN_X, PAGE_HEIGHT - 30, { maxWidth: CONTENT_WIDTH - 80 });
    pdf.text(`Page ${pageNumber} of ${totalPages}`, PAGE_WIDTH - MARGIN_X, PAGE_HEIGHT - 30, { align: "right" });
  };

  const addPage = () => {
    pdf.addPage();
    y = TOP_CONTENT;
  };

  const ensureSpace = (height: number) => {
    if (y + height > PAGE_HEIGHT - BOTTOM_CONTENT) addPage();
  };

  const paragraph = (text: string) => {
    const lines: string[] = pdf.splitTextToSize(pdfText(text), CONTENT_WIDTH);
    for (const line of lines) {
      ensureSpace(14);
      pdf.text(line, MARGIN_X, y);
      y += 14;
    }
  };

  /** Keeps a heading on the same page as at least the first rows under it. */
  const sectionHeading = (title: string, description?: string) => {
    ensureSpace(description ? 84 : 70);
    setFont("times", "bold", 13);
    pdf.text(pdfText(title), MARGIN_X, y);
    y += 14;
    if (description) {
      setFont("helvetica", "normal", 8.5, MUTED);
      const lines: string[] = pdf.splitTextToSize(pdfText(description), CONTENT_WIDTH);
      pdf.text(lines, MARGIN_X, y);
      y += lines.length * 11 + 2;
    }
  };

  const drawTable = (table: ReportPdfTable) => {
    if (table.rows.length === 0) return;
    const rows = table.rows.map((row) => table.columns.map((_, index) => pdfText(row[index])));
    const figures = table.columns.map((_, index) => index > 0 && rows.every((row) => isFigure(row[index])));
    setFont("helvetica", "bold", 9);
    const natural = table.columns.map((column, index) =>
      Math.max(pdf.getTextWidth(column), ...rows.map((row) => pdf.getTextWidth(row[index]))) + 1,
    );
    // Figures keep their full width; the columns of words share what is left.
    const available = CONTENT_WIDTH - CELL_GAP * (table.columns.length - 1);
    const figureWidth = natural.reduce((sum, width, index) => sum + (figures[index] ? width : 0), 0);
    const wordWidth = natural.reduce((sum, width, index) => sum + (figures[index] ? 0 : width), 0);
    const widths = natural.map((width, index) =>
      figures[index] ? width : (width / wordWidth) * Math.max(80, available - figureWidth),
    );
    const starts = widths.map((_, index) =>
      widths.slice(0, index).reduce((sum, width) => sum + width + CELL_GAP, MARGIN_X),
    );
    const cell = (text: string | string[], index: number, at: number) =>
      figures[index]
        ? pdf.text(text, starts[index] + widths[index], at, { align: "right" })
        : pdf.text(text, starts[index], at);

    const drawHeader = () => {
      setFont("helvetica", "normal", 8.5, MUTED);
      table.columns.forEach((column, index) => cell(pdfText(column), index, y + 6));
      y += 12;
      rule(RULE, 0.75);
    };

    sectionHeading(table.title, table.description);
    drawHeader();
    rows.forEach((row, rowIndex) => {
      const total = Boolean(table.totalRow) && rowIndex === rows.length - 1;
      setFont("helvetica", total ? "bold" : "normal", 9);
      const lines: string[][] = row.map((text, index) => (figures[index] ? [text] : pdf.splitTextToSize(text, widths[index])));
      const height = Math.max(...lines.map((item) => item.length)) * 11 + 6;
      if (y + height > PAGE_HEIGHT - BOTTOM_CONTENT) {
        addPage();
        setFont("times", "bold", 11);
        pdf.text(pdfText(`${table.title}, continued`), MARGIN_X, y);
        y += 12;
        drawHeader();
        setFont("helvetica", total ? "bold" : "normal", 9);
      }
      if (total) rule(INK, 0.75);
      lines.forEach((text, index) => cell(text, index, y + 11));
      y += height;
      rule(total ? INK : HAIRLINE, total ? 0.75 : 0.5);
    });
    y += 26;
  };

  setFont("times", "bold", 22);
  const titleLines: string[] = pdf.splitTextToSize(pdfText(data.title), CONTENT_WIDTH);
  pdf.text(titleLines, MARGIN_X, y);
  y += titleLines.length * 24 - 4;
  setFont("helvetica", "normal", 10.5);
  pdf.text(pdfText(data.dateRange), MARGIN_X, y);
  y += 15;
  setFont("helvetica", "normal", 9, MUTED);
  for (const line of [...data.metadata.map((item) => `${item.label}: ${item.value}`), `Generated ${data.generatedAt}`]) {
    const lines: string[] = pdf.splitTextToSize(pdfText(line), CONTENT_WIDTH);
    pdf.text(lines, MARGIN_X, y);
    y += lines.length * 12;
  }
  rule(INK, 1.5);
  y += 28;

  drawTable({
    title: "Financial summary",
    columns: data.metrics.some((metric) => metric.note) ? ["Figure", "Amount", "Note"] : ["Figure", "Amount"],
    rows: data.metrics.map((metric) => [metric.label, metric.value, metric.note ?? ""]),
  });

  if (data.insights.length > 0) {
    sectionHeading("What changed");
    y += 4;
    setFont("times", "normal", 11.5);
    paragraph(data.insights.join(" "));
    y += 18;
  }

  for (const table of data.tables.filter((item) => mode === "detailed" || item.summaryOnly)) drawTable(table);

  if (mode === "detailed") {
    const html2canvas =
      data.chartElementIds.length > 0 && typeof document !== "undefined"
        ? (await import("html2canvas")).default
        : undefined;
    if (html2canvas) {
      for (const elementId of data.chartElementIds) {
        const element = document.getElementById(elementId);
        if (!element) continue;
        try {
          element.classList.add("render-for-export");
          const canvas = await html2canvas(element, {
            allowTaint: true,
            useCORS: true,
            backgroundColor: "#ffffff",
            scale: 2,
            logging: false,
          });
          element.classList.remove("render-for-export");
          const imageWidth = CONTENT_WIDTH;
          const imageHeight = Math.min(
            (canvas.height / canvas.width) * imageWidth,
            PAGE_HEIGHT - TOP_CONTENT - BOTTOM_CONTENT,
          );
          ensureSpace(imageHeight + 36);
          sectionHeading(element.getAttribute("data-pdf-title") ?? "Report chart");
          pdf.addImage(
            canvas.toDataURL("image/jpeg", 0.92),
            "JPEG",
            MARGIN_X,
            y,
            imageWidth,
            imageHeight,
            undefined,
            "FAST",
          );
          y += imageHeight + 18;
        } catch (error) {
          element.classList.remove("render-for-export");
          console.warn("Skipping a chart that could not be added to the PDF", error);
        }
      }
    }

    drawTable({
      title: "Transactions",
      columns: ["Date", "Description", "Account", "Category", "Amount"],
      rows: data.transactions.map((transaction) => [
        transaction.date.slice(0, 10),
        transaction.description || "",
        data.accountName(transaction.accountId),
        transaction.type === "transfer" ? "Transfer" : transaction.category || "Uncategorized",
        `${isOutgoingReportingLine(transaction) ? "-" : ""}${currencyAmount(transaction.amount)}`,
      ]),
    });
  }

  const pageCount = pdf.getNumberOfPages();
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    pdf.setPage(pageNumber);
    drawPageFooter(pageNumber, pageCount);
  }
  pdf.setProperties({
    title: data.title,
    subject: `${mode === "summary" ? "Summary" : "Detailed"} Ledgerly financial report`,
    author: "Ledgerly",
    creator: "Ledgerly",
  });
  return pdf;
}

export async function buildReportPdfBytes(
  data: ReportPdfData,
  mode: ReportPdfMode,
) {
  const pdf = await createReportPdf(data, mode);
  return new Uint8Array(pdf.output("arraybuffer"));
}

export async function generateReportPdf(
  data: ReportPdfData,
  mode: ReportPdfMode,
) {
  const pdf = await createReportPdf(data, mode);
  pdf.save(`${safeFilename(data.title)}-${mode}.pdf`);
}
