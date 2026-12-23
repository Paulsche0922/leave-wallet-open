import { describe, expect, it } from 'vitest';
import { buildDutyDaySnapshot, buildDutyWeeklyMatrix, mergeApprovedDutySlots } from '../../src/utils/dutyReportEngine';
import { formatDutySmsReport } from '../../src/utils/dutySmsReport';

const roster = [['a', '上兵 甲'], ['b', '下士 乙']].map(([personId, personDisplayName]) => ({
  personId, personDisplayName, department: '一排', rankTier: 'ENLISTED' as const, employmentStatus: 'ACTIVE' as const,
}));
const pub = (entryId: string, personId: string, startAt: string, endAt: string) => ({
  entryId, weekStart: '2027-01-04', personId, personDisplayName: '', department: '一排', rankTier: 'ENLISTED' as const,
  mode: 'LEAVE' as const, batchLabel: '請假核定', leaveStartDate: '2027-01-06', leaveEndDate: '2027-01-06', scheduledDays: 1,
  startAt: `2027-01-06T${startAt}:00+08:00`, endAt: endAt.includes('T') ? `${endAt}:00+08:00` : `2027-01-06T${endAt}:00+08:00`,
  staybehindDates: [], state: 'PUBLISHED' as const, publishedAt: '', revision: 1,
});
const slots = mergeApprovedDutySlots([], [
  pub('LR_1', 'a', '08:00', '12:00'), pub('LR_2', 'a', '14:00', '18:00'), pub('LR_3', 'b', '16:00', '2027-01-07T07:30'),
], roster as never, [], [{ id: 'LR_3', officialDates: ['2027-01-06'], leaveDays: 0 }]);
const rules = { minTotalRatioPercent: 0, minOfficer: 0, minNco: 0, minEnlisted: 0 };

describe('洽公／外出不算放假', () => {
  const snap = buildDutyDaySnapshot({
    focusDate: '2027-01-06', activeRoster: roster as never, mergedSlots: slots, nightOutRecords: [], rollcallSyncDocs: [], checkoffs: new Map(), rules: rules as never,
  });

  it('放假／收假分梯不列洽公與外出；同一人兩段合成一列、不標取消提早假', () => {
    expect(snap.departBatches).toEqual([]);
    expect(snap.cancelEarlyDepartCount).toBe(0);
    expect(snap.outings.map((o) => [o.personId, o.official, o.clock.includes('、')])).toEqual([['a', false, true], ['b', true, false]]);
    expect(snap.outings[0].returnClock).toBe('18:00');
  });

  it('週表：洽公與外出都不是休假', () => {
    const rows = buildDutyWeeklyMatrix({ weekMon: '2027-01-04', activeRoster: roster as never, mergedSlots: slots });
    expect(rows.map((r) => r.dayCells[2].shortTag)).toEqual(['時', '公']);
  });

  it('回報簡訊把洽公另計', () => {
    const text = formatDutySmsReport({
      focusDate: '2027-01-06', capturedAtIso: '2027-01-06T17:00:00+08:00', activeRoster: roster as never, mergedSlots: slots,
      nightPasses: [], nightStays: [], dutyNightOutBans: [],
    });
    expect(text).toContain('洽公：1員');
    expect(text).toContain('休假：1員'); // 只有正在外出（零碎假）的甲
    expect(text).toContain('日洽公（');
  });
});
