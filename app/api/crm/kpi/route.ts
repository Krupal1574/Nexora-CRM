import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getVerifiedActiveSession } from "@/lib/crm/auth-server";
import { DEFAULT_ORG_ID, ensureCrmSchema, query } from "@/lib/crm/db";
import { fetchGoogleSheetCsv, parseGoogleSheetUrl } from "@/lib/crm/google-sheets";
import { sendSecurityAlert } from "@/lib/crm/mailer";
import { parseKpiCsv } from "@/lib/crm/platform/sheet-parser";
import { isKpiTargetType, SHEET_REGISTRY, type KpiTargetType } from "@/lib/crm/platform/sheet-registry";
import {
  listBdeKpi,
  listSalesKpi,
  summarizeBdeKpi,
  summarizeSalesKpi,
  upsertBdeKpiRows,
  upsertSalesKpiRows,
} from "@/lib/crm/platform/kpi-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    await ensureCrmSchema();
    const { searchParams } = new URL(req.url);
    const from = searchParams.get("from") || undefined;
    const to = searchParams.get("to") || undefined;
    const person = searchParams.get("person") || undefined;

    const [salesRows, bdeRows, sheetSources] = await Promise.all([
      listSalesKpi({ from, to, person }),
      listBdeKpi({ from, to, person }),
      query(
        `SELECT * FROM "CrmSheetSource"
         WHERE "organizationId" = $1 AND "targetType" IN ('sales_kpi', 'bde_kpi')
         ORDER BY "updatedAt" DESC`,
        [DEFAULT_ORG_ID]
      ),
    ]);

    return NextResponse.json({
      success: true,
      salesRows,
      bdeRows,
      salesSummary: summarizeSalesKpi(salesRows),
      bdeSummary: summarizeBdeKpi(bdeRows),
      sheetSources,
      registry: SHEET_REGISTRY,
    });
  } catch (err: any) {
    console.error("GET /api/crm/kpi error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load KPI data." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    await ensureCrmSchema();
    const body = await req.json();
    const action = String(body.action || "");
    const ipAddress = req.headers.get("x-forwarded-for") || "";
    const userAgent = req.headers.get("user-agent") || "";

    if (action === "upsert_sales") {
      const res = await upsertSalesKpiRows({
        rows: [body.row || body],
        sourceName: body.sourceName || "Manual Entry",
        actor: session.name,
        actionType: "KPI Manual Entry",
      });
      return NextResponse.json({ success: true, ...res }, { status: 201 });
    }

    if (action === "upsert_bde") {
      const res = await upsertBdeKpiRows({
        rows: [body.row || body],
        sourceName: body.sourceName || "Manual Entry",
        actor: session.name,
        actionType: "KPI Manual Entry",
      });
      return NextResponse.json({ success: true, ...res }, { status: 201 });
    }

    if (action === "bulk_import") {
      const salesRows = Array.isArray(body.salesRows) ? body.salesRows : [];
      const bdeRows = Array.isArray(body.bdeRows) ? body.bdeRows : [];
      const sourceName = String(body.sourceName || "KPI Workbook Upload");

      if (salesRows.length === 0 && bdeRows.length === 0) {
        return NextResponse.json(
          { success: false, error: "No Sales or BDE KPI rows provided." },
          { status: 400 }
        );
      }

      const [salesRes, bdeRes] = await Promise.all([
        salesRows.length > 0
          ? upsertSalesKpiRows({ rows: salesRows, sourceName, actor: session.name, actionType: "KPI Import" })
          : Promise.resolve({ upsertedCount: 0 }),
        bdeRows.length > 0
          ? upsertBdeKpiRows({ rows: bdeRows, sourceName, actor: session.name, actionType: "KPI Import" })
          : Promise.resolve({ upsertedCount: 0 }),
      ]);

      await sendSecurityAlert({
        eventType: "IMPORT",
        severity: "warning",
        actorEmail: session.email,
        actorName: session.name,
        pagePath: "/kpi",
        ipAddress,
        userAgent,
        details: `Imported KPI data from "${sourceName}": ${salesRes.upsertedCount} Sales row(s), ${bdeRes.upsertedCount} BDE row(s).`,
      });

      return NextResponse.json(
        {
          success: true,
          salesUpserted: salesRes.upsertedCount,
          bdeUpserted: bdeRes.upsertedCount,
        },
        { status: 201 }
      );
    }

    if (action === "sync_sheet") {
      const sourceId = body.sourceId ? String(body.sourceId) : "";
      let sheetUrl = String(body.sheetUrl || "").trim();
      let sheetName = String(body.sheetName || "").trim();
      let sourceName = String(body.name || "").trim();
      let targetType: KpiTargetType = isKpiTargetType(body.targetType) ? body.targetType : "sales_kpi";

      if (sourceId && !sheetUrl) {
        const saved = await query<any>(
          `SELECT * FROM "CrmSheetSource" WHERE "id" = $1 AND "organizationId" = $2`,
          [sourceId, DEFAULT_ORG_ID]
        );
        if (saved.length === 0) {
          return NextResponse.json({ success: false, error: "Saved KPI Google Sheet not found." }, { status: 404 });
        }
        sheetUrl = saved[0].sheetUrl;
        sheetName = sheetName || saved[0].sheetName || "";
        sourceName = sourceName || saved[0].name;
        if (isKpiTargetType(saved[0].targetType)) {
          targetType = saved[0].targetType;
        }
      }

      if (!sheetName) {
        sheetName = SHEET_REGISTRY[targetType].defaultTabName;
      }

      const ref = parseGoogleSheetUrl(sheetUrl, sheetName);
      const fetched = await fetchGoogleSheetCsv(sheetUrl, sheetName);
      const parsed = parseKpiCsv(fetched.csvText, targetType);
      const rowsToSync = targetType === "sales_kpi" ? parsed.salesRows : parsed.bdeRows;

      if (rowsToSync.length === 0) {
        return NextResponse.json(
          {
            success: false,
            error: `No valid ${SHEET_REGISTRY[targetType].label} rows detected in tab "${sheetName}". Verify the sheet headers and sharing settings.`,
          },
          { status: 400 }
        );
      }

      const effectiveName =
        sourceName || fetched.sheetTitle || `${SHEET_REGISTRY[targetType].label} (${ref.spreadsheetId.slice(0, 6)}…)`;

      const upsertRes =
        targetType === "sales_kpi"
          ? await upsertSalesKpiRows({
              rows: rowsToSync,
              sourceName: effectiveName,
              actor: session.name,
              actionType: "KPI Google Sheet Sync",
            })
          : await upsertBdeKpiRows({
              rows: rowsToSync,
              sourceName: effectiveName,
              actor: session.name,
              actionType: "KPI Google Sheet Sync",
            });

      const id = sourceId || `gsheet_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const summaryText = `Synced ${upsertRes.upsertedCount} ${SHEET_REGISTRY[targetType].label} row(s)`;

      const savedSourceRows = await query(
        `
        INSERT INTO "CrmSheetSource" (
          "id", "organizationId", "name", "sheetUrl", "spreadsheetId", "gid", "sheetName",
          "targetType", "duplicateMode", "lastSyncedAt", "lastSyncCount", "lastSyncStatus",
          "lastSyncSummary", "createdBy"
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'update', CURRENT_TIMESTAMP, $9, 'synced', $10, $11)
        ON CONFLICT ("id") DO UPDATE SET
          "name" = EXCLUDED."name",
          "sheetUrl" = EXCLUDED."sheetUrl",
          "spreadsheetId" = EXCLUDED."spreadsheetId",
          "gid" = EXCLUDED."gid",
          "sheetName" = EXCLUDED."sheetName",
          "targetType" = EXCLUDED."targetType",
          "lastSyncedAt" = CURRENT_TIMESTAMP,
          "lastSyncCount" = EXCLUDED."lastSyncCount",
          "lastSyncStatus" = 'synced',
          "lastSyncSummary" = EXCLUDED."lastSyncSummary",
          "updatedAt" = CURRENT_TIMESTAMP
        RETURNING *
        `,
        [
          id,
          DEFAULT_ORG_ID,
          effectiveName,
          sheetUrl,
          fetched.spreadsheetId,
          fetched.gid,
          sheetName,
          targetType,
          upsertRes.upsertedCount,
          summaryText,
          session.name,
        ]
      );

      await sendSecurityAlert({
        eventType: "GOOGLE_SHEET_SYNC",
        severity: "warning",
        actorEmail: session.email,
        actorName: session.name,
        pagePath: "/kpi",
        ipAddress,
        userAgent,
        details: `Synced ${SHEET_REGISTRY[targetType].label} from Google Sheet "${effectiveName}" (tab: ${sheetName}): ${upsertRes.upsertedCount} row(s).`,
      });

      return NextResponse.json({
        success: true,
        targetType,
        upsertedCount: upsertRes.upsertedCount,
        source: savedSourceRows[0] || null,
      });
    }

    return NextResponse.json({ success: false, error: "Unsupported KPI action." }, { status: 400 });
  } catch (err: any) {
    console.error("POST /api/crm/kpi error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "KPI operation failed." },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    await ensureCrmSchema();
    const { searchParams } = new URL(req.url);
    const type = searchParams.get("type");
    const id = searchParams.get("id");

    if (!id || (type !== "sales" && type !== "bde")) {
      return NextResponse.json({ success: false, error: "Valid type (sales|bde) and id are required." }, { status: 400 });
    }

    const table = type === "sales" ? "CrmSalesKpi" : "CrmBdeKpi";
    await query(
      `DELETE FROM "${table}" WHERE "id" = $1 AND "organizationId" = $2`,
      [id, DEFAULT_ORG_ID]
    );

    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to delete KPI row." },
      { status: 500 }
    );
  }
}
