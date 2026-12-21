import type { LeaveRequest, LeaveType, WeeklyScheduleEntry } from '../types/models';

/** hourly：按小時請（同一天起訖）—不受「先用完慰補榮」順序限制，額度不夠的時數已改記預假 */
export type WalletDemand = { leaveType: LeaveType; days: number; fractionalHours?: number; hourly?: boolean };

export function requestDemand(r: LeaveRequest, override = false): WalletDemand[] {
  const leaveType = override || r.overrideToAdvance ? 'ADVANCE' : r.leaveType;
  const result: WalletDemand[] = [];
  // 零碎時數（days 0）也要佔額度：月底每滿 4 小時扣 0.5 日，核對時以小時換算
  if (r.days > 0 || r.fractionalHours > 0) {
    const hourly = r.startAt.slice(0, 10) === r.endAt.slice(0, 10) && r.days <= 1;
    result.push({ leaveType, days: r.days, fractionalHours: r.fractionalHours, ...(hourly ? { hourly } : {}) });
  }
  if (r.punishmentOffset) result.push({ leaveType: r.punishmentOffset.deductLeaveType, days: r.punishmentOffset.days });
  return result;
}

export function scheduleDemand(s: WeeklyScheduleEntry): WalletDemand[] {
  return [...s.allocations, ...(s.restoreEarlyLeave ? [s.restoreEarlyLeave] : [])];
}

/** 同一人同年度待審的請假和週表，包含另外扣半日的項目。 */
export function pendingDemand(personId: string, year: number, schedules: readonly WeeklyScheduleEntry[],
  requests: readonly LeaveRequest[], excludeScheduleId?: string, excludeRequestIds: readonly string[] = []): WalletDemand[] {
  const excluded = new Set(excludeRequestIds);
  return [
    ...schedules.filter(s => s.personId === personId && s.year === year && !s.voidedByCommander && s.id !== excludeScheduleId
      && (s.status === 'PENDING_HR' || s.status === 'PENDING_COMMANDER')).flatMap(scheduleDemand),
    ...requests.filter(r => r.personId === personId && r.year === year && !excluded.has(r.id)
      && ['PENDING_HR','PENDING_COMMANDER','AWAITING_BATTALION'].includes(r.status)).flatMap(r => requestDemand(r)),
  ];
}
