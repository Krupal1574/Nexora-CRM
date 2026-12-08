export type DatasetFieldType = "text" | "number" | "currency" | "date";

export interface DatasetFieldSchema {
  key: string;
  label: string;
  type: DatasetFieldType;
  aliases: string[];
  required?: boolean;
  defaultValue?: string | number;
}

export interface KpiMetricSchema {
  key: string;
  label: string;
  sourceField: string;
  format: "number" | "currency";
  accent?: "or" | "bl" | "ok" | "bad";
}

export interface SheetDatasetSchema {
  key: "sales_kpi" | "bde_kpi" | "leads" | "candidates";
  label: string;
  defaultTabName: string;
  tableName: string;
  description: string;
  compositeUniqueKeys: string[];
  fields: DatasetFieldSchema[];
  kpis: KpiMetricSchema[];
}

export const SALES_KPI_SCHEMA: SheetDatasetSchema = {
  key: "sales_kpi",
  label: "Sales Daily Report",
  defaultTabName: "Daily Report",
  tableName: "CrmSalesKpi",
  description: "Daily outbound sales calls, follow-ups, pipeline, closings, and revenue targets.",
  compositeUniqueKeys: ["reportDate", "salesPerson"],
  fields: [
    {
      key: "reportDate",
      label: "Date",
      type: "date",
      required: true,
      aliases: ["date", "report date", "day", "created", "created date"],
    },
    {
      key: "salesPerson",
      label: "Sales Person",
      type: "text",
      required: true,
      aliases: ["sales person", "salesperson", "sales rep", "owner", "rep", "agent", "name"],
    },
    {
      key: "newLeads",
      label: "New Leads",
      type: "number",
      defaultValue: 0,
      aliases: ["new leads", "leads", "total leads"],
    },
    {
      key: "newCalls",
      label: "New Calls",
      type: "number",
      defaultValue: 0,
      aliases: ["new calls", "calls", "total new calls", "dials"],
    },
    {
      key: "followUps",
      label: "Follow-ups",
      type: "number",
      defaultValue: 0,
      aliases: ["follow-ups", "follow ups", "followups", "total follow-ups"],
    },
    {
      key: "vm",
      label: "VM",
      type: "number",
      defaultValue: 0,
      aliases: ["vm", "voicemail", "voicemails", "total vm"],
    },
    {
      key: "connect",
      label: "Connect",
      type: "number",
      defaultValue: 0,
      aliases: ["connect", "connects", "connected", "total connect"],
    },
    {
      key: "callDurationMin",
      label: "Call Duration (Min)",
      type: "number",
      defaultValue: 0,
      aliases: ["call duration (min)", "call duration", "duration", "minutes", "talk time"],
    },
    {
      key: "pipeline",
      label: "Pipeline",
      type: "number",
      defaultValue: 0,
      aliases: ["pipeline", "total pipeline", "in pipeline"],
    },
    {
      key: "closings",
      label: "Closings",
      type: "number",
      defaultValue: 0,
      aliases: ["closings", "closing", "closed", "total closings", "enrollments"],
    },
    {
      key: "targetAmount",
      label: "Target Amount ($)",
      type: "currency",
      defaultValue: 0,
      aliases: ["target amount ($)", "target amount", "target $", "revenue target"],
    },
    {
      key: "amountReceived",
      label: "Amount Received ($)",
      type: "currency",
      defaultValue: 0,
      aliases: ["amount received ($)", "amount received", "received", "revenue received", "collected"],
    },
    {
      key: "pendingTarget",
      label: "Pending Target ($)",
      type: "currency",
      defaultValue: 0,
      aliases: ["pending target ($)", "pending target", "pending amount", "balance"],
    },
    {
      key: "remarks",
      label: "Remarks",
      type: "text",
      defaultValue: "",
      aliases: ["remarks", "remark", "notes", "comment", "comments"],
    },
  ],
  kpis: [
    { key: "totalLeads", label: "Total Leads", sourceField: "newLeads", format: "number", accent: "bl" },
    { key: "totalNewCalls", label: "Total New Calls", sourceField: "newCalls", format: "number", accent: "or" },
    { key: "totalFollowUps", label: "Total Follow-ups", sourceField: "followUps", format: "number", accent: "bl" },
    { key: "totalVm", label: "Total VM", sourceField: "vm", format: "number", accent: "or" },
    { key: "totalConnect", label: "Total Connect", sourceField: "connect", format: "number", accent: "ok" },
    { key: "totalPipeline", label: "Total Pipeline", sourceField: "pipeline", format: "number", accent: "bl" },
    { key: "totalClosings", label: "Total Closings", sourceField: "closings", format: "number", accent: "ok" },
    { key: "targetAmount", label: "Target Amount", sourceField: "targetAmount", format: "currency", accent: "bl" },
    { key: "amountReceived", label: "Amount Received", sourceField: "amountReceived", format: "currency", accent: "ok" },
    { key: "pendingTarget", label: "Pending Target", sourceField: "pendingTarget", format: "currency", accent: "bad" },
  ],
};

export const BDE_KPI_SCHEMA: SheetDatasetSchema = {
  key: "bde_kpi",
  label: "BDE Department Report",
  defaultTabName: "BDE",
  tableName: "CrmBdeKpi",
  description: "Daily BDE lead sourcing breakdown across New, Hot, Cold leads, and targets.",
  compositeUniqueKeys: ["reportDate", "leadPerson"],
  fields: [
    {
      key: "reportDate",
      label: "Date",
      type: "date",
      required: true,
      aliases: ["date", "report date", "day"],
    },
    {
      key: "leadPerson",
      label: "Lead Person Name",
      type: "text",
      required: true,
      aliases: ["lead person name", "lead person", "bde", "bde name", "sourcer", "name"],
    },
    {
      key: "newLeads",
      label: "New Leads",
      type: "number",
      defaultValue: 0,
      aliases: ["new leads", "new"],
    },
    {
      key: "hotLeads",
      label: "Hot Leads",
      type: "number",
      defaultValue: 0,
      aliases: ["hot leads", "total hot leads", "hot"],
    },
    {
      key: "coldLeads",
      label: "Cold Leads",
      type: "number",
      defaultValue: 0,
      aliases: ["cold leads", "total cold leads", "cold"],
    },
    {
      key: "totalLeads",
      label: "Total Leads",
      type: "number",
      defaultValue: 0,
      aliases: ["total leads", "total"],
    },
    {
      key: "target",
      label: "Target",
      type: "number",
      defaultValue: 0,
      aliases: ["target", "daily target"],
    },
    {
      key: "pendingTarget",
      label: "Pending Target",
      type: "number",
      defaultValue: 0,
      aliases: ["pending target", "pending"],
    },
    {
      key: "completeTarget",
      label: "Complete Target",
      type: "number",
      defaultValue: 0,
      aliases: ["complete target", "completed target", "complete", "completed"],
    },
    {
      key: "remarks",
      label: "Remarks",
      type: "text",
      defaultValue: "",
      aliases: ["remarks", "remark", "notes"],
    },
  ],
  kpis: [
    { key: "totalLeads", label: "Total Leads", sourceField: "totalLeads", format: "number", accent: "bl" },
    { key: "newLeads", label: "New Leads", sourceField: "newLeads", format: "number", accent: "or" },
    { key: "hotLeads", label: "Total Hot Leads", sourceField: "hotLeads", format: "number", accent: "or" },
    { key: "coldLeads", label: "Total Cold Leads", sourceField: "coldLeads", format: "number", accent: "bl" },
    { key: "target", label: "Target", sourceField: "target", format: "number", accent: "bl" },
    { key: "pendingTarget", label: "Pending Target", sourceField: "pendingTarget", format: "number", accent: "bad" },
    { key: "completeTarget", label: "Complete Target", sourceField: "completeTarget", format: "number", accent: "ok" },
  ],
};

export const SHEET_REGISTRY: Record<"sales_kpi" | "bde_kpi", SheetDatasetSchema> = {
  sales_kpi: SALES_KPI_SCHEMA,
  bde_kpi: BDE_KPI_SCHEMA,
};

export type KpiTargetType = keyof typeof SHEET_REGISTRY;
export type SyncTargetType = "leads" | "candidates" | KpiTargetType;

export function isKpiTargetType(val: unknown): val is KpiTargetType {
  return val === "sales_kpi" || val === "bde_kpi";
}
