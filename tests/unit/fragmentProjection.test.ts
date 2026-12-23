import { describe, expect, it } from 'vitest';
import type { FractionalSettlement, LeaveRecord } from '../../src/types/models';
import { projectUnsettledFragmentDays } from '../../src/utils/fragmentPoolEngine';

const rec = (startAt: string, h: number, over: Partial<LeaveRecord> = {}) => ({
  personId: 'p1', status: 'APPROVED', leaveType: 'PERSONAL', days: 0, fractionalHours: h, startAt, ...over,
}) as unknown as LeaveRecord;

describe('projectUnsettledFragmentDays 零碎假每滿 4 小時先預扣 0.5 日', () => {
  it('10.5h 未月結 → 預扣 1 日（零頭 2.5h）', () => {
    const records = [rec('2026-12-01T08:00', 4), rec('2026-12-02T08:00', 4), rec('2026-12-03T08:00', 2.5)];
    expect(projectUnsettledFragmentDays({ personId: 'p1', year: 2026, uptoYearMonth: '2026-12', records, settlements: [] }))
      .toEqual({ PERSONAL: 1 });
  });
  it('已月結的月份不重複扣，只帶零頭到下月', () => {
    const records = [rec('2026-11-01T08:00', 5), rec('2026-12-01T08:00', 3), rec('2026-12-02T08:00', 1, { personId: 'p2' })];
    const settlements = [{ personId: 'p1', yearMonth: '2026-11', leaveType: 'PERSONAL', carryOutHours: 1 }] as unknown as FractionalSettlement[];
    expect(projectUnsettledFragmentDays({ personId: 'p1', year: 2026, uptoYearMonth: '2026-12', records, settlements }))
      .toEqual({ PERSONAL: 0.5 });
  });
  it('待審與純整日假不算', () => {
    const records = [rec('2026-12-01T08:00', 8, { status: 'PENDING' } as Partial<LeaveRecord>), rec('2026-12-02T08:00', 0, { days: 1 })];
    expect(projectUnsettledFragmentDays({ personId: 'p1', year: 2026, uptoYearMonth: '2026-12', records, settlements: [] })).toEqual({});
  });
  it('10 小時＝1 日＋2 小時：2 小時進零碎池（與月結一致）', () => {
    const records = [rec('2026-12-02T07:30', 2, { days: 1 }), rec('2026-12-03T08:00', 2)];
    expect(projectUnsettledFragmentDays({ personId: 'p1', year: 2026, uptoYearMonth: '2026-12', records, settlements: [] })).toEqual({ PERSONAL: 0.5 });
  });
});
