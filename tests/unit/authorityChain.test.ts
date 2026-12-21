import { describe, expect, it } from 'vitest';
import type { LeaveRequest, WeeklyScheduleEntry } from '../../src/types/models';
import { computeAuthorityLimit } from '../../src/utils/authorityLimitEngine';

const rq = (id: string, startDate: string, endDate: string, days: number) =>
  ({ id, personId: 'p1', status: 'APPROVED', leaveType: 'PERSONAL', startDate, endDate, days }) as unknown as LeaveRequest;

describe('續假：中間隔週末／國定假日也串成連續離營', () => {
  // 2026-12-22(二)~23(三) 2 日、12/24(四) 1 日、12/25 行憲、12/26~27 週末
  const reqs = [rq('a', '2026-12-22', '2026-12-23', 2), rq('b', '2026-12-24', '2026-12-24', 1)];
  it('12/28~12/29 續假 → 12/22~12/29 共 8 日，要呈營長', () => {
    const r = computeAuthorityLimit({ personId: 'p1', startDate: '2026-12-28', endDate: '2026-12-29', requestedDays: 2, schedules: [], records: [], requests: reqs });
    expect(r.mergedStartDate).toBe('2026-12-22');
    expect(r.continuousAwayDays).toBe(8);
    expect(r.requiresBattalionApproval).toBe(true);
  });
  it('中間那個週末排了留守 → 斷開，不串', () => {
    const stay = { id: 's', personId: 'p1', mode: 'STAYBEHIND', status: 'APPROVED', staybehindDates: ['2026-12-26'] } as unknown as WeeklyScheduleEntry;
    const r = computeAuthorityLimit({ personId: 'p1', startDate: '2026-12-28', endDate: '2026-12-29', requestedDays: 2, schedules: [stay], records: [], requests: reqs });
    expect(r.continuousAwayDays).toBe(2);
    expect(r.requiresBattalionApproval).toBe(false);
  });
  it('中間隔平日（人有回營）→ 不串', () => {
    const r = computeAuthorityLimit({ personId: 'p1', startDate: '2026-12-30', endDate: '2026-12-31', requestedDays: 2, schedules: [], records: [], requests: reqs });
    expect(r.continuousAwayDays).toBe(2);
  });
});
