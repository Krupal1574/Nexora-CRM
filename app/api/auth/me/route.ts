import { NextRequest, NextResponse } from "next/server";
import { getVerifiedActiveSession, SESSION_COOKIE_NAME } from "@/lib/crm/auth-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await getVerifiedActiveSession(req);
  if (!session) {
    const res = NextResponse.json({ authenticated: false, user: null }, { status: 401 });
    res.cookies.set(SESSION_COOKIE_NAME, "", { path: "/", maxAge: 0 });
    return res;
  }
  return NextResponse.json({
    authenticated: true,
    user: {
      id: session.id,
      name: session.name,
      email: session.email,
      role: session.role,
      avatarInitials: session.avatarInitials,
    },
  });
}
