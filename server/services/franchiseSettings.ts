import type { Pool, PoolClient } from 'pg';
import { getPostgresPool } from '../db/postgres';

type Queryable = Pick<Pool | PoolClient, 'query'>;

const TIME_SNAP_REQUIRED_FRANCHISE_IDS = new Set([6, 11, 15, 16, 57, 60, 103, 110]);

export interface FranchiseSettings {
  franchiseId: number;
  autoClockOutEnabled: boolean;
  clockInTimeSnapEnabled: boolean;
  clockInTimeSnapRequired: boolean;
  timeOffNoticeRequired: boolean;
}

export interface FranchiseSettingsPatch {
  franchiseId: number;
  autoClockOutEnabled?: boolean;
  clockInTimeSnapEnabled?: boolean;
  timeOffNoticeRequired?: boolean;
}

type FranchiseSettingsRow = {
  franchiseid: number;
  auto_clock_out_enabled: boolean;
  clock_in_time_snap_enabled: boolean;
  time_off_notice_required: boolean;
};

const mapRow = (row: FranchiseSettingsRow): FranchiseSettings => {
  const franchiseId = Number(row.franchiseid);
  const clockInTimeSnapRequired = TIME_SNAP_REQUIRED_FRANCHISE_IDS.has(franchiseId);
  return {
    franchiseId,
    autoClockOutEnabled: row.auto_clock_out_enabled === true,
    clockInTimeSnapEnabled: clockInTimeSnapRequired || row.clock_in_time_snap_enabled === true,
    clockInTimeSnapRequired,
    timeOffNoticeRequired: row.time_off_notice_required !== false
  };
};

export const getFranchiseSettings = async (
  franchiseId: number,
  db: Queryable = getPostgresPool()
): Promise<FranchiseSettings> => {
  const result = await db.query<FranchiseSettingsRow>(
    `SELECT franchiseid, auto_clock_out_enabled, clock_in_time_snap_enabled, time_off_notice_required
       FROM public.franchise_payroll_settings
      WHERE franchiseid = $1
      LIMIT 1`,
    [franchiseId]
  );
  return mapRow(result.rows[0] ?? {
    franchiseid: franchiseId,
    auto_clock_out_enabled: false,
    clock_in_time_snap_enabled: false,
    time_off_notice_required: true
  });
};

export const updateFranchiseSettings = async (
  input: FranchiseSettingsPatch,
  db: Queryable = getPostgresPool()
): Promise<FranchiseSettings> => {
  const snapRequired = TIME_SNAP_REQUIRED_FRANCHISE_IDS.has(input.franchiseId);
  if (snapRequired && input.clockInTimeSnapEnabled === false) {
    throw Object.assign(new Error('Time Snap is required for this franchise.'), { status: 409 });
  }

  const result = await db.query<FranchiseSettingsRow>(
    `INSERT INTO public.franchise_payroll_settings
       (franchiseid, auto_clock_out_enabled, clock_in_time_snap_enabled, time_off_notice_required, updatedat)
     VALUES ($1, COALESCE($2, FALSE), COALESCE($3, FALSE), COALESCE($4, TRUE), NOW())
     ON CONFLICT (franchiseid) DO UPDATE
       SET auto_clock_out_enabled = COALESCE($2, franchise_payroll_settings.auto_clock_out_enabled),
           clock_in_time_snap_enabled = COALESCE($3, franchise_payroll_settings.clock_in_time_snap_enabled),
           time_off_notice_required = COALESCE($4, franchise_payroll_settings.time_off_notice_required),
           updatedat = NOW()
     RETURNING franchiseid, auto_clock_out_enabled, clock_in_time_snap_enabled, time_off_notice_required`,
    [
      input.franchiseId,
      input.autoClockOutEnabled ?? null,
      snapRequired ? true : input.clockInTimeSnapEnabled ?? null,
      input.timeOffNoticeRequired ?? null
    ]
  );
  return mapRow(result.rows[0]);
};
