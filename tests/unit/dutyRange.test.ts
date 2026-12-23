import { describe, expect, it } from 'vitest';
import { banRun, dateList, groupPending, rangeLabel } from '../../src/utils/dutyRange';
import type { DutyNightOutBan } from '../../src/utils/nightOutEligibilityEngine';

const ban = (date: string, personId: string, x: Partial<DutyNightOutBan> = {}): DutyNightOutBan => ({
  banId: `${date}_${personId}`, date, personId, personDisplayName: personId, department: '一排', active: true, dutyReason: '衛哨', setByRoleLabel: '連長', ...x,
});

describe('勤務禁止期間', () => {
  it('跨年的日期清單與標示', () => {
    expect(dateList('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(rangeLabel(['2027-01-01', '2026-12-30', '2026-12-31'])).toBe('12/30～1/1（3天）');
  });
  it('連續同勤務才算同一段', () => {
    const all = [ban('2027-01-01', 'a'), ban('2027-01-02', 'a'), ban('2027-01-03', 'a', { dutyReason: '待命班' }), ban('2027-01-04', 'a')];
    expect(banRun(all, 'a', '2027-01-01')).toEqual(['2027-01-01', '2027-01-02']);
  });
  it('待核定：同勤務同日期的人併成一組', () => {
    const p = { active: false, dutyReason: '', pendingAction: 'BAN' as const, pendingReason: '衛哨', pendingByLabel: '假參' as const, pendingByName: '甲' };
    const g = groupPending(['a', 'b'].flatMap((id) => [ban('2027-01-01', id, p), ban('2027-01-02', id, p)]));
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ names: ['a', 'b'], dates: ['2027-01-01', '2027-01-02'] });
    expect(g[0].items).toHaveLength(4);
  });
});
