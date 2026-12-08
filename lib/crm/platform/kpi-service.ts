import crypto from "node:crypto";
import { DEFAULT_ORG_ID, ensureCrmSchema, query, withTransaction } from "@/lib/crm/db";
import { recordImportLog } from "@/lib/crm/bulk-import";
import {
  normalizeBdeKpiRow,
  normalizeSalesKpiRow,
  type BdeKpiRowInput,
  type SalesKpiRowInput,
} from "@/lib/crm/platform/sheet-parser";

export interface SalesKpiRecord extends SalesKpiRowInput {
  id: string;
  sourceName: string;
  createdAt: string;
  updatedAt: string;
}

export interface BdeKpiRecord extends BdeKpiRowInput {
  id: string;
  sourceName: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesDashboardSummary {
  totalLeads: number;
  totalNewCalls: number;
  totalFollowUps: number;
  totalVm: number;
  totalConnect: number;
  totalCallDurationMin: number;
  totalPipeline: number;
  totalClosings: number;
  targetAmount: number;
  amountReceived: number;
  pendingTarget: number;
  rowCount: number;
}

export interface BdeDashboardSummary {
  totalLeads: number;
  newLeads: number;
  hotLeads: number;
  coldLeads: number;
  target: number;
  pendingTarget: number;
  completeTarget: number;
  rowCount: number;
}

export async function listSalesKpi(filters?: {
  from?: string;
  to?: string;
  person?: string;
}): Promise<SalesKpiRecord[]> {
  await ensureCrmSchema();
  let sql = `SELECT * FROM "CrmSalesKpi" WHERE "organizationId" = $1`;
  const params: any[] = [DEFAULT_ORG_ID];

  if (filters?.from) {
    params.push(filters.from);
    sql += ` AND "reportDate" >= $${params.length}`;
  }
  if (filters?.to) {
    params.push(filters.to);
    sql += ` AND "reportDate" <= $${params.length}`;
  }
  if (filters?.person && filters.person !== "All") {
    params.push(filters.person);
    sql += ` AND "salesPerson" = $${params.length}`;
  }

  sql += ` ORDER BY "reportDate" DESC, "updatedAt" DESC`;
  return query<SalesKpiRecord>(sql, params);
}

export async function listBdeKpi(filters?: {
  from?: string;
  to?: string;
  person?: string;
}): Promise<BdeKpiRecord[]> {
  await ensureCrmSchema();
  let sql = `SELECT * FROM "CrmBdeKpi" WHERE "organizationId" = $1`;
  const params: any[] = [DEFAULT_ORG_ID];

  if (filters?.from) {
    params.push(filters.from);
    sql += ` AND "reportDate" >= $${params.length}`;
  }
  if (filters?.to) {
    params.push(filters.to);
    sql += ` AND "reportDate" <= $${params.length}`;
  }
  if (filters?.person && filters.person !== "All") {
    params.push(filters.person);
    sql += ` AND "leadPerson" = $${params.length}`;
  }

  sql += ` ORDER BY "reportDate" DESC, "updatedAt" DESC`;
  return query<BdeKpiRecord>(sql, params);
}

export function summarizeSalesKpi(rows: SalesKpiRecord[]): SalesDashboardSummary {
  return rows.reduce<SalesDashboardSummary>(
    (acc, r) => {
      acc.totalLeads += Number(r.newLeads) || 0;
      acc.totalNewCalls += Number(r.newCalls) || 0;
      acc.totalFollowUps += Number(r.followUps) || 0;
      acc.totalVm += Number(r.vm) || 0;
      acc.totalConnect += Number(r.connect) || 0;
      acc.totalCallDurationMin += Number(r.callDurationMin) || 0;
      acc.totalPipeline += Number(r.pipeline) || 0;
      acc.totalClosings += Number(r.closings) || 0;
      acc.targetAmount += Number(r.targetAmount) || 0;
      acc.amountReceived += Number(r.amountReceived) || 0;
      acc.pendingTarget += Number(r.pendingTarget) || 0;
      acc.rowCount += 1;
      return acc;
    },
    {
      totalLeads: 0,
      totalNewCalls: 0,
      totalFollowUps: 0,
      totalVm: 0,
      totalConnect: 0,
      totalCallDurationMin: 0,
      totalPipeline: 0,
      totalClosings: 0,
      targetAmount: 0,
      amountReceived: 0,
      pendingTarget: 0,
      rowCount: 0,
    }
  );
}

export function summarizeBdeKpi(rows: BdeKpiRecord[]): BdeDashboardSummary {
  return rows.reduce<BdeDashboardSummary>(
    (acc, r) => {
      acc.totalLeads += Number(r.totalLeads) || 0;
      acc.newLeads += Number(r.newLeads) || 0;
      acc.hotLeads += Number(r.hotLeads) || 0;
      acc.coldLeads += Number(r.coldLeads) || 0;
      acc.target += Number(r.target) || 0;
      acc.pendingTarget += Number(r.pendingTarget) || 0;
      acc.completeTarget += Number(r.completeTarget) || 0;
      acc.rowCount += 1;
      return acc;
    },
    {
      totalLeads: 0,
      newLeads: 0,
      hotLeads: 0,
      coldLeads: 0,
      target: 0,
      pendingTarget: 0,
      completeTarget: 0,
      rowCount: 0,
    }
  );
}

export async function upsertSalesKpiRows(params: {
  rows: Record<string, any>[];
  sourceName: string;
  actor: string;
  actionType?: string;
}): Promise<{ upsertedCount: number }> {
  await ensureCrmSchema();
  const normalized = params.rows.map(normalizeSalesKpiRow);
  if (normalized.length === 0) return { upsertedCount: 0 };

  await withTransaction(async (client) => {
    for (const r of normalized) {
      const id = `skpi_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      await client.query(
        `
        INSERT INTO "CrmSalesKpi" (
          "id", "organizationId", "reportDate", "salesPerson", "newLeads", "newCalls",
          "followUps", "vm", "connect", "callDurationMin", "pipeline", "closings",
          "targetAmount", "amountReceived", "pendingTarget", "remarks", "sourceName"
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
        ON CONFLICT ("organizationId", "reportDate", "salesPerson") DO UPDATE SET
          "newLeads" = EXCLUDED."newLeads",
          "newCalls" = EXCLUDED."newCalls",
          "followUps" = EXCLUDED."followUps",
          "vm" = EXCLUDED."vm",
          "connect" = EXCLUDED."connect",
          "callDurationMin" = EXCLUDED."callDurationMin",
          "pipeline" = EXCLUDED."pipeline",
          "closings" = EXCLUDED."closings",
          "targetAmount" = EXCLUDED."targetAmount",
          "amountReceived" = EXCLUDED."amountReceived",
          "pendingTarget" = EXCLUDED."pendingTarget",
          "remarks" = EXCLUDED."remarks",
          "sourceName" = EXCLUDED."sourceName",
          "updatedAt" = CURRENT_TIMESTAMP
        `,
        [
          id,
          DEFAULT_ORG_ID,
          r.reportDate,
          r.salesPerson,
          r.newLeads,
          r.newCalls,
          r.followUps,
          r.vm,
          r.connect,
          r.callDurationMin,
          r.pipeline,
          r.closings,
          r.targetAmount,
          r.amountReceived,
          r.pendingTarget,
          r.remarks,
          params.sourceName,
        ]
      );
    }

    await recordImportLog(client, {
      actionType: params.actionType || "KPI Sync",
      targetType: "Sales KPI",
      sourceName: params.sourceName,
      addedCount: normalized.length,
      updatedCount: 0,
      skippedCount: 0,
      actor: params.actor,
      details: `Upserted ${normalized.length} Sales Daily Report row(s)`,
    });
  });

  return { upsertedCount: normalized.length };
}

export async function upsertBdeKpiRows(params: {
  rows: Record<string, any>[];
  sourceName: string;
  actor: string;
  actionType?: string;
}): Promise<{ upsertedCount: number }> {
  await ensureCrmSchema();
  const normalized = params.rows.map(normalizeBdeKpiRow);
  if (normalized.length === 0) return { upsertedCount: 0 };

  await withTransaction(async (client) => {
    for (const r of normalized) {
      const id = `bkpi_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      await client.query(
        `
        INSERT INTO "CrmBdeKpi" (
          "id", "organizationId", "reportDate", "leadPerson", "newLeads", "hotLeads",
          "coldLeads", "totalLeads", "target", "pendingTarget", "completeTarget",
          "remarks", "sourceName"
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        ON CONFLICT ("organizationId", "reportDate", "leadPerson") DO UPDATE SET
          "newLeads" = EXCLUDED."newLeads",
          "hotLeads" = EXCLUDED."hotLeads",
          "coldLeads" = EXCLUDED."coldLeads",
          "totalLeads" = EXCLUDED."totalLeads",
          "target" = EXCLUDED."target",
          "pendingTarget" = EXCLUDED."pendingTarget",
          "completeTarget" = EXCLUDED."completeTarget",
          "remarks" = EXCLUDED."remarks",
          "sourceName" = EXCLUDED."sourceName",
          "updatedAt" = CURRENT_TIMESTAMP
        `,
        [
          id,
          DEFAULT_ORG_ID,
          r.reportDate,
          r.leadPerson,
          r.newLeads,
          r.hotLeads,
          r.coldLeads,
          r.totalLeads,
          r.target,
          r.pendingTarget,
          r.completeTarget,
          r.remarks,
          params.sourceName,
        ]
      );
    }

    await recordImportLog(client, {
      actionType: params.actionType || "KPI Sync",
      targetType: "BDE KPI",
      sourceName: params.sourceName,
      addedCount: normalized.length,
      updatedCount: 0,
      skippedCount: 0,
      actor: params.actor,
      details: `Upserted ${normalized.length} BDE Daily Report row(s)`,
    });
  });

  return { upsertedCount: normalized.length };
}
