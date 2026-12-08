import { NextRequest, NextResponse } from "next/server";
import { getVerifiedActiveSession } from "@/lib/crm/auth-server";
import { SECURITY_ALERT_RECIPIENTS, sendSecurityAlert } from "@/lib/crm/mailer";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if (session.role !== "Owner / Admin") {
      return NextResponse.json(
        { success: false, error: "Only Owner / Admin users can run email delivery tests." },
        { status: 403 }
      );
    }

    const result = await sendSecurityAlert({
      eventType: "INTEGRATION_TEST",
      severity: "info",
      actorEmail: session.email,
      actorName: session.name,
      pagePath: "/settings",
      ipAddress: req.headers.get("x-forwarded-for") || "",
      userAgent: req.headers.get("user-agent") || "",
      details: `Email integration delivery test triggered by ${session.name} (${session.email}).`,
    });

    return NextResponse.json({
      success: result.emailSent,
      emailSent: result.emailSent,
      emailStatus: result.emailStatus,
      recipients: SECURITY_ALERT_RECIPIENTS,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to send test email." },
      { status: 500 }
    );
  }
}
