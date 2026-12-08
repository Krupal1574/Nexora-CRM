import { NextRequest, NextResponse } from "next/server";
import { getVerifiedActiveSession } from "@/lib/crm/auth-server";
import { DEFAULT_ORG_ID, query } from "@/lib/crm/db";

export const dynamic = "force-dynamic";

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function toIcsUtcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function resolveDueDate(dueRaw: string, fallbackCreatedAt?: string): Date {
  const lower = (dueRaw || "").trim().toLowerCase();
  const base = fallbackCreatedAt ? new Date(fallbackCreatedAt) : new Date();
  const safeBase = Number.isNaN(base.getTime()) ? new Date() : base;

  if (!lower || lower === "today") {
    const d = new Date();
    d.setHours(10, 0, 0, 0);
    return d;
  }
  if (lower === "tomorrow") {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    return d;
  }
  const isoMatch = lower.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const d = new Date(`${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}T10:00:00`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return safeBase;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const taskId = searchParams.get("taskId");
    const includeCompleted = searchParams.get("all") === "true";

    let sql = `SELECT "id", "text", "due", "priority", "done", "assignedTo", "linkedType", "linkedId", "createdAt"
               FROM "CrmTask"
               WHERE "organizationId" = $1`;
    const params: any[] = [DEFAULT_ORG_ID];

    if (taskId) {
      params.push(taskId);
      sql += ` AND "id" = $${params.length}`;
    } else if (!includeCompleted) {
      sql += ` AND "done" = FALSE`;
    }

    sql += ` ORDER BY "createdAt" DESC LIMIT 200`;

    const tasks = await query<{
      id: string;
      text: string;
      due: string;
      priority: string;
      done: boolean;
      assignedTo: string;
      linkedType: string | null;
      linkedId: string | null;
      createdAt: string;
    }>(sql, params);

    const nowStamp = toIcsUtcStamp(new Date());
    const lines: string[] = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Nexora Staffing LLP//Nexora CRM//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:Nexora CRM Schedule",
    ];

    for (const t of tasks) {
      const start = resolveDueDate(t.due, t.createdAt);
      const end = new Date(start.getTime() + 30 * 60 * 1000);
      const descParts = [
        `Priority: ${t.priority || "Med"}`,
        `Assigned To: ${t.assignedTo || "Team"}`,
        `Status: ${t.done ? "Completed" : "Pending"}`,
      ];
      if (t.linkedType && t.linkedId) {
        descParts.push(`Linked ${t.linkedType}: ${t.linkedId}`);
      }

      lines.push(
        "BEGIN:VEVENT",
        `UID:${t.id}@nexorastaffingllp.com`,
        `DTSTAMP:${nowStamp}`,
        `DTSTART:${toIcsUtcStamp(start)}`,
        `DTEND:${toIcsUtcStamp(end)}`,
        `SUMMARY:${escapeIcsText(`[Nexora CRM] ${t.text}`)}`,
        `DESCRIPTION:${escapeIcsText(descParts.join(" | "))}`,
        `STATUS:${t.done ? "CANCELLED" : "CONFIRMED"}`,
        "END:VEVENT"
      );
    }

    lines.push("END:VCALENDAR");

    const filename = taskId ? `nexora-task-${taskId}.ics` : "nexora-crm-schedule.ics";
    return new NextResponse(lines.join("\r\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err: any) {
    console.error("GET /api/crm/integrations/calendar error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to generate calendar feed." },
      { status: 500 }
    );
  }
}
