import { describe, expect, it } from 'vitest';
import { balanceOverdraftIssue, sharedPersonalOverdraft, walletIssue } from '../../src/utils/savingsOrderEngine';
import type { LeaveType } from '../../src/types/models';

const rem = (m: Partial<Record<LeaveType, number>>) => (t: LeaveType) => m[t] ?? null;

describe('事假、家庭照顧假、身心調適假共用 7 日', () => {
  it('同一次混用超過共用剩餘：偵測得到，超過的改記預假', () => {
    const r = rem({ PERSONAL: 4, FAMILY_CARE: 4, MENTAL_HEALTH: 3 });
    expect(sharedPersonalOverdraft(new Map([['PERSONAL', 2], ['FAMILY_CARE', 2]]), r)).toBeNull();
    expect(sharedPersonalOverdraft(new Map([['PERSONAL', 3], ['FAMILY_CARE', 2]]), r)).toContain('只剩 4 日');
    expect(balanceOverdraftIssue([{ leaveType: 'FAMILY_CARE', days: 3 }, { leaveType: 'MENTAL_HEALTH', days: 2 }], r)).toContain('共用事假 7 日');
  });
  it('額度不夠不再擋：超過的自動改記預假；只有退伍欠假鎖預假才擋', () => {
    const r = rem({ PERSONAL: 1, COMFORT: 0, COMPENSATORY: 0, HONOR: 0 });
    const ask = [{ leaveType: 'PERSONAL' as LeaveType, days: 3 }];
    expect(balanceOverdraftIssue(ask, r)).toContain('超過的 2 日改記預假');
    expect(walletIssue(ask, r)).toBeNull();
    expect(walletIssue(ask, r, { lockAdvance: true })).toContain('預假已鎖');
  });
});
