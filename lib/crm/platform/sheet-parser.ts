import * as XLSX from "xlsx";
import { parseCSV } from "@/lib/crm/import-utils";
import {
  BDE_KPI_SCHEMA,
  SALES_KPI_SCHEMA,
  type DatasetFieldSchema,
  type SheetDatasetSchema,
} from "@/lib/crm/platform/sheet-registry";

export interface SalesKpiRowInput {
  reportDate: string;
  salesPerson: string;
  newLeads: number;
  newCalls: number;
  followUps: number;
  vm: number;
  connect: number;
  callDurationMin: number;
  pipeline: number;
  closings: number;
  targetAmount: number;
  amountReceived: number;
  pendingTarget: number;
  remarks: string;
}

export interface BdeKpiRowInput {
  reportDate: string;
  leadPerson: string;
  newLeads: number;
  hotLeads: number;
  coldLeads: number;
  totalLeads: number;
  target: number;
  pendingTarget: number;
  completeTarget: number;
  remarks: string;
}

function cleanHeader(h: string): string {
  return String(h || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function parseNumericValue(raw: unknown): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  const s = String(raw ?? "")
    .trim()
    .replace(/[$₹€£,\s*]/g, "");
  if (!s) return 0;
  const num = Number(s);
  return Number.isFinite(num) ? num : 0;
}

export function normalizeReportDate(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const s = String(raw ?? "").trim();
  if (!s) return new Date().toISOString().slice(0, 10);

  // Excel serial date (between ~2000 and ~2099)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Number(s);
    if (serial > 36500 && serial < 73050) {
      const utc = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400 * 1000);
      if (!Number.isNaN(utc.getTime())) return utc.toISOString().slice(0, 10);
    }
  }

  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(0, 10);
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return s;
}

/**
 * Scans the top rows of a 2D sheet matrix to find the actual column header row,
 * skipping banner/merged title rows (e.g. "NEXORA | BDE DEPARTMENT — DAILY REPORT").
 */
export function locateHeaderRow(
  matrix: string[][],
  schema: SheetDatasetSchema
): { headerRowIndex: number; columnMapping: Map<number, DatasetFieldSchema> } {
  let bestRow = -1;
  let bestMap = new Map<number, DatasetFieldSchema>();

  const maxScan = Math.min(matrix.length, 10);
  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r] || [];
    const currentMap = new Map<number, DatasetFieldSchema>();
    for (let c = 0; c < row.length; c++) {
      const header = cleanHeader(row[c]);
      if (!header) continue;
      const matched = schema.fields.find(
        (f) =>
          cleanHeader(f.label) === header ||
          f.key.toLowerCase() === header ||
          f.aliases.some((a) => cleanHeader(a) === header)
      );
      if (matched && !Array.from(currentMap.values()).some((m) => m.key === matched.key)) {
        currentMap.set(c, matched);
      }
    }
    if (currentMap.size > bestMap.size) {
      bestMap = currentMap;
      bestRow = r;
    }
  }

  return { headerRowIndex: bestRow, columnMapping: bestMap };
}

export function extractTypedRows(
  matrix: string[][],
  schema: SheetDatasetSchema
): { headers: string[]; rows: Record<string, any>[] } {
  const { headerRowIndex, columnMapping } = locateHeaderRow(matrix, schema);
  if (headerRowIndex < 0 || columnMapping.size < 2) {
    return { headers: [], rows: [] };
  }

  const headers = (matrix[headerRowIndex] || []).map((h) => String(h || "").trim());
  const rows: Record<string, any>[] = [];

  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const rawRow = matrix[r] || [];
    const mapped: Record<string, any> = {};
    let hasMeaningfulData = false;

    for (const [colIdx, field] of columnMapping.entries()) {
      const cell = rawRow[colIdx] ?? "";
      const strCell = String(cell).trim();

      if (field.type === "date") {
        if (strCell) {
          mapped[field.key] = normalizeReportDate(strCell);
          hasMeaningfulData = true;
        } else {
          mapped[field.key] = "";
        }
      } else if (field.type === "number" || field.type === "currency") {
        const num = parseNumericValue(strCell);
        mapped[field.key] = num;
        if (strCell && strCell !== "*" && num !== 0) {
          hasMeaningfulData = true;
        }
      } else {
        mapped[field.key] = strCell;
        if (strCell && strCell !== "*") {
          hasMeaningfulData = true;
        }
      }
    }

    // Skip empty/formula-placeholder rows (e.g. Daily Report rows 190..197 with only "*")
    const primaryPersonKey = schema.key === "sales_kpi" ? "salesPerson" : "leadPerson";
    const hasPerson = Boolean(String(mapped[primaryPersonKey] || "").trim());
    const hasDate = Boolean(String(mapped.reportDate || "").trim());

    if (!hasMeaningfulData || (!hasPerson && !hasDate)) continue;
    if (!hasPerson) {
      mapped[primaryPersonKey] = "Team";
    }
    if (!hasDate) {
      mapped.reportDate = new Date().toISOString().slice(0, 10);
    }

    rows.push(mapped);
  }

  return { headers, rows };
}

export function normalizeSalesKpiRow(raw: Record<string, any>): SalesKpiRowInput {
  const targetAmount = parseNumericValue(raw.targetAmount);
  const amountReceived = parseNumericValue(raw.amountReceived);
  const rawPending = raw.pendingTarget !== undefined && raw.pendingTarget !== "" ? parseNumericValue(raw.pendingTarget) : NaN;
  const pendingTarget =
    Number.isFinite(rawPending) && (rawPending > 0 || amountReceived >= targetAmount)
      ? rawPending
      : Math.max(0, targetAmount - amountReceived);

  return {
    reportDate: normalizeReportDate(raw.reportDate),
    salesPerson: String(raw.salesPerson || "Team").trim() || "Team",
    newLeads: Math.round(parseNumericValue(raw.newLeads)),
    newCalls: Math.round(parseNumericValue(raw.newCalls)),
    followUps: Math.round(parseNumericValue(raw.followUps)),
    vm: Math.round(parseNumericValue(raw.vm)),
    connect: Math.round(parseNumericValue(raw.connect)),
    callDurationMin: parseNumericValue(raw.callDurationMin),
    pipeline: Math.round(parseNumericValue(raw.pipeline)),
    closings: Math.round(parseNumericValue(raw.closings)),
    targetAmount,
    amountReceived,
    pendingTarget,
    remarks: String(raw.remarks || "").trim(),
  };
}

export function normalizeBdeKpiRow(raw: Record<string, any>): BdeKpiRowInput {
  const newLeads = Math.round(parseNumericValue(raw.newLeads));
  const hotLeads = Math.round(parseNumericValue(raw.hotLeads));
  const coldLeads = Math.round(parseNumericValue(raw.coldLeads));
  const rawTotal = Math.round(parseNumericValue(raw.totalLeads));
  const totalLeads = rawTotal > 0 ? rawTotal : newLeads + hotLeads + coldLeads;
  const target = Math.round(parseNumericValue(raw.target));
  const completeTarget = Math.round(parseNumericValue(raw.completeTarget));
  const rawPending = Math.round(parseNumericValue(raw.pendingTarget));
  const pendingTarget = rawPending > 0 ? rawPending : Math.max(0, target - completeTarget);

  return {
    reportDate: normalizeReportDate(raw.reportDate),
    leadPerson: String(raw.leadPerson || "Team").trim() || "Team",
    newLeads,
    hotLeads,
    coldLeads,
    totalLeads,
    target,
    pendingTarget,
    completeTarget,
    remarks: String(raw.remarks || "").trim(),
  };
}

export function parseKpiCsv(csvText: string, type: "sales_kpi" | "bde_kpi") {
  const matrix = parseCSV(csvText);
  const schema = type === "sales_kpi" ? SALES_KPI_SCHEMA : BDE_KPI_SCHEMA;
  const extracted = extractTypedRows(matrix, schema);
  if (type === "sales_kpi") {
    return {
      headers: extracted.headers,
      salesRows: extracted.rows.map(normalizeSalesKpiRow),
      bdeRows: [] as BdeKpiRowInput[],
    };
  }
  return {
    headers: extracted.headers,
    salesRows: [] as SalesKpiRowInput[],
    bdeRows: extracted.rows.map(normalizeBdeKpiRow),
  };
}

/**
 * Parses an Excel (.xlsx/.xls) workbook and automatically extracts BOTH
 * Sales ("Daily Report") and BDE ("BDE") KPI sheets if present.
 */
export function parseKpiWorkbookBuffer(buffer: ArrayBuffer): {
  sheetNames: string[];
  salesSheetName: string | null;
  bdeSheetName: string | null;
  salesRows: SalesKpiRowInput[];
  bdeRows: BdeKpiRowInput[];
} {
  const wb = XLSX.read(buffer, { type: "array", cellDates: true });
  let salesSheetName: string | null = null;
  let bdeSheetName: string | null = null;
  let salesRows: SalesKpiRowInput[] = [];
  let bdeRows: BdeKpiRowInput[] = [];

  for (const sheetName of wb.SheetNames) {
    const lower = sheetName.toLowerCase();
    // Skip dashboard summary tabs so we only ingest raw report rows
    if (lower.includes("dashboard")) continue;

    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rawMatrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: "", raw: false });
    const matrix: string[][] = rawMatrix.map((r) => (r || []).map((c) => String(c ?? "").trim()));

    const salesProbe = locateHeaderRow(matrix, SALES_KPI_SCHEMA);
    const bdeProbe = locateHeaderRow(matrix, BDE_KPI_SCHEMA);

    if (
      salesProbe.columnMapping.size >= 4 &&
      (lower.includes("daily") || lower.includes("sales") || salesProbe.columnMapping.size > bdeProbe.columnMapping.size)
    ) {
      const extracted = extractTypedRows(matrix, SALES_KPI_SCHEMA);
      if (extracted.rows.length > 0) {
        salesSheetName = sheetName;
        salesRows = extracted.rows.map(normalizeSalesKpiRow);
        continue;
      }
    }

    if (bdeProbe.columnMapping.size >= 4) {
      const extracted = extractTypedRows(matrix, BDE_KPI_SCHEMA);
      if (extracted.rows.length > 0) {
        bdeSheetName = sheetName;
        bdeRows = extracted.rows.map(normalizeBdeKpiRow);
      }
    }
  }

  return {
    sheetNames: wb.SheetNames,
    salesSheetName,
    bdeSheetName,
    salesRows,
    bdeRows,
  };
}
