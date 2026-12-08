import { NextRequest, NextResponse } from "next/server";
import { getVerifiedActiveSession } from "@/lib/crm/auth-server";
import {
  disconnectGoogleAccount,
  getGoogleConnectionStatus,
  getGoogleSpreadsheetMetadata,
  listGoogleSpreadsheets,
} from "@/lib/crm/google-oauth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const listFiles = searchParams.get("list") === "files";
    const spreadsheetId = searchParams.get("spreadsheetId");

    const status = await getGoogleConnectionStatus();
    if (!status.connected) {
      return NextResponse.json({ success: true, status, files: [], tabs: [] });
    }

    if (spreadsheetId) {
      const meta = await getGoogleSpreadsheetMetadata(spreadsheetId);
      return NextResponse.json({
        success: true,
        status,
        title: meta.title,
        tabs: meta.tabs,
      });
    }

    if (listFiles) {
      const files = await listGoogleSpreadsheets();
      return NextResponse.json({ success: true, status, files });
    }

    return NextResponse.json({ success: true, status });
  } catch (err: any) {
    console.error("GET /api/crm/integrations/google/sheets error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Google Sheets integration error." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    await disconnectGoogleAccount();
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to disconnect Google account." },
      { status: 500 }
    );
  }
}
