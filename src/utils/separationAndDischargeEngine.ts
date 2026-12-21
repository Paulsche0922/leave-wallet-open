import type { YMD } from '../types/models';
import { countRedDaysBetween, daysBetween, isValidYmd } from './taipeiTime';
import { isRuleConfirmed, type RuleStatusMap } from '../constants/leaveRulesHelp';

/**
 * 退伍前可休假核算與「欠假留守還假警告」（SPEC §3.3、AGENTS §2.4）。
 * - 警告條件：（欠預假 > 0 或 有未執行禁足）且（距退伍 ≤ 60 日 或 剩餘紅字假日 ≤ 欠假＋禁足＋2 日緩衝）。
 * - 觸發時 lockAdvanceLeave = true（之後的預假申請一律拒絕）。
 * - 退伍前 180 日內另看「還還得完嗎」：剩餘紅字假日扣掉已欠與緩衝後沒空間了，沒欠假也鎖預假（退伍前要歸零）。
 * - 國定假日清單、年中退伍慰假按比例屬「待確認規則」，未確認前：
 *   紅字假日只計週六日；慰假不折算，並在 notes 標示為試算。
 */
export const DISCHARGE_WARNING_DAYS = 60;
export const DISCHARGE_SAFETY_BUFFER_DAYS = 2;
/** 退伍前幾日開始在首頁提醒本人、人事看板標示 */
export const DISCHARGE_NOTICE_DAYS = 180;

export interface DischargeInput {
  today: YMD;
  expectedDischargeDate: YMD | null;
  comfortRemaining: number;
  compensatory: number;
  honor: number;
  advanceDebt: number;
  unexecutedConfinementDays: number;
  holidays?: readonly YMD[];
  rules?: RuleStatusMap;
}

export interface DischargeResult {
  hasDischargeDate: boolean;
  alreadyDischarged: boolean;
  daysUntilDischarge: number | null;
  redDaysBeforeDischarge: number;
  comfortRemaining: number;
  compensatory: number;
  honor: number;
  estimatedRemainingLeave: number;
  owedDays: number;
  hasUnpaidAdvanceDebtWarning: boolean;
  lockAdvanceLeave: boolean;
  /** 退伍前還能再新增幾日預假（紅字假日還得完的上限）；沒填退伍日為 null */
  advanceRoomDays: number | null;
  /** 只靠紅字假日已還不完時：最多還能休幾日自己的慰／補／榮譽假（其餘要留著折抵欠假）；還得完為 null */
  savingsRoomDays: number | null;
  triggeredBy: ('WITHIN_60_DAYS' | 'RED_DAYS_INSUFFICIENT')[];
  warningText: string | null;
  notes: string[];
}

export function computeDischarge(input: DischargeInput): DischargeResult {
  const notes: string[] = [];
  const rules = input.rules ?? {};
  const owedDays = Math.max(0, input.advanceDebt) + Math.max(0, input.unexecutedConfinementDays);
  const base = {
    comfortRemaining: Math.max(0, input.comfortRemaining),
    compensatory: Math.max(0, input.compensatory),
    honor: Math.max(0, input.honor),
    owedDays,
  };
  if (!input.expectedDischargeDate || !isValidYmd(input.expectedDischargeDate)) {
    return {
      ...base, hasDischargeDate: false, alreadyDischarged: false, daysUntilDischarge: null, redDaysBeforeDischarge: 0,
      estimatedRemainingLeave: 0, hasUnpaidAdvanceDebtWarning: false, lockAdvanceLeave: false, advanceRoomDays: null, savingsRoomDays: null, triggeredBy: [],
      warningText: null, notes: ['未設定預計退伍日'],
    };
  }

  const days = daysBetween(input.today, input.expectedDischargeDate);
  const holidaysConfirmed = isRuleConfirmed('PENDING_NATIONAL_HOLIDAYS', rules);
  const holidaySet = new Set(holidaysConfirmed ? (input.holidays ?? []) : []);
  if (!holidaysConfirmed) notes.push('國定假日清單待確認：紅字假日暫只計週六日（試算）');
  if (!isRuleConfirmed('PENDING_DISCHARGE_PRORATION', rules)) notes.push('年中退伍慰假按比例計算方式待確認：慰假以帳上剩餘計（試算）');

  const redDays = days > 0 ? countRedDaysBetween(input.today, input.expectedDischargeDate, holidaySet) : 0;
  const estimated = base.comfortRemaining + base.compensatory + base.honor + redDays;

  const triggeredBy: DischargeResult['triggeredBy'] = [];
  if (owedDays > 0 && days >= 0) {
    if (days <= DISCHARGE_WARNING_DAYS) triggeredBy.push('WITHIN_60_DAYS');
    if (redDays <= owedDays + DISCHARGE_SAFETY_BUFFER_DAYS) triggeredBy.push('RED_DAYS_INSUFFICIENT');
  }
  const warn = triggeredBy.length > 0;
  const advanceRoomDays = Math.max(0, redDays - DISCHARGE_SAFETY_BUFFER_DAYS - owedDays);
  const savingsRoomDays = owedDays > redDays ? Math.max(0, estimated - owedDays) : null;
  const ymdSlash = input.expectedDischargeDate.replaceAll('-', '/');
  return {
    ...base,
    hasDischargeDate: true,
    alreadyDischarged: days < 0,
    daysUntilDischarge: days,
    redDaysBeforeDischarge: redDays,
    estimatedRemainingLeave: estimated,
    hasUnpaidAdvanceDebtWarning: warn,
    lockAdvanceLeave: warn || (days <= DISCHARGE_NOTICE_DAYS && advanceRoomDays <= 0),
    advanceRoomDays,
    savingsRoomDays,
    triggeredBy,
    warningText: warn
      ? `🚨【退伍還假警告】該員將於 ${ymdSlash} 退伍，目前尚欠部隊 ${Math.max(0, input.advanceDebt).toFixed(1)} 日假${input.unexecutedConfinementDays > 0 ? `、未執行禁足 ${input.unexecutedConfinementDays} 日` : ''}，請立即排入週末／國定假日留守還假，嚴禁再核准預假！`
      : null,
    notes,
  };
}

export type DischargeRoom = Pick<DischargeResult, 'advanceRoomDays' | 'savingsRoomDays'>;

/** 這次請假會不會讓人退伍時還欠部隊假：會就回傳原因，不會回傳 null（自己的假放不完沒關係，不擋） */
export function dischargeRoomIssue(room: DischargeRoom | null | undefined, demand: { advanceDays: number; savingsDays: number }): string | null {
  if (!room) return null;
  const tail = '有續留營請先到「我的存摺→個人」延後退伍日';
  if (room.advanceRoomDays !== null && demand.advanceDays > room.advanceRoomDays + 1e-6) {
    return `這次要欠 ${demand.advanceDays} 日預假，退伍前最多只還得完 ${room.advanceRoomDays} 日，不能請；${tail}`;
  }
  if (room.savingsRoomDays !== null && demand.savingsDays > room.savingsRoomDays + 1e-6) {
    return `退伍前的假日已不夠還完欠部隊的假，慰假／補假／榮譽假要留著折抵，最多只能再休 ${room.savingsRoomDays} 日；${tail}`;
  }
  return null;
}

/** 預假申請守衛：觸發退伍還假警告者一律鎖死 */
export function canRequestAdvanceLeave(r: Pick<DischargeResult, 'lockAdvanceLeave'>): { ok: boolean; reason?: string } {
  return r.lockAdvanceLeave ? { ok: false, reason: '已觸發退伍還假警告，預假申請已鎖定' } : { ok: true };
}
