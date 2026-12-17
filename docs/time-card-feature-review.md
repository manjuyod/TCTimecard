# Time Card App feature review

Reviewed December 16, 2026 against `dev` at `4cc89eb` and the mandatory Time Snap branch. The review covers the tutor and admin routes, time calculations, settings, and reporting. Browser checks used simulated API responses. No payroll records were changed.

**Fixed on this branch.** Pay Period Summary now uses the franchise ID entered by a multi-franchise admin. The next priority is to show the minutes behind each decimal variance.

## What the app supports

| Area | What users can do |
| --- | --- |
| [Tutor dashboard](../client/src/pages/tutor/Dashboard.tsx) | Clock in and out, record breaks, see weekly, pay-period and monthly hours, and track pending variances and time off. |
| [Time entry](../client/src/pages/tutor/CalendarPage.tsx) | Compare the schedule with recorded sessions, submit manual time, and review approval status. A weekly attestation gate prompts tutors to sign the prior week. |
| [Approvals](../client/src/pages/admin/ApprovalsPage.tsx) | Review time entry variances, extra hours, and time off. Find a tutor and work date, review history, preview corrections, void or restore an entry, and export attestations. |
| [Pay Period Summary](../client/src/pages/admin/PayPeriodSummaryPage.tsx) | Compare CRM hours with approved logged hours, drill into daily differences, copy the legacy payroll table, and export Excel or CSV. |
| [Time off](../client/src/pages/tutor/TimeOffPage.tsx) and [shared PTO](../client/src/pages/admin/PtoManagementPage.tsx) | Request leave, review changes and preview PTO charges. Participating centers can manage linked accounts, shared balances, adjustments, and audits. |
| [Franchise settings](../client/src/pages/admin/SettingsPage.tsx) | Configure pay periods, timezone, notice requirements, and Time Snap where optional. Scheduled automatic clock-out is a separate setting managed outside this screen. |

## What changed on this branch

The [settings service](../server/services/franchiseSettings.ts) makes Time Snap mandatory for franchises **6, 11, 15, 16, 57, 60, 103, and 110**. All eight had it enabled at review time. A missing or disabled stored value still produces an enabled, locked setting. The API rejects a disable request before writing any part of it. Other franchises keep the existing choice.

The [clock routes](../server/routes/clock.ts) use the effective setting at each punch. A 3:59 PM arrival and a 6:06 PM departure become 4:00 PM and 6:00 PM. The original minutes remain in the audit. This does not rewrite previous punches, manually entered times, breaks, corrections, or automatic schedule-based closures.

In [Pay Period Summary](../client/src/pages/admin/PayPeriodSummaryPage.tsx), **Apply filters** previously passed the session franchise ID to the loader and bypassed the typed value. With a simulated session for franchise 1, entering 15 now requests `summary?franchiseId=15`. The report shows the applied franchise beside its dates.

For multi-franchise admins, Refresh, daily details, clipboard copy, Excel and CSV use the last successful selection. Editing the field or failing to load a different franchise leaves the displayed report tied to its original center. Copy and Export are disabled during loading. The [regression tests](../client/src/pages/admin/PayPeriodSummaryPage.test.tsx) cover switching, validation, failed requests and fixed-franchise access.

## Recommended improvements, in order

### 1. Make each variance explainable in one place

Show **+7 min (+0.12 hr)** and **+1 min (+0.02 hr)** in the daily and period views. Return integer minutes from the [hours service](../server/routes/hours.ts#L658) and format decimals at the display boundary. Add a differences-only filter and a **Review entry** link carrying the applied franchise, tutor and work date. The [management panel](../client/src/pages/admin/time-entry/TimeEntryManagementPanel.tsx#L49) already reads tutor and work date.

Show detected time, recorded time and the reason for any difference in [entry history](../client/src/pages/admin/time-entry/TimeEntryHistory.tsx). Record the effective policy at punch time and keep an audit of settings changes with actor, time, old value and new value. An unchanged punch alone cannot distinguish a disabled rule from an exact quarter-hour. Label missing historical evidence as unknown.

### 2. Make the dashboard reflect the approval queue

The [admin dashboard](../client/src/pages/admin/Dashboard.tsx#L51) counts extra hours and time off from lists capped at 200. [Approvals](../client/src/pages/admin/ApprovalsPage.tsx#L366) also has a separate time entry variance queue. In the selector-admin browser check the dashboard made no initial queue request, yet the counts started at zero.

Load the applied center on entry, distinguish unloaded counts from zero, and show server-side counts per queue with links to the corresponding tabs. Test an empty queue, a failed request, and more than 200 pending items.

### 3. Verify the CRM unit before expanding schedule formats

The [three CRM queries](../server/routes/hours.ts#L30) count distinct tutor, date and time slots as hours. [Schedule snapshots](../server/services/scheduleSnapshot.ts#L287) can use explicit start and end times or a configured slot length. This is a potential discrepancy if a slot is shorter or longer than an hour. It did not explain the December 1 differences.

Confirm whether a CRM slot always represents one billed hour. If it does, label the measure accordingly. Otherwise share one duration calculation across summary, detail and export. Cover duplicate slots, overlapping intervals and a 30-minute slot in tests.

### 4. Reduce maintenance and loading costs

- Keep the mandatory list in one server location. If assignments change frequently, consider an audited effective-date policy table. Preserve the server-side guard and read-only UI flag.
- Extract the reporting queries and spreadsheet formatting from [hours.ts](../server/routes/hours.ts) behind tests that reconcile totals across all three views. Separate settings and reporting clients from the shared [API module](../client/src/lib/api.ts) as those workflows change.
- The production build emitted about 942 kB of JavaScript in one initial bundle, about 283 kB compressed. Measure sign-in and dashboard load time, then try loading the calendar and admin-only routes on demand in [App.tsx](../client/src/App.tsx).
- Include the opt-in PostgreSQL integration tests in a Docker-enabled CI job. Report skipped counts separately so a passing default suite is easy to interpret.
