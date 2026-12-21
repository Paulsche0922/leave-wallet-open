import type { LeaveAllocation, LeaveType, WeeklyScheduleEntry, YMD } from '../types/models';
import { pendingAllocatedDays } from './batchProxyFillEngine';

/**
 * 週表「未回報假別」自動登記引擎（純函式）：
 * 假參排週表只排天數；假別由本人回報。本人不回報（或想省事）時，
 * 依「慰假 ➔ 補假 ➔ 榮譽假」順序扣用存款，存款全部用完才轉成預假（欠部隊假）。
 * - 禁足期間不可用補／慰／榮／預假抵銷 → 不自動登記，交人工處理。
 * - 即將退伍欠假鎖預假 → 存款不足的部分不自動登記，交人工處理。
 * - 只用 0.5 日倍數；扣掉其他尚未核定排表已佔用的額度，避免同一額度被重複使用。
 */
export const AUTO_FALLBACK_ORDER: readonly LeaveType[] = ['COMFORT', 'COMPENSATORY', 'HONOR'];
export const AUTO_FALLBACK_REASON = '未回報假別，系統依序自動登記（存款用完轉預假）';
export const AUTO_FALLBACK_LABEL = '慰假 ➔ 補假 ➔ 榮譽假 ➔ 預假';

export interface AutoFallbackInput {
  nonRegularDays: number;
  /** 該假別存摺剩餘（已核定口徑）；null 視為 0 */
  remainingOf: (t: LeaveType) => number | null;
  /** 其他尚未核定排表已佔用之額度（預設 0） */
  heldOf?: (t: LeaveType) => number;
  advanceLocked: boolean;
  confinementApplied: boolean;
  /** 基本資料未經連長核定：補／慰／榮可用額度保底為 0 */
  profileApproved: boolean;
  /** 寫入假別的事由（預假必填）；預設為系統自動登記說明 */
  reason?: string;
}

export interface AutoFallbackPlan {
  allocations: LeaveAllocation[];
  issues: string[];
}

const floorHalf = (n: number) => Math.floor(Math.max(0, n) * 2 + 1e-9) / 2;

export function planAutoFallback(input: AutoFallbackInput): AutoFallbackPlan {
  const need = floorHalf(input.nonRegularDays);
  if (need <= 0) return { allocations: [], issues: [] };
  if (input.confinementApplied) {
    return { allocations: [], issues: ['禁足期間不可用補／慰／榮譽假或預假抵銷，請假參人工處理'] };
  }
  const allocations: LeaveAllocation[] = [];
  let left = need;
  for (const t of AUTO_FALLBACK_ORDER) {
    if (left <= 0) break;
    const usable = input.profileApproved ? floorHalf((input.remainingOf(t) ?? 0) - (input.heldOf?.(t) ?? 0)) : 0;
    const take = Math.min(usable, left);
    if (take > 0) {
      allocations.push({ leaveType: t, days: take, reason: input.reason ?? AUTO_FALLBACK_REASON });
      left = Math.round((left - take) * 2) / 2;
    }
  }
  if (left > 0) {
    if (input.advanceLocked) {
      return { allocations: [], issues: [`存款不足 ${left} 日，且即將退伍欠假已鎖預假，請假參人工處理`] };
    }
    allocations.push({ leaveType: 'ADVANCE', days: left, reason: input.reason ?? AUTO_FALLBACK_REASON });
  }
  return { allocations, issues: [] };
}

/** 週表是否還要回報假別（有非例假天數、尚未填假別） */
export function needsLeaveTypeReport(s: WeeklyScheduleEntry): boolean {
  return s.mode === 'LEAVE' && s.status !== 'DRAFT' && s.status !== 'REJECTED_BY_HR'
    && s.nonRegularDays > 0 && s.allocations.length === 0;
}

/** 連長核定後幾小時內須自己回報假別，逾時由系統依序自動扣假 */
export const REPORT_DEADLINE_HOURS = 24;
const HOUR = 3600000;

/** 回報期限（毫秒）：連長核定時間（publishedAt）＋ 24 小時；舊資料無核定時間回傳 null */
export function reportDeadlineMs(s: WeeklyScheduleEntry): number | null {
  if (!s.publishedAt) return null;
  const t = Date.parse(s.publishedAt);
  return Number.isFinite(t) ? t + REPORT_DEADLINE_HOURS * HOUR : null;
}

/**
 * 已核定仍未回報假別且已逾期 → 系統自動扣假（連長開 App 時自動執行；假參可一鍵送連長）。
 * 期限：連長核定後 24 小時；舊資料無核定時間者，以收假日已過為準。
 */
export function isOverdueUnreported(s: WeeklyScheduleEntry, today: YMD, nowMs: number = Date.now()): boolean {
  if (!needsLeaveTypeReport(s) || s.status !== 'APPROVED') return false;
  const dl = reportDeadlineMs(s);
  if (dl !== null) return nowMs >= dl;
  return !!s.leaveEndDate && s.leaveEndDate < today;
}

/** 自動扣假上線時間：之前核定的舊週表不自動扣（避免一上線就動到既有資料），仍可由連長／假參手動一鍵處理 */
export const AUTO_DEDUCT_SINCE_MS = Date.parse('2026-12-20T18:00:00+08:00');

/** 連長開 App 時可背景自動扣假者：逾期且為上線後核定 */
export function isAutoDeductDue(s: WeeklyScheduleEntry, today: YMD, nowMs: number = Date.now()): boolean {
  const dl = reportDeadlineMs(s);
  return dl !== null && dl - REPORT_DEADLINE_HOURS * HOUR >= AUTO_DEDUCT_SINCE_MS && isOverdueUnreported(s, today, nowMs);
}

/** 本人看的倒數文字：「剩 5 小時 20 分」或「已逾時」 */
export function reportCountdown(s: WeeklyScheduleEntry, nowMs: number = Date.now()): { overdue: boolean; text: string; deadlineMs: number | null } {
  const dl = reportDeadlineMs(s);
  if (dl === null || dl - REPORT_DEADLINE_HOURS * HOUR < AUTO_DEDUCT_SINCE_MS) return { overdue: false, text: '', deadlineMs: null };
  const left = dl - nowMs;
  if (left <= 0) return { overdue: true, text: '已超過 24 小時', deadlineMs: dl };
  const h = Math.floor(left / HOUR);
  const m = Math.floor((left % HOUR) / 60000);
  return { overdue: false, text: h > 0 ? `剩 ${h} 小時 ${m} 分` : `剩 ${m} 分`, deadlineMs: dl };
}

/** 依其他待審排表佔用額度，產生 heldOf（排除本筆） */
export function heldFromSchedules(schedules: readonly WeeklyScheduleEntry[], personId: string, selfId: string) {
  const ex = new Set([selfId]);
  return (t: LeaveType) => pendingAllocatedDays(schedules, personId, t, ex);
}
