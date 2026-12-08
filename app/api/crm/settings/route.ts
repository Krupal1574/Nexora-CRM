import { NextRequest, NextResponse } from "next/server";
import { getVerifiedActiveSession } from "@/lib/crm/auth-server";
import { DEFAULT_ORG_ID, ensureCrmSchema, query } from "@/lib/crm/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    await ensureCrmSchema();
    await query(
      `INSERT INTO "CrmWorkspaceSetting" ("organizationId")
       VALUES ($1)
       ON CONFLICT ("organizationId") DO NOTHING`,
      [DEFAULT_ORG_ID]
    );

    const rows = await query(
      `SELECT * FROM "CrmWorkspaceSetting" WHERE "organizationId" = $1 LIMIT 1`,
      [DEFAULT_ORG_ID]
    );

    return NextResponse.json({ success: true, settings: rows[0] });
  } catch (err: any) {
    console.error("GET /api/crm/settings error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load workspace settings." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if (session.role !== "Owner / Admin") {
      return NextResponse.json(
        { success: false, error: "Only Owner / Admin users can modify workspace settings." },
        { status: 403 }
      );
    }

    await ensureCrmSchema();
    const body = await req.json();

    const workspaceName = String(body.workspaceName || "Nexora Recruitment").trim() || "Nexora Recruitment";
    const timezone = String(body.timezone || "Asia/Kolkata (IST)").trim();
    const alertEmail = String(body.alertEmail || "support@nexorastaffingllp.com").trim();
    const emailNotificationsEnabled = body.emailNotificationsEnabled !== false;
    const calendarSyncEnabled = body.calendarSyncEnabled !== false;
    const resumeParserEnabled = body.resumeParserEnabled !== false;

    const updated = await query(
      `INSERT INTO "CrmWorkspaceSetting" (
         "organizationId", "workspaceName", "timezone", "alertEmail",
         "emailNotificationsEnabled", "calendarSyncEnabled", "resumeParserEnabled",
         "updatedBy", "updatedAt"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP)
       ON CONFLICT ("organizationId") DO UPDATE SET
         "workspaceName" = EXCLUDED."workspaceName",
         "timezone" = EXCLUDED."timezone",
         "alertEmail" = EXCLUDED."alertEmail",
         "emailNotificationsEnabled" = EXCLUDED."emailNotificationsEnabled",
         "calendarSyncEnabled" = EXCLUDED."calendarSyncEnabled",
         "resumeParserEnabled" = EXCLUDED."resumeParserEnabled",
         "updatedBy" = EXCLUDED."updatedBy",
         "updatedAt" = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        DEFAULT_ORG_ID,
        workspaceName,
        timezone,
        alertEmail,
        emailNotificationsEnabled,
        calendarSyncEnabled,
        resumeParserEnabled,
        session.name,
      ]
    );

    return NextResponse.json({ success: true, settings: updated[0] });
  } catch (err: any) {
    console.error("PATCH /api/crm/settings error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to save workspace settings." },
      { status: 500 }
    );
  }
}
