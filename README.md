# Time Card App

A Vite + React (TypeScript) client and an Express (TypeScript) API for tutoring franchises to track manually entered tutoring hours, enforce approvals on any variance from the scheduled blocks, collect weekly attestations, request time off, and process approvals. UI is Tailwind + shadcn/ui with FullCalendar, and legacy branding tokens are applied globally.

## What's included
- Tutor: dashboard hour totals (week / pay period / month), clock in/out (server-time minute precision) + status widget, calendar view (schedule + time off overlay), manual entry of arrival/departure (supporting break splits) with automatic approval requests on any mismatch to scheduled hours, weekly attestation (hard-blocking next-week entry until signed), submit/cancel time off, one shared PTO balance with active linked centers/aliases, quotes, and alternate PTO emails.
- Admin: approvals inbox (hour variance requests + time off), staged time corrections with immediate approval (including edits that keep completed approved days approved), reversible void/restore of erroneous approved days with audit history, current pay period display, pay period summary comparison table (CRM reported hours vs approved logged hours), tutor drilldown modal by date, maintenance for database-enabled cross-center PTO profiles/discovery/link previews/audits, legacy clipboard copy, and grouped pay-period review export in Excel or CSV with spreadsheet-formula neutralization and oversized-export guardrails.
- Auth: MSSQL-backed login with optional multi-account selection; cookie sessions (rolling 15 minutes).
- Data: tutoring schedule + tutor/franchise identity from MSSQL; requests + payroll config from Postgres.

## Structure
- `client/` - Vite React app (TSX) with React Router, Tailwind, shadcn/ui, FullCalendar.
- `server/` - Express API in TypeScript, built with `tsc -p server/tsconfig.json` into `server/dist`; serves the built client in production.
- `LegacyFormForStyle/` - legacy assets used to derive branding tokens.

## Scripts
- `npm run dev` - run client (Vite) and server (Express via `tsx watch`) concurrently for local/Replit development.
- `npm run build` - build the client into `client/dist` and the server into `server/dist`.
- `npm run build:client` / `npm run build:server` - build either side individually.
- `npm run typecheck` - typecheck server + client (no emit).
- `npm run lint` - currently aliases `typecheck`.
- `npm test` - runs server tests, client helper/UI tests, and load-tool contract tests.
- `npm start` - serve the built client and API from Express using the compiled `server/dist`.

## Local dev
1. Install deps:
   - Root: `npm install`
   - Client: `npm install --prefix client`
2. Copy `.env.example` to `.env` and fill in MSSQL + Postgres credentials (the server validates DB env on startup and exits on missing/invalid values).
3. Run: `npm run dev`
4. Open: `http://localhost:5173` (Vite) and `http://localhost:3000/api/health` (API health)

## App routes
Public:
- `/login`, `/select-account`, `/timeout`

Tutor:
- `/tutor/dashboard`, `/tutor/calendar`, `/tutor/time-off` (manual time entry and variance requests live in the dashboard/calendar; the old extra-hours page is removed)

Admin:
- `/admin/dashboard`, `/admin/approvals`, `/admin/pay-period-summary`, `/admin/pto`, `/admin/settings`

## API routes (high level)
Health:
- `GET /api/health`

Auth:
- `POST /api/auth/login`
- `POST /api/auth/select-account`
- `GET /api/auth/me`
- `POST /api/auth/logout`

Franchise settings (admin only):
- `GET /api/admin/settings?franchiseId=...`
- `PATCH /api/admin/settings` accepts a franchise ID and at least one of `autoClockOutEnabled`, `clockInTimeSnapEnabled`, or `timeOffNoticeRequired`. Both settings endpoints return the effective `clockInTimeSnapEnabled` value and a read-only `clockInTimeSnapRequired` flag.

Pay periods:
- `GET /api/pay-period/current`
- `GET /api/pay-period`

Tutor hours + calendar:
- `GET /api/hours/me/weekly`
- `GET /api/hours/me/pay-period`
- `GET /api/hours/me/monthly?month=YYYY-MM`
- `GET /api/calendar/me/month?month=YYYY-MM`
- `GET /api/calendar/me/day/:workDate/snapshot`

Clock in/out:
- `GET /api/clock/me/state`
- `POST /api/clock/me/in`
- `POST /api/clock/me/out` (body: `{ finalize?: boolean, scheduleSnapshot?: ScheduleSnapshotV1 }`)

Manual time entry + approvals:
- `PUT /api/time-entry/me/day/:workDate` (save sessions draft; multiple sessions per day allowed)
- `GET /api/time-entry/me?start=YYYY-MM-DD&end=YYYY-MM-DD`
- `POST /api/time-entry/me/day/:workDate/submit` (requires `scheduleSnapshot` from the calendar API (month/day snapshot endpoints); matching minute totals auto-approve, otherwise pending)
- `GET /api/time-entry/admin/pending?franchiseId=...&limit=...`
- `POST /api/time-entry/admin/day/:id/decide` (body: `decision=approve|deny`, `reason` required for `deny`, min 5 chars)
- `GET /api/time-entry/admin/tutors`, `/days`, `/tutor/:tutorId/day/:workDate`, `/day/:id/history` (center-scoped discovery, complete entries and audit history)
- `POST /api/time-entry/admin/corrections/preview`, `/day/:id/void/preview`, `/day/:id/restore/preview` (read-only signed review, reason required)
- `POST /api/time-entry/admin/operations` (body: `{ franchiseId, operationId, previewToken }`; atomic, idempotent correction/approval or void/restore)
- `GET /api/time-entry/admin/operations/:operationId` (recover the current admin's committed operation)
- Legacy immediate admin session/break edit routes return `409 ADMIN_CORRECTION_REQUIRED`; reload into the staged editor.

Open **Approvals → Time entries → Manage time entries** to correct or remove a whole work date. See [admin correction operations and rollout](docs/operations/admin-time-entry-corrections.md). Migration `0015` and voided-state writer guards must ship together; old binaries must not write after voided records exist.

Tutors can explicitly replace a voided date from their calendar or confirm a fresh clock-in today. The same day returns to pending; original sessions/breaks remain archived in audit history and do not count toward replacement hours. Normal schedule auto-approval still applies on submission/clock-out. Ordinary or stale requests cannot silently undo a void.

Weekly attestation:
- `GET /api/attestation/me/status` (last closed workweek)
- `GET /api/attestation/me/reminder` (blocking flag + missing `weekEnd`)
- `POST /api/attestation/me/sign` (body: `typedName`)

Time off:
- `POST /api/timeoff`
- `GET /api/timeoff/me?limit=...`
- `POST /api/timeoff/:id/cancel`
- `GET /api/timeoff/admin/pending?franchiseId=...&limit=...`
- `POST /api/timeoff/:id/decide`

Shared PTO:
- `GET /api/pto/me`, `POST /api/pto/me/quote`
- `POST /api/pto/me/emails`, `DELETE /api/pto/me/emails/:emailId`
- `POST /api/pto/public/quote` (center-scoped bearer token; balance-free response)
- `POST /api/pto/admin/sync` (enabled centers only; application routes cannot activate or deactivate a center)
- `GET /api/pto/admin/profiles`, typed profile/account detail, email and membership-scoped adjustment routes, and `GET /api/pto/admin/audit`
- `POST /api/pto/admin/profiles/:profileId/accounts/:accountId/link-preview` and `.../unlink-preview`
- `PUT /api/pto/admin/profiles/:profileId/accounts/:accountId/link`, `DELETE` on the same route, and adjustment-provenance assignment

Admin pay-period review:
- `GET /api/hours/admin/pay-period/summary?franchiseId=...&forDate=...` (CRM-vs-logged tutor summary)
- `GET /api/hours/admin/pay-period/summary-detail?franchiseId=...&tutorId=...&forDate=...` (daily tutor drilldown)
- `GET /api/hours/admin/pay-period/export?franchiseId=...&forDate=...&format=xlsx|csv` (grouped Excel or flat CSV review export; spreadsheet-safe tutor names; rejects oversized datasets)

## Environment variables
Use `.env` locally or Replit Secrets. `.env.example` includes a full template.

Server + sessions
- `PORT` - Express port (default `3000`).
- `CLIENT_ORIGIN` - allowed origin for dev CORS (default `http://localhost:5173`).
- `APP_ORIGIN` - used to build deep links in email drafts (defaults to `CLIENT_ORIGIN`). In dev, set to `http://localhost:5173`; in production, set to your deployed origin (often `http://localhost:3000`).
- `SESSION_SECRET` - session signing secret (required for production).

Postgres (required)
- `POSTGRES_URL` (preferred) or `DATABASE_URL` - full connection string.
- `POSTGRES_SSL` (default `true`)
- `POSTGRES_SSL_REJECT_UNAUTHORIZED` (default `false` for hosted providers like Neon)
- `POSTGRES_POOL_MAX` (default `10`)
- `POSTGRES_POOL_IDLE` (default `30000` ms)
- `POSTGRES_CONNECTION_TIMEOUT` (default `10000` ms)

MSSQL (required)
- `MSSQL_SERVER`, `MSSQL_PORT` (default `1433`), `MSSQL_DATABASE`, `MSSQL_USER`, `MSSQL_PASSWORD`
- `MSSQL_ENCRYPT` (default `true`)
- `MSSQL_TRUST_SERVER_CERTIFICATE` (default `false`)
- `MSSQL_POOL_MAX` (default `10`), `MSSQL_POOL_MIN` (default `0`), `MSSQL_POOL_IDLE` (default `30000` ms)
- `MSSQL_CONNECTION_TIMEOUT` (default `15000` ms), `MSSQL_REQUEST_TIMEOUT` (default `30000` ms)

For the single Reserved VM launch, set both pool maxima explicitly to `10` in Published App Secrets.

Payroll / pay period resolution
- `BIWEEKLY_ANCHOR_DATE` (optional, default `2024-01-01`) - anchor date for computed biweekly periods.

Manual entry + approvals
- `SCHEDULE_SNAPSHOT_SIGNING_SECRET` (required in production; optional in development) - calendar responses include signed schedule snapshots and clock-out/manual submission validation uses this signature.
- `SCHEDULE_SLOT_MINUTES` (optional, default `60`) - minutes per schedule slot when deriving schedule intervals from `TimeLabel`.

Feature flags / guardrails
- `MAX_EXTRA_HOURS_PER_REQUEST_HOURS` (or `MAX_EXTRA_HOURS_PER_REQUEST`) - max hours per extra-hours request (default `12`).
- `MAX_TIME_OFF_DURATION_HOURS` (or `MAX_TIME_OFF_DURATION`) - max hours per time-off request (default `336`).
- `ENFORCE_TIMEOFF_OVERLAP` - if `true`, rejects overlapping time off requests (default `false`).

Email
- `EMAIL_LOG_ONLY` - time-off Gmail DWD safety switch. Set explicitly to `false` to send; failures are recorded in `time_off_audit` for authenticated retry.
- `GOOGLE_EMAIL_SERVICE_ACCOUNT_JSON` - dedicated Gmail DWD service-account JSON. No shared-service-account fallback is accepted.
- Time-off emails impersonate the franchise `GmailID`; admin requests go to `FranchiesEmail` with `GmailID` as fallback.
- `EMAIL_SEND_ENABLED` - independently controls the existing extra-hours SMTP path (default `false`).
- `EMAIL_PROVIDER` - only `smtp` is supported currently.
- `SMTP_HOST`, `SMTP_PORT` (default `587`), `SMTP_USER`, `SMTP_PASS`
- `SMTP_FROM` (or `EMAIL_FROM`)
- `DECISION_EMAIL_ENABLED` - if `true` and `EMAIL_SEND_ENABLED=true`, sends optional approval/denial emails (extra hours decision flow).

Google Calendar (used on time off approvals)
- `GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON` - dedicated Calendar DWD service-account JSON. No shared-service-account fallback is accepted.
- Approval uses the franchise Gmail ID as both the impersonation subject and `calendarId`.
- Full-day requests create true all-day events; partial-day requests use exact date-time boundaries.

## Database expectations
This repo expects these Postgres tables to exist (DDL is captured in `specs/archive/AgentPrompts/02_postgres_schema.json`):
- `public.extrahours`
- `public.franchise_payroll_settings`
- `public.franchise_pay_period_overrides`
- `public.time_off_requests`
- `public.time_off_audit`
- `public.time_entry_days`
- `public.time_entry_sessions`
- `public.time_entry_audit`
- `public.weekly_attestations`

The shared Neon `time_off_requests` table must include the public-form compatibility columns for requester snapshots,
`absence_label`, partial-day fields, bridge identity, and `public_metadata`. This app reuses that existing schema and does
not create a separate time-off migration. Notification send/failure/retry state is appended to `time_off_audit.metadata`.
Run `npm run db:check-timeoff-schema` for a read-only compatibility preflight before deployment.
The preflight also verifies the shared PTO, persistent discovery/decision, adjustment-provenance, sync-health, and hashed public center-link schema created by migrations `0010`–`0013`.

### Postgres migrations
- Run: `npm run db:migrate`
- Migration SQL lives in `server/db/migrations/` and is tracked in `public.schema_migrations`.
- `0007_franchise_auto_clock_out.sql` additively creates the per-franchise `auto_clock_out_enabled` setting with a safe default of `false`.
- `0008_clock_in_time_snap.sql` additively creates the per-franchise `clock_in_time_snap_enabled` setting with a safe default of `false`.
- `0009_time_off_notice_requirement.sql` adds the per-center time-off notice setting.
- `0010_shared_pto.sql` creates the shared policy, identity, entitlement-cycle, ledger, allocation, and lifecycle foundation.
- `0011_pto_admin_invariants.sql` adds canonical identity administration, roster provenance, and append-only audit support.
- `0012_pto_routes.sql` adds hashed public center links and the disabled-center request guard.
- `0013_persistent_pto_profile_links.sql` adds durable discovered accounts, remembered link/exclusion decisions, separate roster/discovery health, adjustment provenance, deterministic legacy backfill, and audited link/unlink functions.
- `0014_database_controlled_pto_linked_login.sql` adds exact linked-login resolution and lets authenticated requests reserve a sponsored canonical pool while retaining their login-center ownership.

### Shared cross-center PTO

- PTO is disabled by default. Only database engineers may change `public.pto_center_settings.enabled`; Center 68 is currently the sole enabled center. Disabled centers do not show PTO navigation or settings, and the application exposes no activation/deactivation route.
- An authenticated tutor may use the canonical shared pool from any exact, CRM-active account with an explicit `linked` decision when that canonical profile has at least one active membership at an enabled center. The request and approval workflow remain owned by the login center and tutor account; the canonical pool is reserved immediately on submission.
- Newly discovered accounts remain default-off. Pending and excluded decisions never grant access, and excluded decisions survive later syncs.
- Account link/unlink confirmation is server-previewed, versioned, idempotent, and audited. Legacy adjustments require center-membership provenance before a split.
- Admin maintenance and sync are available only for enabled centers. Status reports local roster health separately from global discovery health.
- PostgreSQL reserves entitlement on submission, consumes it on approval, and releases it on denial or pending cancellation.
- Public aliases remain center-scoped and require their own center to be enabled even when an authenticated linked login can use the same shared pool from an inactive center. The public quote contract never returns balances or profile identifiers. See [public integration](docs/pto-public-integration.md).
- Deploy and pilot with the [shared PTO rollout runbook](docs/operations/shared-pto-rollout.md).

### Franchise automatic clock-out

- The feature is off by default and is not exposed in the Settings UI. An authorized database operator enables or disables one franchise at a time through `public.franchise_payroll_settings.auto_clock_out_enabled`.
- The Reserved VM worker runs only during UTC minutes `00`-`09` and `50`-`59`. Each pass reads eligible PostgreSQL rows under one advisory lock, fetches the latest MSSQL schedules in one batch, and uses no more than four PostgreSQL connections total (including the lock connection).
- Split schedules close only after the final valid interval. The open session and any valid active break are backdated to that exact final `endAt`, not the later worker detection time. A missing or malformed schedule is counted and skipped without changing tutor time.
- Automatic completion may finish an already-open session without presenting the interactive weekly-attestation gate; it does not sign an attestation, relax the attestation policy, or unblock later tutor actions. Manual clock-out still requires the tutor to end an active break first; the automatic worker closes a valid active break at the same exact scheduled target.

### Franchise Time Snap

- Time Snap is required for franchises **6, 11, 15, 16, 57, 60, 103, and 110**. The [settings service](server/services/franchiseSettings.ts) enforces the rule even if the stored flag is false or the row is missing. Other franchises default to off and can change the setting under `/admin/settings`.
- Required franchises see Time Snap checked and disabled. Attempts to disable it through the settings API return HTTP 409 and leave the whole request unapplied. Other settings remain editable.
- With Time Snap on, tutor clock-ins and clock-outs round to the nearest quarter-hour. Offsets `0` through `7` round down and offsets `8` through `14` round up. The rule applies at `:00`, `:15`, `:30`, and `:45` independently of the schedule.
- Sessions store the official rounded times. Audit metadata retains the detected minute, whether Time Snap changed it, and the snap target. Breaks cannot start before a future snapped start, and clock-out must be at least one minute after it.
- The rule takes effect on each new punch. It leaves earlier entries, manual time entry, admin corrections, breaks, and scheduled automatic clock-outs unchanged.

Clock state model (Postgres):
- `public.time_entry_days.clock_state`: `0 = clocked out`, `1 = clocked in` (default `0`).
- `public.time_entry_sessions.end_at` is nullable for an open session.
- A partial unique index enforces at most one open session per day (`entry_day_id` where `end_at IS NULL`).

MSSQL tables/fields referenced by the API:
- `dbo.tblSessionSchedule` + `dbo.tblTimes` (tutoring calendar and hour aggregation)
- `dbo.tblTutors` (`ID`, `FirstName`, `LastName`, `Email`, `IsDeleted`)
- `dbo.tblFranchies` (`FranchiesEmail` for extra hours drafts; `GmailID` for time off calendar approvals; plus a name column such as `FranchiseName`/`CenterName` when present)

## Manual DB connection checks
- Postgres (TypeScript via tsx): `npx tsx -e "import { getPostgresPool } from './server/db/postgres'; (async () => { const pool = getPostgresPool(); const res = await pool.query('SELECT $1::int as ok', [1]); console.log(res.rows[0]); await pool.end(); })().catch((err) => { console.error(err); process.exit(1); });"`
- Powershell-safe Postgres: `npx tsx -e 'import { getPostgresPool } from \"./server/db/postgres\"; (async () => { const pool = getPostgresPool(); const res = await pool.query(\"SELECT $1::int as ok\", [1]); console.log(res.rows[0]); await pool.end(); })().catch((err) => { console.error(err); process.exit(1); });'`
- MSSQL (TypeScript via tsx): `npx tsx -e "import { getMssqlPool, sql } from './server/db/mssql'; (async () => { const pool = await getMssqlPool(); const result = await pool.request().input('ok', sql.Int, 1).query('SELECT @ok as ok'); console.log(result.recordset[0]); await pool.close(); })().catch((err) => { console.error(err); process.exit(1); });"`
- Powershell-safe MSSQL: `npx tsx -e 'import { getMssqlPool, sql } from \"./server/db/mssql\"; (async () => { const pool = await getMssqlPool(); const result = await pool.request().input(\"ok\", sql.Int, 1).query(\"SELECT @ok as ok\"); console.log(result.recordset[0]); await pool.close(); })().catch((err) => { console.error(err); process.exit(1); });'`

## Replit notes
1. Install dependencies:
   - Root: `npm install`
   - Client: `npm install --prefix client` (run separately to avoid nested npm calls)
2. Dev mode: use `npm run dev` to run Vite (client) and Express (API) together.
3. Production mode: run `npm run build && npm start` to serve the prebuilt client from Express.
4. Vite proxies `/api` to `http://localhost:3000` in dev (`client/vite.config.ts`).

### Windows install tips
- If `npm install --prefix client` fails with locked files, close editors/Explorer in `client/node_modules`, then `npx rimraf client\\node_modules` and retry.

## How to test (manual QA)
Clock in/out:
1. Tutor dashboard → Clock → `Clock In` (creates an open session with server time truncated to the minute; when Time Snap is enabled, the start is rounded to the nearest quarter-hour).
2. `Clock Out` closes the open session using server time to the minute and applies the same Time Snap rule as clock-in.
3. If the day still has scheduled blocks remaining, choose:
   - **Break** (do not finalize), or
   - **Ending early** (finalize submits with a signed schedule snapshot; auto-approves when minute totals match, otherwise routes to pending).

Admin fixes:
1. Admin → Approvals → Time Entry Variances → Review a day.
2. Click **Fix time errors**, adjust sessions, enter a reason (min 5 chars), save.
3. Confirm the day remains pending and can be approved/denied; denial requires a reason.

Pay-period review export:
1. Admin → Pay Period Summary → load a franchise/pay period.
2. Confirm the table shows `Reported CRM Hours`, `Logged Hours`, and `Diff`, and that tutor names open daily drilldowns.
3. Use the export format picker to choose **Excel (.xlsx)** or **CSV (.csv)**, then click **Export**.
4. In Excel, verify each tutor opens with a visible summary row and collapsed child rows containing daily detail plus `Time In / Out`.
5. If tutor names contain spreadsheet metacharacters (`=`, `+`, `-`, `@`), verify exported/copied values are prefixed so Excel/Sheets treats them as text rather than formulas.

## 200-user Replit launch

- [Hardening design](docs/superpowers/specs/2026-07-12-replit-200-user-hardening-design.md)
- [Implementation plan](docs/superpowers/plans/2026-07-12-replit-200-user-hardening.md)
- [Launch runbook](docs/operations/replit-200-user-runbook.md)

Reserved VM selection, session-migration application, authenticated smoke tests, and load-test execution are human-operated steps. Agent-run verification remains mock-backed and does not connect to either production database.
