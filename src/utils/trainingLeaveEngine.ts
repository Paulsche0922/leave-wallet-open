import type { ResidenceZone, YMD } from '../types/models';
import { getNationalHolidaySetForRange } from './nationalHolidays';
import { computeResidenceWindow, type DepartIdentity, type ResidenceWindowResult } from './residenceTimeEngine';
import { addDaysYmd, isValidYmd, isWeekendYmd } from './taipeiTime';

/**
 * 結訓假引擎（SPEC §5.2、AGENTS §2.6）：
 * 1. 起假日期強制鎖定為「結訓生效日隔日」（addDaysYmd(trainingEndDate, 1)），且強制連續排休、不可拆段。
 * 2. 撞週末例假或國定假日直接被吃掉（不順延迄日、不產生補假）。
 */
export interface TrainingLeaveInput {
  trainingEndDate: YMD;
  grantedDays: number;
  residenceZone: ResidenceZone;
  cancelEarlyLeaveApplied: boolean;
  restoredEarlyLeave: boolean;
  /** 起假身分別 */
  departIdentity?: DepartIdentity | null;
  holidays?: ReadonlySet<YMD>;
}

export interface TrainingLeaveResult {
  ok: boolean;
  errors: string[];
  leaveStartDate: YMD;
  leaveEndDate: YMD;
  grantedDays: number;
  eatenHolidayDays: number;
  eatenDates: YMD[];
  compensatoryGenerated: 0;
  window: ResidenceWindowResult | null;
  summaryText: string;
}

export function computeTrainingEndLeave(input: TrainingLeaveInput): TrainingLeaveResult {
  const errors: string[] = [];
  if (!isValidYmd(input.trainingEndDate)) {
    errors.push('請填寫有效的結訓生效日期（YYYY-MM-DD）');
  }
  if (!Number.isFinite(input.grantedDays) || input.grantedDays < 0.5 || (input.grantedDays * 2) % 1 !== 0) {
    errors.push('核定結訓假日數須為 0.5 的正倍數（至少 0.5 日）');
  }
  if (errors.length > 0) {
    return {
      ok: false, errors, leaveStartDate: '', leaveEndDate: '', grantedDays: input.grantedDays,
      eatenHolidayDays: 0, eatenDates: [], compensatoryGenerated: 0, window: null, summaryText: '',
    };
  }

  const leaveStartDate = addDaysYmd(input.trainingEndDate, 1);
  const calendarSpan = Math.ceil(input.grantedDays);
  const leaveEndDate = addDaysYmd(leaveStartDate, calendarSpan - 1);
  const holidays = input.holidays ?? getNationalHolidaySetForRange(leaveStartDate, leaveEndDate);

  let eatenHolidayDays = 0;
  const eatenDates: YMD[] = [];
  let remainingToAssign = input.grantedDays;

  for (let i = 0; i < calendarSpan; i++) {
    const d = addDaysYmd(leaveStartDate, i);
    const slice = Math.min(1, remainingToAssign);
    remainingToAssign = Math.round((remainingToAssign - slice) * 2) / 2;
    if (isWeekendYmd(d) || holidays.has(d)) {
      eatenHolidayDays = Math.round((eatenHolidayDays + slice) * 2) / 2;
      eatenDates.push(d);
    }
  }

  const window = computeResidenceWindow({
    leaveStartDate,
    leaveEndDate,
    scheduledDays: input.grantedDays,
    residenceZone: input.residenceZone,
    departIdentity: input.departIdentity,
    cancelEarlyLeaveApplied: input.cancelEarlyLeaveApplied,
    restoredEarlyLeave: input.restoredEarlyLeave,
  });

  const summaryText = eatenHolidayDays > 0
    ? `結訓隔日強制連續：${leaveStartDate} ～ ${leaveEndDate}（核給 ${input.grantedDays} 日；其中撞週末／國定假日 ${eatenHolidayDays} 日 [${eatenDates.join('、')}] 依規直接吃掉，不順延、不補假）`
    : `結訓隔日強制連續：${leaveStartDate} ～ ${leaveEndDate}（核給 ${input.grantedDays} 日，期間無撞例假）`;

  return {
    ok: true,
    errors: [],
    leaveStartDate,
    leaveEndDate,
    grantedDays: input.grantedDays,
    eatenHolidayDays,
    eatenDates,
    compensatoryGenerated: 0,
    window,
    summaryText,
  };
}
