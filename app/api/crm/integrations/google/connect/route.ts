import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getVerifiedActiveSession } from "@/lib/crm/auth-server";
import { buildGoogleConsentUrl, signOAuthState } from "@/lib/crm/google-oauth";

export const dynamic = "force-dynamic";

const OAUTH_NONCE_COOKIE = "nexora_google_oauth_nonce";

export async function GET(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.redirect(new URL("/login", req.url));
    }

    const { searchParams } = new URL(req.url);
    const rawReturn = searchParams.get("returnTo") || "/import";
    const safeReturnTo = rawReturn.startsWith("/") && !rawReturn.startsWith("//") ? rawReturn : "/import";

    const nonce = crypto.randomBytes(16).toString("hex");
    const state = signOAuthState({
      userId: session.id,
      returnTo: safeReturnTo,
      nonce,
    });

    const redirectUri = `${req.nextUrl.origin}/api/crm/integrations/google/callback`;
    const consentUrl = buildGoogleConsentUrl({ redirectUri, state });

    const res = NextResponse.redirect(consentUrl);
    res.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 600,
    });
    return res;
  } catch (err: any) {
    console.error("GET /api/crm/integrations/google/connect error:", err);
    const errUrl = new URL("/import", req.url);
    errUrl.searchParams.set("googleError", err?.message || "Failed to start Google OAuth.");
    return NextResponse.redirect(errUrl);
  }
}
