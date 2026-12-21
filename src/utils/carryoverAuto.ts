import type { LeaveRequest, WeeklyScheduleEntry } from '../types/models';
import { needsLeaveTypeReport } from './autoLeaveFallbackEngine';

/** 自動結轉從 2027→2028 開始；2026→2027 是系統啟用前的紙本資料，仍要人核對後按一次 */
export const AUTO_CARRY_FIRST_FROM_YEAR = 2027;

/** 每年 1～3 月處理去年的結轉；其他時間回傳 null（不讀資料） */
export function autoCarryFromYear(today: string): number | null {
  const from = Number(today.slice(0, 4)) - 1;
  return from >= AUTO_CARRY_FIRST_FROM_YEAR && today.slice(5) <= '03-31' ? from : null;
}

/** 去年的假還沒處理完（待核、待回報、零碎假沒月結）就先不自動結轉，等處理完再帶 */
export function hasUnsettledYear(o: {
  personId: string; year: number; schedules: readonly WeeklyScheduleEntry[]; requests: readonly LeaveRequest[]; unsettledFragmentDays: number;
}): boolean {
  const y = String(o.year);
  return o.unsettledFragmentDays > 0
    || o.schedules.some((s) => s.personId === o.personId && (s.leaveStartDate ?? s.weekStart).startsWith(y)
      && s.status !== 'DRAFT' && s.status !== 'REJECTED_BY_HR' && (s.status !== 'APPROVED' || needsLeaveTypeReport(s)))
    || o.requests.some((r) => r.personId === o.personId && r.startDate.startsWith(y)
      && (r.status === 'PENDING_HR' || r.status === 'PENDING_COMMANDER' || r.status === 'AWAITING_BATTALION'));
}
