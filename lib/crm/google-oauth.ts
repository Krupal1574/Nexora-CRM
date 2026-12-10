import crypto from "node:crypto";
import { DEFAULT_ORG_ID, ensureCrmSchema, query } from "@/lib/crm/db";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
const GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const GOOGLE_SHEETS_API_URL = "https://sheets.googleapis.com/v4/spreadsheets";

export const GOOGLE_SHEETS_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/spreadsheets.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
];

/**
 * Resolves the exact OAuth callback URI so reverse proxies (Vercel, Nginx, Cloudflare)
 * and explicit GOOGLE_REDIRECT_URI overrides match Google Cloud Console's Authorized Redirect URIs.
 */
export function resolveGoogleRedirectUri(req: {
  headers: { get(name: string): string | null };
  nextUrl: { origin: string };
}): string {
  const explicit = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (explicit) return explicit;

  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || req.headers.get("host")?.split(",")[0]?.trim();
  if (host) {
    const isLocal = host.startsWith("localhost") || host.startsWith("127.0.0.1");
    const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const proto = forwardedProto || (isLocal ? "http" : "https");
    return `${proto}://${host}/api/crm/integrations/google/callback`;
  }

  return `${req.nextUrl.origin}/api/crm/integrations/google/callback`;
}

function getEncryptionKey(): Buffer {
  const secret = process.env.NEXTAUTH_SECRET || process.env.CRM_AUTH_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("Missing required environment variable: NEXTAUTH_SECRET or CRM_AUTH_SECRET");
  }
  return crypto.createHash("sha256").update(secret || "nexora-crm-local-dev-secret").digest();
}

export function encryptToken(plaintext: string): string {
  if (!plaintext) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptToken(encoded: string): string {
  if (!encoded) return "";
  const parts = encoded.split(".");
  if (parts.length !== 3) return "";
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const data = Buffer.from(dataB64, "base64url");
  const decipher = crypto.createDecipheriv("aes-256-gcm", getEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function signOAuthState(payload: { userId: string; returnTo: string; nonce: string }): string {
  const full = { ...payload, exp: Math.floor(Date.now() / 1000) + 600 };
  const encoded = Buffer.from(JSON.stringify(full)).toString("base64url");
  const sig = crypto.createHmac("sha256", getEncryptionKey()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyOAuthState(state: string): { userId: string; returnTo: string; nonce: string } | null {
  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac("sha256", getEncryptionKey()).update(encoded).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!parsed?.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      userId: String(parsed.userId || ""),
      returnTo: String(parsed.returnTo || "/import"),
      nonce: String(parsed.nonce || ""),
    };
  } catch {
    return null;
  }
}

export function getGoogleOAuthCredentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth is not configured (missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).");
  }
  return { clientId, clientSecret };
}

export function buildGoogleConsentUrl(params: { redirectUri: string; state: string }): string {
  const { clientId } = getGoogleOAuthCredentials();
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_SHEETS_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", params.state);
  return url.toString();
}

export async function exchangeCodeForGoogleTokens(params: {
  code: string;
  redirectUri: string;
}): Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}> {
  const { clientId, clientSecret } = getGoogleOAuthCredentials();
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: params.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "Failed to exchange Google OAuth code.");
  }
  return data;
}

export async function fetchGoogleUserProfile(accessToken: string): Promise<{ email: string; name: string }> {
  const res = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return { email: "", name: "" };
  const data = await res.json();
  return {
    email: String(data.email || ""),
    name: String(data.name || data.email || ""),
  };
}

export async function saveGoogleOAuthConnection(params: {
  accountEmail: string;
  accountName: string;
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  scope?: string;
  connectedBy: string;
}) {
  await ensureCrmSchema();
  const expiresAt = params.expiresIn
    ? new Date(Date.now() + Math.max(60, params.expiresIn - 60) * 1000)
    : new Date(Date.now() + 3500 * 1000);

  await query(
    `INSERT INTO "CrmOAuthConnection" (
       "id", "organizationId", "provider", "accountEmail", "accountName",
       "accessTokenEnc", "refreshTokenEnc", "scope", "expiresAt", "connectedBy"
     ) VALUES ($1, $2, 'google', $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT ("organizationId", "provider") DO UPDATE SET
       "accountEmail" = EXCLUDED."accountEmail",
       "accountName" = EXCLUDED."accountName",
       "accessTokenEnc" = EXCLUDED."accessTokenEnc",
       "refreshTokenEnc" = CASE
         WHEN EXCLUDED."refreshTokenEnc" <> '' THEN EXCLUDED."refreshTokenEnc"
         ELSE "CrmOAuthConnection"."refreshTokenEnc"
       END,
       "scope" = EXCLUDED."scope",
       "expiresAt" = EXCLUDED."expiresAt",
       "connectedBy" = EXCLUDED."connectedBy",
       "updatedAt" = CURRENT_TIMESTAMP`,
    [
      "oauth_google_default",
      DEFAULT_ORG_ID,
      params.accountEmail,
      params.accountName,
      encryptToken(params.accessToken),
      params.refreshToken ? encryptToken(params.refreshToken) : "",
      params.scope || GOOGLE_SHEETS_SCOPES.join(" "),
      expiresAt,
      params.connectedBy,
    ]
  );
}

export async function getGoogleConnectionStatus(): Promise<{
  connected: boolean;
  configured: boolean;
  accountEmail: string;
  accountName: string;
  connectedBy: string;
  updatedAt: string | null;
}> {
  const configured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  await ensureCrmSchema();
  const rows = await query<{
    accountEmail: string;
    accountName: string;
    connectedBy: string;
    updatedAt: string;
  }>(
    `SELECT "accountEmail", "accountName", "connectedBy", "updatedAt"
     FROM "CrmOAuthConnection"
     WHERE "organizationId" = $1 AND "provider" = 'google'
     LIMIT 1`,
    [DEFAULT_ORG_ID]
  );
  if (rows.length === 0) {
    return {
      connected: false,
      configured,
      accountEmail: "",
      accountName: "",
      connectedBy: "",
      updatedAt: null,
    };
  }
  return {
    connected: true,
    configured,
    accountEmail: rows[0].accountEmail,
    accountName: rows[0].accountName,
    connectedBy: rows[0].connectedBy,
    updatedAt: rows[0].updatedAt,
  };
}

export async function disconnectGoogleAccount() {
  await ensureCrmSchema();
  await query(
    `DELETE FROM "CrmOAuthConnection" WHERE "organizationId" = $1 AND "provider" = 'google'`,
    [DEFAULT_ORG_ID]
  );
}

export async function getValidGoogleAccessToken(): Promise<string | null> {
  await ensureCrmSchema();
  const rows = await query<{
    accessTokenEnc: string;
    refreshTokenEnc: string;
    expiresAt: string | null;
  }>(
    `SELECT "accessTokenEnc", "refreshTokenEnc", "expiresAt"
     FROM "CrmOAuthConnection"
     WHERE "organizationId" = $1 AND "provider" = 'google'
     LIMIT 1`,
    [DEFAULT_ORG_ID]
  );
  if (rows.length === 0) return null;

  const row = rows[0];
  const accessToken = decryptToken(row.accessTokenEnc);
  const refreshToken = decryptToken(row.refreshTokenEnc);
  const expTime = row.expiresAt ? new Date(row.expiresAt).getTime() : 0;

  if (accessToken && expTime > Date.now() + 60 * 1000) {
    return accessToken;
  }

  if (!refreshToken) {
    return accessToken || null;
  }

  // Refresh access token automatically
  try {
    const { clientId, clientSecret } = getGoogleOAuthCredentials();
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.access_token) {
      return accessToken || null;
    }

    const nextExpires = new Date(Date.now() + Math.max(60, Number(data.expires_in || 3500) - 60) * 1000);
    await query(
      `UPDATE "CrmOAuthConnection"
       SET "accessTokenEnc" = $1, "expiresAt" = $2, "updatedAt" = CURRENT_TIMESTAMP
       WHERE "organizationId" = $3 AND "provider" = 'google'`,
      [encryptToken(data.access_token), nextExpires, DEFAULT_ORG_ID]
    );
    return String(data.access_token);
  } catch {
    return accessToken || null;
  }
}

export async function listGoogleSpreadsheets(): Promise<
  { id: string; name: string; webViewLink: string; modifiedTime: string }[]
> {
  const token = await getValidGoogleAccessToken();
  if (!token) {
    throw new Error("No Google account connected. Click 'Connect Google Account' first.");
  }

  const url = new URL(GOOGLE_DRIVE_FILES_URL);
  url.searchParams.set(
    "q",
    "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false"
  );
  url.searchParams.set("orderBy", "modifiedTime desc");
  url.searchParams.set("pageSize", "50");
  url.searchParams.set("fields", "files(id,name,webViewLink,modifiedTime)");

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || "Failed to list spreadsheets from Google Drive.");
  }
  return Array.isArray(data.files) ? data.files : [];
}

export async function getGoogleSpreadsheetMetadata(spreadsheetId: string): Promise<{
  title: string;
  tabs: { title: string; gid: string }[];
}> {
  const token = await getValidGoogleAccessToken();
  if (!token) {
    throw new Error("No Google account connected.");
  }

  const res = await fetch(
    `${GOOGLE_SHEETS_API_URL}/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties`,
    {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || "Failed to read Google Spreadsheet metadata.");
  }
  return {
    title: String(data?.properties?.title || "Google Spreadsheet"),
    tabs: Array.isArray(data?.sheets)
      ? data.sheets.map((s: any) => ({
          title: String(s?.properties?.title || "Sheet1"),
          gid: String(s?.properties?.sheetId ?? 0),
        }))
      : [],
  };
}

function toCsvCell(val: unknown): string {
  const s = String(val ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function fetchGoogleSheetCsvViaOAuth(params: {
  spreadsheetId: string;
  gid?: string;
  sheetName?: string;
}): Promise<{
  csvText: string;
  sheetTitle: string;
  availableTabs: { title: string; gid: string }[];
} | null> {
  const token = await getValidGoogleAccessToken();
  if (!token) return null;

  const meta = await getGoogleSpreadsheetMetadata(params.spreadsheetId);
  let targetTitle = params.sheetName?.trim();
  if (!targetTitle && params.gid) {
    const found = meta.tabs.find((t) => t.gid === params.gid);
    if (found) targetTitle = found.title;
  }
  if (!targetTitle) {
    targetTitle = meta.tabs[0]?.title || "Sheet1";
  }

  const range = `'${targetTitle.replace(/'/g, "''")}'`;
  const valRes = await fetch(
    `${GOOGLE_SHEETS_API_URL}/${encodeURIComponent(params.spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
    {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    }
  );
  if (!valRes.ok) {
    return null;
  }
  const valData = await valRes.json();
  const values: any[][] = Array.isArray(valData.values) ? valData.values : [];
  const csvText = values.map((row) => row.map(toCsvCell).join(",")).join("\n");

  return {
    csvText,
    sheetTitle: meta.title,
    availableTabs: meta.tabs,
  };
}
