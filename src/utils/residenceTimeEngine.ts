import type { NightOutTier, ResidenceZone, ServiceType, YMD } from '../types/models';
import { addDaysYmd, daysBetween, isValidYmd } from './taipeiTime';

/**
 * 三級居住地離收假時段與取消提早假覆寫／還原引擎（SPEC §5.1、§5.3）：
 * - 駐地縣市（LOCAL_COUNTY）：前一日 16:00 ～ 末日隔日 07:30
 * - 鄰近縣市（NEARBY_COUNTY）：前一日 15:00 ～ 末日隔日 09:00
 * - 其他縣市（FAR_COUNTY）：前一日 12:00 ～ 末日隔日 12:00。
 * - 收假多請 0.5 日（連長規定）：07:30、09:00 收假者改中午 12:00 收假；其他縣市原 12:00 收假者改 16:00 收假。
 * - 放假多請 0.5 日（連長規定）：前一日 16:00、15:00 放假者改前一日 12:00 放；其他縣市原 12:00 放者改前一日 08:00 放。
 * - 起假時間依身分別（經連長核定後才套用；未核定照駐地縣市保底 16:00）：
 *   義務役一律前一日 16:00 放（不管住哪裡）；志願役僅外散身分別住駐地縣市前一日 15:00 放；志願役外宿身分別住駐地縣市 16:00。收假一律照居住地。
 * - 取消提早假（CANCEL_EARLY_LEAVE）：
 *   整日假砍掉前一日提早假，一律改休假首日上午 08:00 放假（週五晚、週六早點名算在營），收假維持原居住地時間；
 *   若核准固定扣 0.5 日恢復福利（restoredEarlyLeave = true），則還原為原居住地前一日提早假時間。
 */
export interface ResidenceRuleSpec {
  earlyDepartTime: string;
  returnTime: string;
  tailHalfDayReturnTime: string;
}

export const RESIDENCE_TIME_SPECS: Record<ResidenceZone, ResidenceRuleSpec> = {
  LOCAL_COUNTY: { earlyDepartTime: '16:00', returnTime: '07:30', tailHalfDayReturnTime: '12:00' },
  NEARBY_COUNTY: { earlyDepartTime: '15:00', returnTime: '09:00', tailHalfDayReturnTime: '12:00' },
  FAR_COUNTY: { earlyDepartTime: '12:00', returnTime: '12:00', tailHalfDayReturnTime: '16:00' },
};

export interface ResidenceWindowInput {
  leaveStartDate: YMD;
  leaveEndDate: YMD;
  scheduledDays: number;
  /** 一律傳入經 effectiveProfileResolver 保底後的居住地（未核定人員為 LOCAL_COUNTY） */
  residenceZone: ResidenceZone;
  cancelEarlyLeaveApplied: boolean;
  restoredEarlyLeave: boolean;
  /** 起假身分別（resolveDepartIdentity 算出）：義務役一律 16:00；志願役僅外散住駐地縣市 15:00 */
  departIdentity?: DepartIdentity | null;
  /** 放假那天多請 0.5 日（提早半天出營） */
  headHalfDay?: boolean;
  /** 收假那天多請 0.5 日；未指定時由 scheduledDays = 日曆天數 + 0.5 推得（週表沿用） */
  tailHalfDay?: boolean;
}

/** 放假多請 0.5 日的出營時間：原 16:00／15:00 放者改 12:00；原 12:00 放者改 08:00 */
export function headHalfDepartTime(normalDepart: string): string {
  return normalDepart <= '12:00' ? '08:00' : '12:00';
}

export type DepartIdentity = 'CONSCRIPT' | 'VOLUNTEER_PASS_ONLY' | 'VOLUNTEER_STAY';

/** 起假身分別：已核定之義務役／志願役僅外散／志願役外宿；未核定回傳 null（照駐地縣市保底） */
export function resolveDepartIdentity(p: { serviceType?: ServiceType | null; nightOutTier?: NightOutTier | null; isApproved?: boolean }): DepartIdentity | null {
  if (p.isApproved === false) return null;
  if (p.serviceType === 'CONSCRIPT') return 'CONSCRIPT';
  return p.nightOutTier === 'STAY_ELIGIBLE' ? 'VOLUNTEER_STAY' : 'VOLUNTEER_PASS_ONLY';
}

/** 依身分別與居住地決定前一日放假時間 */
export function departTimeFor(zone: ResidenceZone, identity: DepartIdentity | null | undefined): string {
  if (identity === 'CONSCRIPT') return '16:00';
  if (identity === 'VOLUNTEER_PASS_ONLY' && zone === 'LOCAL_COUNTY') return '15:00';
  return RESIDENCE_TIME_SPECS[zone].earlyDepartTime;
}

export interface ResidenceWindowResult {
  startAt: string;
  endAt: string;
  earlyLeaveCutTo0800: boolean;
  tailHalfDayExtended: boolean;
  headHalfDayExtended: boolean;
  calendarDays: number;
}

export function computeResidenceWindow(input: ResidenceWindowInput): ResidenceWindowResult {
  if (!isValidYmd(input.leaveStartDate) || !isValidYmd(input.leaveEndDate)) {
    throw new Error('休假起訖日期格式錯誤');
  }
  const calendarDays = daysBetween(input.leaveStartDate, input.leaveEndDate) + 1;
  if (calendarDays < 1) throw new Error('休假迄日不可早於起日');
  if (input.scheduledDays <= 0 || (input.scheduledDays * 2) % 1 !== 0) {
    throw new Error('排休天數須為 0.5 的正倍數');
  }

  const spec = RESIDENCE_TIME_SPECS[input.residenceZone];
  const returnDate = addDaysYmd(input.leaveEndDate, 1);

  // 半日假（0.5 日）：當日 12:00 放 ～ 隔日居住地收假時間（不受前一日提早假影響）
  if (input.scheduledDays === 0.5) {
    return {
      startAt: `${input.leaveStartDate}T12:00:00+08:00`,
      endAt: `${returnDate}T${spec.returnTime}:00+08:00`,
      earlyLeaveCutTo0800: false,
      tailHalfDayExtended: false,
      headHalfDayExtended: false,
      calendarDays,
    };
  }

  const earlyCut = input.cancelEarlyLeaveApplied && !input.restoredEarlyLeave;
  const departDate = earlyCut ? input.leaveStartDate : addDaysYmd(input.leaveStartDate, -1);
  const zoneDepart = departTimeFor(input.residenceZone, input.departIdentity);
  // 放假多請半天（取消提早假期間不適用，改用扣 0.5 日恢復提早假）
  const headHalfDayExtended = Boolean(input.headHalfDay) && !earlyCut;
  const departTime = earlyCut ? '08:00' : headHalfDayExtended ? headHalfDepartTime(zoneDepart) : zoneDepart;

  // 收假多請半天（例如駐地縣市 2 日例假 + 0.5 日 = 2.5 日 → 隔日 12:00 收假；其他縣市 → 隔日 16:00）
  const tailHalfDayExtended = input.tailHalfDay
    ?? Math.abs(input.scheduledDays - (calendarDays + 0.5 + (input.headHalfDay ? 0.5 : 0))) < 1e-6;
  const returnTime = tailHalfDayExtended ? spec.tailHalfDayReturnTime : spec.returnTime;

  return {
    startAt: `${departDate}T${departTime}:00+08:00`,
    endAt: `${returnDate}T${returnTime}:00+08:00`,
    earlyLeaveCutTo0800: earlyCut,
    tailHalfDayExtended,
    headHalfDayExtended,
    calendarDays,
  };
}
