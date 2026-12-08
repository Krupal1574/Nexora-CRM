import { NextResponse } from "next/server";
import { DEFAULT_ORG_ID, ensureCrmSchema, query } from "@/lib/crm/db";
import { SECURITY_ALERT_RECIPIENTS } from "@/lib/crm/mailer";
import { getLeadsWorkspaceStatus } from "@/lib/leads/workspace";

export const dynamic = "force-dynamic";

/**
 * Non-sensitive database readiness, integration status, and live record counts for the CRM workspace.
 */
export async function GET() {
  const startedAt = Date.now();
  try {
    await ensureCrmSchema();
    const rows = await query<{
      leads: number;
      candidates: number;
      clients: number;
      jobs: number;
      tasks: number;
      notes: number;
      sheet_sources: number;
      emails_sent: number;
      sales_kpi: number;
      bde_kpi: number;
    }>(
      `
      SELECT
        (SELECT COUNT(*)::int FROM "CrmLead" WHERE "organizationId" = $1) AS leads,
        (SELECT COUNT(*)::int FROM "CrmCandidate" WHERE "organizationId" = $1) AS candidates,
        (SELECT COUNT(*)::int FROM "CrmClient" WHERE "organizationId" = $1) AS clients,
        (SELECT COUNT(*)::int FROM "CrmJob" WHERE "organizationId" = $1) AS jobs,
        (SELECT COUNT(*)::int FROM "CrmTask" WHERE "organizationId" = $1) AS tasks,
        (SELECT COUNT(*)::int FROM "CrmNote" WHERE "organizationId" = $1) AS notes,
        (SELECT COUNT(*)::int FROM "CrmSheetSource" WHERE "organizationId" = $1) AS sheet_sources,
        (SELECT COUNT(*)::int FROM "CrmSecurityEvent" WHERE "organizationId" = $1 AND "emailSent" = TRUE) AS emails_sent,
        (SELECT COUNT(*)::int FROM "CrmSalesKpi" WHERE "organizationId" = $1) AS sales_kpi,
        (SELECT COUNT(*)::int FROM "CrmBdeKpi" WHERE "organizationId" = $1) AS bde_kpi
      `,
      [DEFAULT_ORG_ID]
    );

    const counts = rows[0] || {
      leads: 0,
      candidates: 0,
      clients: 0,
      jobs: 0,
      tasks: 0,
      notes: 0,
      sheet_sources: 0,
      emails_sent: 0,
      sales_kpi: 0,
      bde_kpi: 0,
    };

    const hasResend = Boolean(process.env.RESEND_API_KEY);
    const hasSmtp = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
    const hasGemini = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY);
    const hasGroq = Boolean(process.env.GROQ_API_KEY);

    return NextResponse.json({
      service: "nexora-crm",
      connected: true,
      provider: "PostgreSQL (Neon)",
      latencyMs: Date.now() - startedAt,
      counts,
      integrations: {
        database: {
          enabled: true,
          provider: "PostgreSQL (Neon)",
        },
        googleSheets: {
          enabled: true,
          savedSources: counts.sheet_sources,
          hasApiKey: Boolean(process.env.GOOGLE_SHEETS_API_KEY),
        },
        email: {
          enabled: hasResend || hasSmtp,
          provider: hasResend ? "Resend API" : hasSmtp ? "SMTP" : "Not configured",
          recipientCount: SECURITY_ALERT_RECIPIENTS.length,
          sentCount: counts.emails_sent,
        },
        calendar: {
          enabled: true,
          provider: "iCalendar (.ics) & Google Calendar",
          scheduledTasks: counts.tasks,
        },
        resumeParsing: {
          enabled: hasGemini || hasGroq,
          provider: hasGemini ? "Gemini AI + Regex" : hasGroq ? "Groq AI + Regex" : "Regex Extractor",
        },
      },
      crm: getLeadsWorkspaceStatus(),
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        service: "nexora-crm",
        connected: false,
        provider: "PostgreSQL (Neon)",
        error: err?.message || "Database unavailable",
        crm: {
          state: "error",
          title: "Database connection failed",
          detail: err?.message || "Unable to connect to PostgreSQL.",
        },
      },
      { status: 500 }
    );
  }
}
