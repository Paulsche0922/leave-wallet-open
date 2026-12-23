import { describe, expect, it } from 'vitest';
import { myRestrictions } from '../../src/utils/myRestrictions';
import { defaultNightOutPolicy } from '../../src/utils/nightOutEligibilityEngine';
import type { Punishment } from '../../src/types/models';

const base = { today: '2027-01-10', dutyBan: null, policy: null, profile: { rankTier: 'ENLISTED' as const, serviceType: 'VOLUNTEER' as const } };
const pun = (over: Partial<Punishment>): Punishment => ({
  id: 'p', personId: 'x', type: 'CONFINEMENT', status: 'ACTIVE', reason: '違紀', startDate: '2027-01-08', days: 7,
  endDate: null, count: null, remainingCount: null, executedDays: 0, liftReason: null, ...over,
});

describe('置頂限制提醒', () => {
  it('禁足與禁外散宿期間內顯示，過期或解除不顯示', () => {
    expect(myRestrictions({ ...base, punishments: [pun({})] })[0]).toMatchObject({ title: '你被禁足（禁假）', when: '到 1/14 為止' });
    expect(myRestrictions({ ...base, punishments: [pun({ type: 'BAN_NIGHTOUT', endDate: '2027-01-12' })] })[0].title).toBe('你被禁止外散宿');
    expect(myRestrictions({ ...base, punishments: [pun({ startDate: '2027-01-01', days: 3 }), pun({ status: 'LIFTED' as Punishment['status'] })] })).toEqual([]);
  });
  it('今晚勤務禁止與全連管制也要顯示', () => {
    const policy = { ...defaultNightOutPolicy('2027-01-10'), unitBanLevel: 'BAN_ALL' as const };
    const dutyBan = { banId: 'b', date: '2027-01-10', personId: 'x', personDisplayName: '', department: '', active: true, dutyReason: '夜哨衛兵', setByRoleLabel: '連長' as const };
    expect(myRestrictions({ ...base, punishments: [], policy, dutyBan }).map((r) => r.title)).toEqual(['今晚禁止外散宿', '全連管制：禁止外散宿']);
  });
});
