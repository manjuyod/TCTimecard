import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { types } from 'pg';
import { setMssqlPoolOverride } from '../db/mssql';
import { setPostgresPoolOverride } from '../db/postgres';
import clockRoutes from '../routes/clock';
import type { TimeEntryDayRow } from '../services/clockOutFinalization';

afterEach(() => {
  setMssqlPoolOverride(undefined);
  setPostgresPoolOverride(undefined);
});

const createApp = (franchiseId = 7) => {
  const now = new Date().toISOString();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as {
      session: { auth: Record<string, unknown>; save: (callback?: (error?: Error) => void) => void };
    }).session = {
      auth: {
        accountType: 'TUTOR', accountId: 42, franchiseId,
        displayName: 'Time Snap Tutor', createdAt: now, lastSeenAt: now
      },
      save: (callback) => callback?.()
    };
    next();
  });
  app.use('/api', clockRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal server error' });
  });
  return app;
};

const withServer = async <T>(app: express.Express, run: (baseUrl: string) => Promise<T>): Promise<T> => {
  const server = await new Promise<ReturnType<express.Express['listen']>>((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  try {
    const address = server.address() as AddressInfo;
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
};

const payrollSettingsRow = (clockInTimeSnapEnabled: boolean, franchiseId = 7) => ({
  franchiseid: franchiseId,
  policytype: 'strict_approval',
  timezone: 'America/Los_Angeles',
  pay_period_type: 'weekly',
  auto_email_enabled: false,
  custom_period_1_start_day: null,
  custom_period_1_end_day: null,
  custom_period_2_start_day: null,
  custom_period_2_end_day: null,
  auto_clock_out_enabled: false,
  clock_in_time_snap_enabled: clockInTimeSnapEnabled
});

const createClockInHarness = (options: {
  franchiseId?: number;
  clockInTimeSnapEnabled: boolean;
  missingAttestationWeekEnd?: string;
  usePostgresDateParser?: boolean;
}) => {
  const franchiseId = options.franchiseId ?? 7;
  const workDate = '2026-08-01';
  const databaseWorkDate = options.usePostgresDateParser
    ? types.getTypeParser(types.builtins.DATE)(workDate)
    : workDate;
  let day: TimeEntryDayRow = {
    id: 55,
    franchiseid: franchiseId,
    tutorid: 42,
    work_date: databaseWorkDate,
    timezone: 'America/Los_Angeles',
    status: 'draft',
    clock_state: 0,
    schedule_snapshot: null,
    comparison: null,
    submitted_at: null,
    decided_by: null,
    decided_at: null,
    decision_reason: null,
    created_at: '2026-08-01T15:00:00.000Z',
    updated_at: '2026-08-01T15:00:00.000Z'
  };
  let insertedStartAt: string | null = null;
  let openSession: { id: number; start_at: string } | null = null;
  let auditMetadata: Record<string, unknown> | null = null;
  let scheduleQueries = 0;
  let dayInserts = 0;
  let clientAttestationQueries = 0;
  let poolAttestationQueries = 0;

  const client = {
    async query(sqlText: string, params: unknown[] = []) {
      if (sqlText === 'BEGIN' || sqlText === 'COMMIT' || sqlText === 'ROLLBACK') {
        return { rowCount: 0, rows: [] };
      }
      if (sqlText.includes('FROM public.weekly_attestations')) {
        clientAttestationQueries += 1;
        return params[2] === options.missingAttestationWeekEnd
          ? { rowCount: 0, rows: [] }
          : { rowCount: 1, rows: [{ exists: 1 }] };
      }
      if (sqlText.includes('INSERT INTO public.time_entry_days')) {
        dayInserts += 1;
        return { rowCount: 0, rows: [] };
      }
      if (sqlText.includes('FROM public.time_entry_days') && sqlText.includes('FOR UPDATE')) {
        const matchesCurrentDate = params[2] === workDate;
        const selectsOpenDay = sqlText.includes('end_at IS NULL') && openSession !== null;
        return matchesCurrentDate || selectsOpenDay
          ? { rowCount: 1, rows: [{ ...day }] }
          : { rowCount: 0, rows: [] };
      }
      if (sqlText.includes('FROM public.time_entry_sessions') && sqlText.includes('end_at IS NULL')) {
        return openSession
          ? { rowCount: 1, rows: [{ ...openSession }] }
          : { rowCount: 0, rows: [] };
      }
      if (sqlText.includes('FROM public.time_entry_breaks') && sqlText.includes('ANY($1::int[])')) {
        return { rowCount: 0, rows: [] };
      }
      if (sqlText.includes('MAX(sort_order)')) {
        return { rowCount: 1, rows: [{ next_sort_order: 0 }] };
      }
      if (sqlText.includes('INSERT INTO public.time_entry_sessions')) {
        insertedStartAt = params.find((value) => typeof value === 'string' && value.includes('T')) as string
          ?? '2026-08-01T15:52:00.000Z';
        openSession = { id: 99, start_at: insertedStartAt };
        return { rowCount: 1, rows: [{ ...openSession }] };
      }
      if (sqlText.includes('UPDATE public.time_entry_days') && sqlText.includes('SET clock_state = 1')) {
        day = { ...day, clock_state: 1 };
        return { rowCount: 1, rows: [{ ...day }] };
      }
      if (sqlText.includes('INSERT INTO public.time_entry_audit')) {
        auditMetadata = params[6] as Record<string, unknown>;
        return { rowCount: 1, rows: [] };
      }
      throw new Error(`Unexpected client query: ${sqlText}`);
    },
    release() {
      return undefined;
    }
  };

  setPostgresPoolOverride({
    async query(sqlText: string, params: unknown[] = []) {
      if (sqlText.includes('franchise_payroll_settings')) {
        return { rowCount: 1, rows: [payrollSettingsRow(options.clockInTimeSnapEnabled, franchiseId)] };
      }
      if (sqlText.includes('FROM franchise_pay_period_overrides')) {
        return { rowCount: 0, rows: [] };
      }
      if (sqlText.includes('FROM public.weekly_attestations')) {
        poolAttestationQueries += 1;
        return params[2] === options.missingAttestationWeekEnd
          ? { rowCount: 0, rows: [] }
          : { rowCount: 1, rows: [{ exists: 1 }] };
      }
      if (sqlText.includes('FROM public.time_entry_days')) {
        const matchesCurrentDate = params[2] === workDate;
        const selectsOpenDay = sqlText.includes('end_at IS NULL') && openSession !== null;
        return matchesCurrentDate || selectsOpenDay
          ? { rowCount: 1, rows: [{ ...day }] }
          : { rowCount: 0, rows: [] };
      }
      throw new Error(`Unexpected pool query: ${sqlText}`);
    },
    async connect() {
      return client;
    }
  } as never);

  setMssqlPoolOverride({
    request() {
      return {
        input() {
          return this;
        },
        async query() {
          scheduleQueries += 1;
          return {
            recordset: [{
              FranchiseID: franchiseId,
              TutorID: 42,
              WorkDate: workDate,
              TimeID: 10,
              TimeLabel: '9:00 AM - 10:00 AM'
            }]
          };
        }
      };
    }
  } as never);

  return {
    app: createApp(franchiseId),
    insertedStartAt: () => insertedStartAt,
    auditMetadata: () => auditMetadata,
    scheduleQueries: () => scheduleQueries,
    dayInserts: () => dayInserts,
    clientAttestationQueries: () => clientAttestationQueries,
    poolAttestationQueries: () => poolAttestationQueries
  };
};

test('enabled Time Snap records the nearest quarter-hour with auditable detected time', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-01T15:53:45.000Z') });
  const harness = createClockInHarness({ clockInTimeSnapEnabled: true });

  await withServer(harness.app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/clock/me/in`, { method: 'POST' });
    const body = await response.json() as { state?: { startedAt?: string } };
    assert.equal(response.status, 201, JSON.stringify(body));
    assert.equal(body.state?.startedAt, '2026-08-01T16:00:00.000Z');
  });

  assert.equal(harness.insertedStartAt(), '2026-08-01T16:00:00.000Z');
  assert.equal(harness.scheduleQueries(), 0);
  assert.equal(harness.auditMetadata()?.detectedAt, '2026-08-01T15:53:00.000Z');
  assert.equal(harness.auditMetadata()?.startedAt, '2026-08-01T16:00:00.000Z');
  assert.equal(harness.auditMetadata()?.timeSnapApplied, true);
  assert.equal(harness.auditMetadata()?.snapTargetAt, '2026-08-01T16:00:00.000Z');
  assert.equal(harness.clientAttestationQueries(), 1);
  assert.equal(harness.poolAttestationQueries(), 0);
});

test('enabled Time Snap uses quarter-hours without requiring a matching schedule start', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-01T16:08:45.000Z') });
  const harness = createClockInHarness({ clockInTimeSnapEnabled: true });

  await withServer(harness.app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/clock/me/in`, { method: 'POST' });
    const body = await response.json() as { state?: { startedAt?: string } };
    assert.equal(response.status, 201, JSON.stringify(body));
    assert.equal(body.state?.startedAt, '2026-08-01T16:15:00.000Z');
  });

  assert.equal(harness.insertedStartAt(), '2026-08-01T16:15:00.000Z');
  assert.equal(harness.scheduleQueries(), 0);
  assert.equal(harness.auditMetadata()?.snapTargetAt, '2026-08-01T16:15:00.000Z');
});

test('a clock-in snapped across local midnight remains the active entry day after midnight', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-02T06:53:45.000Z') });
  const harness = createClockInHarness({
    clockInTimeSnapEnabled: true,
    missingAttestationWeekEnd: '2026-08-01'
  });

  await withServer(harness.app, async (baseUrl) => {
    const clockIn = await fetch(`${baseUrl}/api/clock/me/in`, { method: 'POST' });
    assert.equal(clockIn.status, 201, JSON.stringify(await clockIn.json()));
    assert.equal(harness.insertedStartAt(), '2026-08-02T07:00:00.000Z');

    t.mock.timers.setTime(new Date('2026-08-02T07:01:00.000Z').getTime());
    const stateResponse = await fetch(`${baseUrl}/api/clock/me/state`);
    const body = await stateResponse.json() as {
      state?: {
        workDate?: string;
        clockState?: number;
        openSessionId?: number;
        startedAt?: string;
        attestationBlocking?: boolean;
      };
    };

    assert.equal(stateResponse.status, 200, JSON.stringify(body));
    assert.equal(body.state?.workDate, '2026-08-01');
    assert.equal(body.state?.clockState, 1);
    assert.equal(body.state?.openSessionId, 99);
    assert.equal(body.state?.startedAt, '2026-08-02T07:00:00.000Z');
    assert.equal(body.state?.attestationBlocking, false);

    const duplicateClockIn = await fetch(`${baseUrl}/api/clock/me/in`, { method: 'POST' });
    const duplicateBody = await duplicateClockIn.json() as { state?: { workDate?: string; openSessionId?: number } };
    assert.equal(duplicateClockIn.status, 200, JSON.stringify(duplicateBody));
    assert.equal(duplicateBody.state?.workDate, '2026-08-01');
    assert.equal(duplicateBody.state?.openSessionId, 99);
    assert.equal(harness.dayInserts(), 1);
  });
});

test('clock state accepts PostgreSQL DATE parser output for an active entry day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-02T06:53:45.000Z') });
  const harness = createClockInHarness({
    clockInTimeSnapEnabled: true,
    missingAttestationWeekEnd: '2026-08-01',
    usePostgresDateParser: true
  });

  await withServer(harness.app, async (baseUrl) => {
    const clockInResponse = await fetch(`${baseUrl}/api/clock/me/in`, { method: 'POST' });
    assert.equal(clockInResponse.status, 201, JSON.stringify(await clockInResponse.json()));

    t.mock.timers.setTime(new Date('2026-08-02T07:01:00.000Z').getTime());
    const stateResponse = await fetch(`${baseUrl}/api/clock/me/state`);
    const body = await stateResponse.json() as {
      error?: string;
      state?: { workDate?: string; clockState?: number; openSessionId?: number };
    };

    assert.equal(stateResponse.status, 200, body.error);
    assert.equal(body.state?.workDate, '2026-08-01');
    assert.equal(body.state?.clockState, 1);
    assert.equal(body.state?.openSessionId, 99);
  });
});

test('mandatory Time Snap rounds a 3:59 PM clock-in even with a disabled stored flag', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-01T22:59:19.000Z') });
  const harness = createClockInHarness({ franchiseId: 15, clockInTimeSnapEnabled: false });
  await withServer(harness.app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/clock/me/in`, { method: 'POST' });
    assert.equal(response.status, 201);
  });
  assert.equal(harness.insertedStartAt(), '2026-08-01T23:00:00.000Z');
  assert.equal(harness.auditMetadata()?.detectedAt, '2026-08-01T22:59:00.000Z');
  assert.equal(harness.auditMetadata()?.timeSnapApplied, true);
});

test('disabled Time Snap records the actual minute without querying schedules', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-01T15:52:45.000Z') });
  const harness = createClockInHarness({ clockInTimeSnapEnabled: false });

  await withServer(harness.app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/clock/me/in`, { method: 'POST' });
    const body = await response.json() as { state?: { startedAt?: string } };
    assert.equal(response.status, 201, JSON.stringify(body));
    assert.equal(body.state?.startedAt, '2026-08-01T15:52:00.000Z');
  });

  assert.equal(harness.scheduleQueries(), 0);
  assert.equal(harness.auditMetadata()?.timeSnapApplied, false);
});

test('a new-workweek break start without an open entry remains attestation-blocked', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-02T07:01:00.000Z') });
  const harness = createClockInHarness({
    clockInTimeSnapEnabled: true,
    missingAttestationWeekEnd: '2026-08-01'
  });

  await withServer(harness.app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/clock/me/break/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ breakType: 'lunch' })
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: 'Weekly attestation is required before entering time for the new workweek.',
      missingWeekEnd: '2026-08-01'
    });
  });
});

test('a new-workweek clock-in without an open entry remains attestation-blocked', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-02T07:01:00.000Z') });
  const harness = createClockInHarness({
    clockInTimeSnapEnabled: true,
    missingAttestationWeekEnd: '2026-08-01'
  });

  await withServer(harness.app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/clock/me/in`, { method: 'POST' });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: 'Weekly attestation is required before entering time for the new workweek.',
      missingWeekEnd: '2026-08-01'
    });
  });

  assert.equal(harness.dayInserts(), 0);
});

test('break start before a future snapped session is rejected without mutation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-01T15:55:00.000Z') });
  const workDate = '2026-08-01';
  const transactions: string[] = [];
  let auditInserted = false;
  const dayRow: TimeEntryDayRow = {
    id: 55, franchiseid: 7, tutorid: 42, work_date: workDate,
    timezone: 'America/Los_Angeles', status: 'draft', clock_state: 1,
    schedule_snapshot: null, comparison: null, submitted_at: null,
    decided_by: null, decided_at: null, decision_reason: null,
    created_at: '2026-08-01T15:52:00.000Z', updated_at: '2026-08-01T15:52:00.000Z'
  };
  const breakRow = {
    id: 70, entry_day_id: 55, time_entry_session_id: 99,
    franchiseid: 7, tutorid: 42, break_type: 'lunch', pay_treatment: 'unpaid',
    start_time: '2026-08-01T15:55:00.000Z', end_time: null,
    duration_minutes: 0, source: 'employee', status: 'active', note: null,
    created_at: '2026-08-01T15:55:00.000Z', updated_at: '2026-08-01T15:55:00.000Z'
  };
  const client = {
    async query(sqlText: string) {
      if (sqlText === 'BEGIN' || sqlText === 'COMMIT' || sqlText === 'ROLLBACK') {
        transactions.push(sqlText);
        return { rowCount: 0, rows: [] };
      }
      if (sqlText.includes('FROM public.weekly_attestations')) {
        return { rowCount: 1, rows: [{ exists: 1 }] };
      }
      if (sqlText.includes('FROM public.time_entry_days') && sqlText.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [dayRow] };
      }
      if (sqlText.includes('FROM public.time_entry_sessions') && sqlText.includes('end_at IS NULL')) {
        return { rowCount: 1, rows: [{ id: 99, start_at: '2026-08-01T16:00:00.000Z' }] };
      }
      if (sqlText.includes('FROM public.time_entry_breaks') && sqlText.includes("status = 'active'")) {
        return { rowCount: 0, rows: [] };
      }
      if (sqlText.includes('INSERT INTO public.time_entry_breaks')) {
        const guarded = /WHERE DATE_TRUNC\('minute', NOW\(\)\) >= \$7::timestamptz/i.test(sqlText);
        return guarded ? { rowCount: 0, rows: [] } : { rowCount: 1, rows: [breakRow] };
      }
      if (sqlText.includes('INSERT INTO public.time_entry_audit')) {
        auditInserted = true;
        return { rowCount: 1, rows: [] };
      }
      if (sqlText.includes('FROM public.time_entry_breaks') && sqlText.includes('ANY($1::int[])')) {
        return { rowCount: 1, rows: [breakRow] };
      }
      throw new Error(`Unexpected client query: ${sqlText}`);
    },
    release() {
      return undefined;
    }
  };
  setPostgresPoolOverride({
    async query(sqlText: string) {
      if (sqlText.includes('franchise_payroll_settings')) {
        return { rowCount: 1, rows: [payrollSettingsRow(true)] };
      }
      if (sqlText.includes('FROM franchise_pay_period_overrides')) return { rowCount: 0, rows: [] };
      if (sqlText.includes('FROM public.weekly_attestations')) return { rowCount: 1, rows: [{ exists: 1 }] };
      throw new Error(`Unexpected pool query: ${sqlText}`);
    },
    async connect() {
      return client;
    }
  } as never);

  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/clock/me/break/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ breakType: 'lunch' })
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: 'A break cannot start before your recorded clock-in time.'
    });
  });
  assert.equal(auditInserted, false);
  assert.equal(transactions[transactions.length - 1], 'ROLLBACK');
});
