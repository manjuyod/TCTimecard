import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getFranchiseSettings,
  updateFranchiseSettings
} from '../services/franchiseSettings';

test('missing franchise settings keep automatic features disabled and require time-off notice', async () => {
  const db = {
    query: async () => ({ rowCount: 0, rows: [] })
  };

  assert.deepEqual(await getFranchiseSettings(77, db as never), {
    franchiseId: 77,
    autoClockOutEnabled: false,
    clockInTimeSnapEnabled: false,
    clockInTimeSnapRequired: false,
    timeOffNoticeRequired: true
  });
});

test('mandatory franchises always snap, including missing settings and stale disabled rows', async () => {
  for (const franchiseId of [6, 11, 15, 16, 57, 60, 103, 110]) {
    for (const rows of [[], [{
      franchiseid: franchiseId, auto_clock_out_enabled: false,
      clock_in_time_snap_enabled: false, time_off_notice_required: true
    }]]) {
      const db = { query: async () => ({ rowCount: rows.length, rows }) };
      const settings = await getFranchiseSettings(franchiseId, db as never);
      assert.equal(settings.clockInTimeSnapEnabled, true, `franchise ${franchiseId}`);
      assert.equal(settings.clockInTimeSnapRequired, true, `franchise ${franchiseId}`);
    }
  }
});

test('stored franchise settings flags are mapped from PostgreSQL', async () => {
  const db = {
    query: async () => ({
      rowCount: 1,
      rows: [{
        franchiseid: 77,
        auto_clock_out_enabled: true,
        clock_in_time_snap_enabled: true,
        time_off_notice_required: false
      }]
    })
  };

  assert.deepEqual(await getFranchiseSettings(77, db as never), {
    franchiseId: 77,
    autoClockOutEnabled: true,
    clockInTimeSnapEnabled: true,
    clockInTimeSnapRequired: false,
    timeOffNoticeRequired: false
  });
});

test('partial settings update preserves omitted values atomically', async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return {
        rowCount: 1,
        rows: [{
          franchiseid: 77,
          auto_clock_out_enabled: true,
          clock_in_time_snap_enabled: true,
          time_off_notice_required: false
        }]
      };
    }
  };

  const result = await updateFranchiseSettings(
    { franchiseId: 77, clockInTimeSnapEnabled: true },
    db as never
  );

  assert.deepEqual(calls[0]?.params, [77, null, true, null]);
  assert.match(calls[0]?.sql ?? '', /ON CONFLICT \(franchiseid\)/i);
  assert.match(calls[0]?.sql ?? '', /COALESCE\(\$2, franchise_payroll_settings\.auto_clock_out_enabled\)/i);
  assert.match(calls[0]?.sql ?? '', /COALESCE\(\$3, franchise_payroll_settings\.clock_in_time_snap_enabled\)/i);
  assert.match(calls[0]?.sql ?? '', /COALESCE\(\$4, franchise_payroll_settings\.time_off_notice_required\)/i);
  assert.deepEqual(result, {
    franchiseId: 77,
    autoClockOutEnabled: true,
    clockInTimeSnapEnabled: true,
    clockInTimeSnapRequired: false,
    timeOffNoticeRequired: false
  });
});
