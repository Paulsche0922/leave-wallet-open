import { describe, expect, it } from 'vitest';
import type { WeeklyScheduleEntry } from '../../src/types/models';
import {
  isAutoDeductDue, isOverdueUnreported, planAutoFallback, reportCountdown,
} from '../../src/utils/autoLeaveFallbackEngine';

const H = 3600000;
const mk = (over: Partial<WeeklyScheduleEntry> = {}): WeeklyScheduleEntry => ({
  id: 's1', weekStart: '2026-12-28', year: 2026, personId: 'p1', personDisplayName: '測試', department: '勤務組', rankTier: 'ENLISTED',
  mode: 'LEAVE', leaveStartDate: '2026-12-29', leaveEndDate: '2026-12-31', scheduledDays: 3, regularHolidayDays: 0, nonRegularDays: 3,
  staybehindDays: 0, staybehindReason: '', confinementApplied: false, cancelEarlyLeaveApplied: false, restoreEarlyLeave: null,
  allocations: [], startAt: null, endAt: null, dutyDeputyId: null, taskNote: '', status: 'APPROVED', rejectionReason: null,
  reviewedByHrUid: null, approvedByUid: 'c', approvalMode: null, isCommanderDirectOverride: false,
  publishedAt: '2026-12-21T09:00:00+08:00', revision: 1, ...over,
});
const pub = Date.parse('2026-12-21T09:00:00+08:00');

describe('回報假別 24 小時期限', () => {
  it('核定後 24 小時內不扣、滿 24 小時才扣', () => {
    expect(isOverdueUnreported(mk(), '2026-12-21', pub + 23 * H)).toBe(false);
    expect(isAutoDeductDue(mk(), '2026-12-22', pub + 24 * H)).toBe(true);
  });
  it('已回報假別或尚未核定 → 不扣', () => {
    expect(isOverdueUnreported(mk({ allocations: [{ leaveType: 'COMFORT', days: 3, reason: '' }] }), '2026-12-23', pub + 48 * H)).toBe(false);
    expect(isOverdueUnreported(mk({ status: 'PENDING_HR' }), '2026-12-23', pub + 48 * H)).toBe(false);
  });
  it('上線前核定的舊週表不背景自動扣、不顯示倒數', () => {
    const old = mk({ publishedAt: '2026-12-01T09:00:00+08:00' });
    expect(isOverdueUnreported(old, '2026-12-20', Date.parse('2026-12-20T09:00:00+08:00'))).toBe(true);
    expect(isAutoDeductDue(old, '2026-12-20', Date.parse('2026-12-20T09:00:00+08:00'))).toBe(false);
    expect(reportCountdown(old).deadlineMs).toBeNull();
  });
  it('倒數文字', () => {
    expect(reportCountdown(mk(), pub + 18.5 * H).text).toBe('剩 5 小時 30 分');
    expect(reportCountdown(mk(), pub + 25 * H).overdue).toBe(true);
  });
  it('扣假順序：慰 ➔ 補 ➔ 榮，不夠扣預假', () => {
    const rem: Record<string, number> = { COMFORT: 1, COMPENSATORY: 0.5, HONOR: 1 };
    const plan = planAutoFallback({ nonRegularDays: 4, remainingOf: (t) => rem[t] ?? 0, advanceLocked: false, confinementApplied: false, profileApproved: true });
    expect(plan.allocations.map((a) => [a.leaveType, a.days])).toEqual([['COMFORT', 1], ['COMPENSATORY', 0.5], ['HONOR', 1], ['ADVANCE', 1.5]]);
  });
});
