import { describe, expect, it } from 'vitest';
import { selfDischargeDateIssue } from '../../src/services/dischargeDateService';
import { buildDischargeRows, formatDischargeReport } from '../../src/utils/dischargeReportText';
import { computeDischarge, dischargeRoomIssue } from '../../src/utils/separationAndDischargeEngine';

const base = { today: '2027-01-04', comfortRemaining: 0, compensatory: 0, honor: 0, advanceDebt: 0, unexecutedConfinementDays: 0 };

describe('退伍前要還得完預假', () => {
  it('沒欠假也只能請到還得完的日數；自己的假不擋', () => {
    const r = computeDischarge({ ...base, comfortRemaining: 14, expectedDischargeDate: '2027-02-28' });
    expect(r.lockAdvanceLeave).toBe(false);
    expect(r.advanceRoomDays).toBe(r.redDaysBeforeDischarge - 2);
    expect(dischargeRoomIssue(r, { advanceDays: r.advanceRoomDays! + 0.5, savingsDays: 0 })).toMatch(/最多只還得完/);
    expect(dischargeRoomIssue(r, { advanceDays: r.advanceRoomDays!, savingsDays: 14 })).toBeNull();
  });
  it('退伍前沒假日可還 → 鎖預假但不亮欠假警告；延後退伍日就解鎖', () => {
    const near = computeDischarge({ ...base, expectedDischargeDate: '2027-01-08' });
    expect([near.lockAdvanceLeave, near.hasUnpaidAdvanceDebtWarning]).toEqual([true, false]);
    expect(computeDischarge({ ...base, expectedDischargeDate: '2031-01-08' }).lockAdvanceLeave).toBe(false);
    expect(computeDischarge({ ...base, expectedDischargeDate: '2026-12-31' }).lockAdvanceLeave).toBe(true);
  });
  it('假日不夠還 → 自己的假要留著折抵', () => {
    const r = computeDischarge({ ...base, comfortRemaining: 10, advanceDebt: 6, expectedDischargeDate: '2027-01-18' }); // 紅字 4 日
    expect(r.savingsRoomDays).toBe(8);
    expect(dischargeRoomIssue(r, { advanceDays: 0, savingsDays: 9 })).toMatch(/最多只能再休 8 日/);
    expect(dischargeRoomIssue(r, { advanceDays: 0, savingsDays: 8 })).toBeNull();
  });
  it('沒填退伍日不擋', () => {
    expect(dischargeRoomIssue(computeDischarge({ ...base, expectedDischargeDate: null }), { advanceDays: 30, savingsDays: 0 })).toBeNull();
  });
});

describe('本人自填退伍日與退伍簡訊', () => {
  it('只能往後延', () => {
    expect(selfDischargeDateIssue('2027-06-30', '2030-06-30')).toBeNull();
    expect(selfDischargeDateIssue('2027-06-30', '2027-06-01')).toMatch(/往後延/);
    expect(selfDischargeDateIssue('2027-06-30', '2027-06-30')).toMatch(/一樣/);
    expect(selfDischargeDateIssue('', '2030-06-30')).toBeNull();
  });
  it('依年、月、日排列並算剩幾天；過期另列、範圍可選', () => {
    const p = (personDisplayName: string, dischargeDate: string) => ({ personId: personDisplayName, personDisplayName, department: '一排', dischargeDate });
    const { upcoming, overdue, missing } = buildDischargeRows([p('丙', '2028-03-01'), p('乙', '2027-01-20'), p('甲', '2027-01-04'), p('丁', '2026-12-01'), p('戊', '')], '2027-01-04');
    expect(missing).toEqual(['戊']);
    const t = formatDischargeReport({ unitName: '測試連', today: '2027-01-04', upcoming, overdue, scope: 'THIS_YEAR' });
    expect(t).toContain('今年退伍 2 員、180 日內退伍 2 員');
    expect(t).toContain('▍116 年（2027）2 員\n〈1 月〉2 員\n1️⃣甲　1/4（今天退伍）\n2️⃣乙　1/20（剩 16 天）');
    expect(t).not.toContain('丙');
    expect(t).toContain('1️⃣丁　115/12/01');
    expect(formatDischargeReport({ today: '2027-01-04', upcoming, overdue, scope: 'ALL' })).toContain('▍117 年（2028）1 員');
  });
});
