import { describe, expect, it } from 'vitest';
import { plannedCancellations } from '../../src/services/staybehindCancelService';
import { allocateScheduleToDays } from '../../src/utils/dailyLeaveAllocator';
import type { WeeklyScheduleEntry } from '../../src/types/models';

const leave = {
  id: 'L1', weekStart: '2027-03-01', year: 2027, personId: 'p1', personDisplayName: '王小明', department: '一排', rankTier: 'ENLISTED',
  mode: 'LEAVE', leaveStartDate: '2027-03-05', leaveEndDate: '2027-03-07', scheduledDays: 3, regularHolidayDays: 2, nonRegularDays: 1,
  staybehindDays: 0, staybehindReason: '', confinementApplied: false, cancelEarlyLeaveApplied: false, restoreEarlyLeave: null,
  allocations: [{ leaveType: 'COMFORT', days: 1, reason: '' }], startAt: null, endAt: null, dutyDeputyId: null, taskNote: '',
  status: 'APPROVED', rejectionReason: null, reviewedByHrUid: null, approvedByUid: 'c', approvalMode: 'COMMANDER',
  isCommanderDirectOverride: false, revision: 2,
} as WeeklyScheduleEntry;
const stay = (id: string, d: Record<string, 'KEEP_LEAVE' | 'CONVERT_TO_STAY'>) => ({
  ...leave, id, mode: 'STAYBEHIND', staybehindConflictDecisions: d,
  staybehindConflicts: Object.keys(d).map((date) => ({ date, sourceKind: 'SCHEDULE' as const, sourceId: 'L1', label: '' })),
}) as WeeklyScheduleEntry;

describe('改為留守 → 排休日取消、扣假退回', () => {
  it('被取消日期不再算休假（例假與扣假日都移除）', () => {
    expect(allocateScheduleToDays(leave).map((x) => x.date)).toEqual(['2027-03-05', '2027-03-06', '2027-03-07']);
    const cut = allocateScheduleToDays({ ...leave, staybehindCancelledDates: { '2027-03-05': 'S1' } });
    expect(cut.map((x) => x.date)).toEqual(['2027-03-06', '2027-03-07']);
  });
  it('只動屬於本留守單之日期；改判保留時清除；沒變化不寫', () => {
    const src = { ...leave, staybehindCancelledDates: { '2027-03-07': 'S0' } };
    const [p] = plannedCancellations(stay('S1', { '2027-03-06': 'CONVERT_TO_STAY' }), [src]);
    expect(p.next).toEqual({ '2027-03-07': 'S0', '2027-03-06': 'S1' });
    const [r] = plannedCancellations(stay('S1', { '2027-03-06': 'KEEP_LEAVE' }), [{ ...src, staybehindCancelledDates: p.next }]);
    expect(r.next).toEqual({ '2027-03-07': 'S0' });
    expect(plannedCancellations(stay('S1', { '2027-03-06': 'KEEP_LEAVE' }), [src])).toEqual([]);
  });
  it('別人的排休不受影響', () => {
    expect(plannedCancellations(stay('S1', { '2027-03-06': 'CONVERT_TO_STAY' }), [{ ...leave, personId: 'p2' }])).toEqual([]);
  });
});
