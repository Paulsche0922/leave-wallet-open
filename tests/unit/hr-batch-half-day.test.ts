import { describe, expect, it } from 'vitest';
import type { Personnel, Punishment } from '../../src/types/models';
import { buildCalendarSlotEntry, computeSelectedRangeDays } from '../../src/utils/unitCalendarEngine';

const person = (zone: 'LOCAL_COUNTY' | 'FAR_COUNTY'): Personnel => {
  const profile = {
    name: '王小明', rank: '上兵', rankTier: 'ENLISTED' as const, serviceType: 'VOLUNTEER' as const, department: '一排', gender: 'MALE' as const,
    isIndigenous: false, indigenousTribe: null, residenceZone: zone, expectedDischargeDate: '2029-12-31', commissionDate: '2023-07-01', nightOutTier: 'STAY_ELIGIBLE' as const,
  };
  return { personId: 'p-1', rollcallPersonId: null, phone: '0911000888', employmentStatus: 'ACTIVE', submittedProfile: profile, approvedProfile: profile,
    approvalStatus: 'APPROVED', createdByMode: 'SEED', createdBy: 'seed', accountUid: 'u-1', mustRefillBalancesOnReturn: false } as Personnel;
};
const build = (p: Personnel, tail: boolean, head: boolean, punishments: Punishment[] = []) => buildCalendarSlotEntry({
  person: p, punishments, existingSchedules: [], mode: 'LEAVE', range: computeSelectedRangeDays('2027-03-03', '2027-03-04', tail, head)!,
  batchLabel: '區塊一', staybehindReason: '', submitStatus: 'DRAFT', actorUid: 'u-hr', today: '2027-03-01',
});

describe('假參排週表：選完人再問每個人放假／收假要不要多請半天', () => {
  it('照常：駐地縣市前一日 16:00 放、翌日 07:30 收，扣 2 日', () => {
    const e = build(person('LOCAL_COUNTY'), false, false).entry!;
    expect([e.startAt, e.endAt, e.nonRegularDays, e.headHalfDay]).toEqual(['2027-03-02T16:00:00+08:00', '2027-03-05T07:30:00+08:00', 2, undefined]);
  });
  it('放假多請半天：前一日 12:00 放、收假照常，扣 2.5 日並記 headHalfDay', () => {
    const e = build(person('LOCAL_COUNTY'), false, true).entry!;
    expect([e.startAt, e.endAt, e.nonRegularDays, e.headHalfDay]).toEqual(['2027-03-02T12:00:00+08:00', '2027-03-05T07:30:00+08:00', 2.5, true]);
  });
  it('兩邊都多請：其他縣市前一日 08:00 放、翌日 16:00 收，扣 3 日', () => {
    const e = build(person('FAR_COUNTY'), true, true).entry!;
    expect([e.startAt, e.endAt, e.nonRegularDays]).toEqual(['2027-03-02T08:00:00+08:00', '2027-03-05T16:00:00+08:00', 3]);
  });
  it('只多請收假：駐地縣市 12:00 收', () => {
    const e = build(person('LOCAL_COUNTY'), true, false).entry!;
    expect([e.startAt, e.endAt, e.nonRegularDays]).toEqual(['2027-03-02T16:00:00+08:00', '2027-03-05T12:00:00+08:00', 2.5]);
  });
  it('取消提早假期間不能提早半天放', () => {
    const pun = { id: 'x', personId: 'p-1', type: 'CANCEL_EARLY_LEAVE', status: 'ACTIVE', remainingCount: 2, startDate: '2027-02-01' } as unknown as Punishment;
    expect(build(person('LOCAL_COUNTY'), false, true, [pun]).error).toContain('取消提早假期間不能提早半天放假');
  });
});
