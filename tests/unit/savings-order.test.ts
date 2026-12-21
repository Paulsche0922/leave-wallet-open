import { describe, expect, it } from 'vitest';
import { otherLeaveRemainText, savingsOrderIssue } from '../../src/utils/savingsOrderEngine';
import { affectedComfortYears } from '../../src/services/absencePeriodService';
import { buildUpdateFeed } from '../../src/utils/updateFeedEngine';
import type { LeaveType } from '../../src/types/models';

const rem = (m: Partial<Record<LeaveType, number>>) => (t: LeaveType) => m[t] ?? null;

describe('先用完慰假、補假、榮譽假才能用預假或事假', () => {
  it('沒填預假／事假 → 不檢查', () => {
    expect(savingsOrderIssue([{ leaveType: 'COMFORT', days: 1 }], rem({ COMFORT: 5 }))).toBeNull();
  });
  it('還有慰假卻填預假 → 擋下並說還剩多少', () => {
    const msg = savingsOrderIssue([{ leaveType: 'ADVANCE', days: 1 }], rem({ COMFORT: 2, HONOR: 0.5 }));
    expect(msg).toContain('慰勞假 2 日');
    expect(msg).toContain('預假');
  });
  it('本次已把剩下的慰假用完，其餘填事假 → 通過', () => {
    expect(savingsOrderIssue([{ leaveType: 'COMFORT', days: 1 }, { leaveType: 'PERSONAL', days: 1 }], rem({ COMFORT: 1 }))).toBeNull();
  });
  it('身分未核定（餘額未知）視為 0 → 可用預假', () => {
    expect(savingsOrderIssue([{ leaveType: 'ADVANCE', days: 2 }], rem({}))).toBeNull();
  });
  it('其他假別顯示剩餘或依事由核給', () => {
    expect(otherLeaveRemainText([{ leaveType: 'INDIGENOUS', remaining: 2, note: null }], 'INDIGENOUS')).toBe('剩 2 日');
    expect(otherLeaveRemainText([], 'MARRIAGE')).toBe('依事由核給');
  });
});

describe('留停／受訓期間', () => {
  it('影響期間涵蓋年份的下一年慰假', () => {
    expect(affectedComfortYears({ startDate: '2027-11-01', endDate: '2028-02-28' })).toEqual([2028, 2029]);
  });
  it('別人設定後本人收到新消息；自己改的不提醒', () => {
    const at = { toMillis: () => 2000 };
    const base = { uid: 'u1', personId: 'p1', schedules: [], requests: [], swaps: [], sinceMs: 1000 };
    expect(buildUpdateFeed({ ...base, absence: { updatedAt: at, updatedBy: 'hr', lastChangeNote: '假參新增：受訓' } })[0].title).toContain('留停');
    expect(buildUpdateFeed({ ...base, absence: { updatedAt: at, updatedBy: 'u1', lastChangeNote: 'x' } })).toHaveLength(0);
  });
});

import { fillCellsCapped } from '../../src/utils/reportDayGridEngine';

describe('全部平日先設成：不超過剩餘天數', () => {
  const cells = ['2026-12-24', '2026-12-28', '2026-12-29'].map((date) => ({ date, days: 1, am: null, pm: null }));
  it('補假只剩 2 日、平日 3 天 → 只填 2 天，差 1 天留待填', () => {
    const r = fillCellsCapped(cells, 'COMPENSATORY', 2);
    expect(r.cells.filter((c) => c.am === 'COMPENSATORY')).toHaveLength(2);
    expect(r.cells[2].am).toBeNull();
    expect(r.short).toBe(1);
  });
  it('剩 1.5 日 → 第二天只填上午', () => {
    const r = fillCellsCapped(cells, 'COMPENSATORY', 1.5);
    expect(r.cells[1]).toMatchObject({ am: 'COMPENSATORY', pm: null });
    expect(r.short).toBe(1.5);
  });
  it('預假不限 → 全填', () => {
    expect(fillCellsCapped(cells, 'ADVANCE', null).short).toBe(0);
  });
});

describe('額度超用（存摺最後核對）', () => {
  it('合計超過剩餘就擋，預假與依事由核給不擋', async () => {
    const { balanceOverdraftIssue, walletIssue } = await import('../../src/utils/savingsOrderEngine');
    const rem = (t: string) => ({ COMFORT: 0, COMPENSATORY: 0, HONOR: 0, PERSONAL: 7 } as Record<string, number>)[t] ?? null;
    expect(balanceOverdraftIssue([{ leaveType: 'COMPENSATORY', days: 2 }], rem)).toMatch(/補假只剩 0 日，卻要用 2 日/);
    expect(balanceOverdraftIssue([{ leaveType: 'ADVANCE', days: 2 }], rem)).toBeNull();
    expect(balanceOverdraftIssue([{ leaveType: 'SICK', days: 2 }], rem)).toBeNull();
    expect(balanceOverdraftIssue([{ leaveType: 'PERSONAL', days: 4 }, { leaveType: 'PERSONAL', days: 4 }], rem)).toMatch(/事假只剩 7 日，卻要用 8 日/);
    expect(walletIssue([{ leaveType: 'ADVANCE', days: 2 }], rem)).toBeNull();
  });
});
