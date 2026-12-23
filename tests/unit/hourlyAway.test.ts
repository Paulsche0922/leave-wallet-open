import { describe, expect, it } from 'vitest';
import { isHourlyAway, looksLikeShortErrand } from '../../src/utils/hourlyAway';
import { isPersonOnLeaveOnDate } from '../../src/utils/manningCalculator';
import { groupDayClockBatches } from '../../src/utils/publicCalendarProjection';

const slot = (startAt: string, endAt: string) => ({
  mode: 'LEAVE' as const, leaveStartDate: '2027-01-06', leaveEndDate: '2027-01-06', startAt, endAt,
});
const hourly = slot('2027-01-06T13:30:00+08:00', '2027-01-06T15:30:00+08:00');
const fullDay = slot('2027-01-06T16:00:00+08:00', '2027-01-07T07:30:00+08:00');

describe('出去幾小時 vs 整天不在營', () => {
  it('同一天起訖＝幾小時；隔天收假＝整天', () => {
    expect(isHourlyAway(hourly)).toBe(true);
    expect(isHourlyAway(fullDay)).toBe(false);
    expect(isHourlyAway({ startAt: null, endAt: null })).toBe(false);
  });
  it('出去幾小時的人當天不算休假', () => {
    expect(isPersonOnLeaveOnDate(hourly, '2027-01-06')).toBe(false);
    expect(isPersonOnLeaveOnDate(fullDay, '2027-01-06')).toBe(true);
  });
  it('分梯名單標明只出去幾小時', () => {
    const g = groupDayClockBatches('2027-01-06', [{ ...hourly, state: 'PUBLISHED', personId: 'p', personDisplayName: '測試員', department: '一排', batchLabel: '請假核定' }] as never);
    expect(g.departBatches[0].items[0].batchLabel).toBe('只出去幾小時（會回來）');
  });
  it('事由像出去辦事才提醒', () => {
    expect(looksLikeShortErrand('至單位洽公')).toBe(true);
    expect(looksLikeShortErrand('返鄉陪家人')).toBe(false);
  });
});
