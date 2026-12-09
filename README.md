# Nexora CRM

Enterprise staffing, recruitment, and sales CRM built with **Next.js 16.3.3 (App Router, Turbopack)**, **React 19.2.8**, **TypeScript**, and **Neon PostgreSQL**.

---

## 1. Tech Stack & Architecture

- **Framework**: Next.js `16.3.3` (App Router + Edge `proxy.ts` session gate)
- **UI**: React `19.2.8`, custom CSS design system (`app/globals.css`), Light/Dark/System theme switcher (`lib/crm/theme-context.tsx`)
- **Database**: PostgreSQL (`pg` connection pool in `lib/crm/db.ts` with idempotent schema initialization via `ensureCrmSchema()`)
- **Spreadsheets & Imports**: `xlsx` (`^0.18.5`) + RFC 4180 CSV/TSV parser (`lib/crm/import-utils.ts`) + Google Sheets OAuth 2.0 / public CSV sync (`lib/crm/google-oauth.ts`, `lib/crm/google-sheets.ts`)
- **Email & Alerts**: `nodemailer` (`^10.6.1`) via `lib/crm/mailer.ts`
- **Monitoring**: `@sentry/nextjs` (`^10.75.0`) and `@vercel/speed-insights` (`^2.0.0`)

---

## 2. Project Structure

```text
app/
├── page.tsx                              # Executive Dashboard
├── login/page.tsx                        # Corporate email + password login
├── kpi/page.tsx                          # KPI & Sales Reporting Dashboard
├── leads/
│   ├── page.tsx                          # Leads database (List + Kanban, filters, bulk actions)
│   └── [id]/page.tsx                     # Lead detail, timeline, notes, conversion & all 92 sheet fields
├── candidates/
│   ├── page.tsx                          # Candidate database
│   └── [id]/page.tsx                     # Candidate detail view
├── import/page.tsx                       # Data Hub (Excel/CSV import, Google Sheets OAuth, Deduplication, Export)
├── clients/page.tsx                      # Client accounts
├── jobs/page.tsx                         # Open job requisitions
├── pipeline/page.tsx                     # Recruitment & sales pipeline view
├── tasks/page.tsx                        # Follow-up tasks
├── notes/page.tsx                        # Cross-entity notes
├── profiles/page.tsx                     # External profile links (LinkedIn, etc.)
├── team/page.tsx                         # Team & Role management
├── activity/page.tsx                     # Security & activity audit log
├── settings/page.tsx                     # Workspace settings, SMTP test, integrations
└── api/
    ├── auth/                             # login, logout, me
    ├── health/                           # Health check
    └── crm/
        ├── leads/                        # GET, POST, DELETE (bulk), [id] (GET/PATCH/DELETE), bulk, duplicates
        ├── candidates/                   # GET, POST, [id] (GET/PATCH/DELETE), bulk
        ├── clients/                      # GET, POST, [id]
        ├── jobs/                         # GET, POST, [id]
        ├── kpi/                          # KPI & Sales Reporting CRUD
        ├── google-sheets/                # Saved Google Sheet connections & sync
        ├── import-logs/                  # Import / sync history
        ├── notes/                        # Lead/candidate notes
        ├── tasks/                        # Tasks CRUD & [id]
        ├── team/                         # Team users & roles & [id]
        ├── settings/                     # Workspace settings
        ├── security-events/              # Security audit events
        ├── status/                       # DB & integration status
        └── integrations/
            ├── google/                   # connect, callback, sheets (OAuth 2.0)
            ├── calendar/                 # Calendar integration
            ├── email-test/               # SMTP test email
            └── resume-parse/             # Resume parser

lib/crm/
├── db.ts                                 # PostgreSQL Pool, withTransaction(), ensureCrmSchema()
├── auth-server.ts                        # HMAC session tokens, scrypt password hashing, requireRolePermission()
├── auth-context.tsx                      # Client useAuth() hook & permission flags
├── roles.ts                              # 7-role RBAC matrix & permission helpers
├── authorization.ts                      # Tenant & record-level authorization helpers
├── import-utils.ts                       # Bitrix24/Nexora auto-mapping, CSV/XLSX parsing, extraData capture
├── bulk-import.ts                        # Transactional chunked inserts, UNNEST updates, auto-user creation
├── duplicates.ts                         # Identity normalization & file/DB duplicate analysis
├── google-oauth.ts                       # AES-256-GCM token encryption, OAuth consent/callback, Drive/Sheets API
├── google-sheets.ts                      # Google Sheet URL/CSV parsing & sync
├── lead-store.tsx                        # Chunked real-time lead sync store + bulkDeleteLeads()
├── candidate-store.tsx                   # Candidate store
├── client-store.tsx                      # Client store
├── job-store.tsx                         # Job store
├── task-store.tsx                        # Task store
├── mailer.ts                             # Security alert & notification emails
├── observability.ts                      # Logging & telemetry helpers
└── platform/
    ├── kpi-service.ts                    # KPI aggregation service
    ├── sheet-parser.ts                   # Generic sheet parser platform layer
    └── sheet-registry.ts                 # Extensible sheet-to-CRM registry
```

---

## 3. Authentication & Security

- **Edge Proxy (`proxy.ts`)**: Protects all pages (except `/login`) and all `/api/crm/*` routes using HMAC-SHA256 signed `nexora_session` cookies. Unauthenticated `/api/crm/*` requests return `401 Unauthorized`; unauthenticated page requests redirect to `/login`.
- **Corporate Domain Enforcement (`lib/crm/auth-server.ts`)**: Restricted to `@nexorastaffingllp.com` (and `@nexorastafingllp.com` alias), with explicit deactivation support (`isDeactivatedEmail`).
- **Password Hashing**: `crypto.scryptSync` with per-user 16-byte random salt and `crypto.timingSafeEqual` verification.
- **Google OAuth Token Storage (`lib/crm/google-oauth.ts`)**: OAuth access and refresh tokens are encrypted at rest with **AES-256-GCM**.
- **Tenant Isolation Tests**: Covered by `tests/crm/tenant-isolation.test.ts` (`npm run test:security`).

---

## 4. Roles & Permissions (RBAC)

Defined in `lib/crm/roles.ts` and enforced on both **server API routes** (`requireRolePermission` in `lib/crm/auth-server.ts`) and **UI components** (`useAuth()` in `lib/crm/auth-context.tsx`):

| Role | Leads | Candidates | Clients & Jobs | Import / Export | Team & Security |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Owner / Admin** | Full | Full | Full | Import & Export | Admin |
| **Lead Sourcer** | Full | Edit | View | Import Only | View |
| **Sales** | Full | Edit | Edit | Import Only | View |
| **Senior Recruiter** | Edit | Full | Edit | Import Only | View |
| **Account Manager** | Edit | View | Full | Import Only | View |
| **Recruiter** | Edit | Edit | View | None | View |
| **Viewer** | View | View | View | None | View |

- **View**: Read-only access. Cannot create, edit, or delete records.
- **Edit**: Can create and update records (including stage/assignment changes), but cannot delete records.
- **Full**: Can create, edit, bulk-assign, and delete / bulk-delete records.
- **Import Only**: Can access `/import` and sync spreadsheets/Google Sheets, but cannot export CSV/XLSX.
- **Import & Export**: Full Data Hub access including CSV/Excel exports.

---

## 5. Leads Management & Deduplication

- **Database Schema (`CrmLead`)**:
  - Core fields: `name`, `company`, `title`, `email`, `phone`, `linkedin`, `stage`, `temperature`, `source`, `owner`, `visaStatus`, `experience`, `leadType`, `leadSource`, `leadPerson`, `salesPerson`, `technology`, `accountRef`, `remark`, `location`, `date`.
  - Extended import fields: `externalId`, `observers`, `createdBy`, `modifiedBy`, `lastContactAt`, `extraData` (`JSONB` storing all original spreadsheet columns).
  - Normalized identity keys with partial unique indexes per organization:
    - `CrmLead_org_norm_email_uq` (`normalizedEmail`)
    - `CrmLead_org_norm_phone_uq` (`normalizedPhone`)
    - `CrmLead_org_norm_linkedin_uq` (`normalizedLinkedin`)
- **UI Features (`app/leads/page.tsx` & `app/leads/[id]/page.tsx`)**:
  - **Per-Person Scope Toggle**: **My Assigned** vs **All Leads** (`doesLeadMatchUser` matches `salesPerson`, `owner`, or `leadPerson`). Non-admin users default to **My Assigned**; Admins default to **All Leads**.
  - **Filters**: Search, Pipeline Stage, Sales Owner, Lead Sourcer, Lead Source, Visa Status, Lead Type, Location, and Sort (`date`, `name`, `technology`), plus **Clear Filters**.
  - **Bulk Operations**: Select page or **Select all filtered**, **Bulk Assign** (Sales Owner & Lead Sourcer), and **Bulk Delete** (`DELETE /api/crm/leads` batch endpoint).
  - **Lead Detail**: Stage bar, timeline, notes, activity composer, conversion to Candidate/Client/Job, and **All Sheet Fields** tab for `extraData`.

---

## 6. Data Hub: Excel/CSV Import & Google Sheets Sync

- **Smart Mapping (`lib/crm/import-utils.ts`)**: Auto-maps Bitrix24 and generic staffing headers, extracts LinkedIn URLs from `Other Contact` when `LinkedIn` is empty, strips trailing `/` from names, and strips `[p]`/`[/p]` tags from comments.
- **Batch Persistence (`lib/crm/bulk-import.ts`)**:
  - Serializes imports with `pg_advisory_xact_lock`.
  - Auto-creates missing `CrmUser` accounts for assignees (`ensureTeamMembersForImport`).
  - Inserts new leads in chunks of 150 (`ON CONFLICT DO NOTHING`) and updates duplicates via batched `UPDATE ... FROM UNNEST(...)`.
- **Google Sheets OAuth 2.0 (`lib/crm/google-oauth.ts`)**:
  - Uses `resolveGoogleRedirectUri(req)` to support `GOOGLE_REDIRECT_URI` or reverse-proxy headers (`x-forwarded-host`, `x-forwarded-proto`).
  - Required Authorized Redirect URI in Google Cloud Console:
    - Production: `https://app.nexorastaffingllp.com/api/crm/integrations/google/callback`
    - Local: `http://localhost:3000/api/crm/integrations/google/callback`

---

## 7. Environment Variables

Configure these in `.env` / `.env.local` and your Vercel project settings (never commit `.env` files):

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string (Neon) |
| `NEXTAUTH_SECRET` / `CRM_AUTH_SECRET` | Session signing & AES-256-GCM token encryption key |
| `CRM_DEFAULT_ORG_ID` | Default organization ID (defaults to `org_nexora_default`) |
| `CRM_TEAM_PASSWORD` | Default password used when auto-provisioning imported team users |
| `GOOGLE_CLIENT_ID` | Google OAuth 2.0 Client ID |
| `GOOGLE_CLIENT_SECRET` | Google OAuth 2.0 Client Secret |
| `GOOGLE_REDIRECT_URI` | Optional explicit OAuth callback URI override |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Outbound email & security alert configuration |

---

## 8. Development, Verification & Deployment

```bash
# Install dependencies
npm install

# Run local development server
npm run dev

# Run security & tenant isolation tests
npm run test:security

# Type-check & build production bundle
npm run build

# Start production server
npm run start
```
