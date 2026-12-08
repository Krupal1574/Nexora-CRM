import { NextRequest, NextResponse } from "next/server";
import { getVerifiedActiveSession } from "@/lib/crm/auth-server";
import {
  exchangeCodeForGoogleTokens,
  fetchGoogleUserProfile,
  saveGoogleOAuthConnection,
  verifyOAuthState,
} from "@/lib/crm/google-oauth";

export const dynamic = "force-dynamic";

const OAUTH_NONCE_COOKIE = "nexora_google_oauth_nonce";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");
  const stateRaw = searchParams.get("state") || "";
  const oauthError = searchParams.get("error");

  const parsedState = verifyOAuthState(stateRaw);
  const returnPath = parsedState?.returnTo || "/import";
  const redirectTarget = new URL(returnPath, req.nextUrl.origin);

  if (oauthError) {
    redirectTarget.searchParams.set("googleError", `Google consent denied: ${oauthError}`);
    return NextResponse.redirect(redirectTarget);
  }

  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.redirect(new URL("/login", req.nextUrl.origin));
    }

    const cookieNonce = req.cookies.get(OAUTH_NONCE_COOKIE)?.value || "";
    if (!parsedState || !cookieNonce || parsedState.nonce !== cookieNonce || parsedState.userId !== session.id) {
      redirectTarget.searchParams.set("googleError", "Invalid or expired Google OAuth state. Please try again.");
      return NextResponse.redirect(redirectTarget);
    }

    if (!code) {
      redirectTarget.searchParams.set("googleError", "Missing authorization code from Google.");
      return NextResponse.redirect(redirectTarget);
    }

    const redirectUri = `${req.nextUrl.origin}/api/crm/integrations/google/callback`;
    const tokens = await exchangeCodeForGoogleTokens({ code, redirectUri });
    const profile = await fetchGoogleUserProfile(tokens.access_token);

    await saveGoogleOAuthConnection({
      accountEmail: profile.email,
      accountName: profile.name,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresIn: tokens.expires_in,
      scope: tokens.scope,
      connectedBy: session.email,
    });

    redirectTarget.searchParams.set("google", "connected");
    const res = NextResponse.redirect(redirectTarget);
    res.cookies.set(OAUTH_NONCE_COOKIE, "", { path: "/", maxAge: 0 });
    return res;
  } catch (err: any) {
    console.error("GET /api/crm/integrations/google/callback error:", err);
    redirectTarget.searchParams.set("googleError", err?.message || "Failed to connect Google account.");
    const res = NextResponse.redirect(redirectTarget);
    res.cookies.set(OAUTH_NONCE_COOKIE, "", { path: "/", maxAge: 0 });
    return res;
  }
}
