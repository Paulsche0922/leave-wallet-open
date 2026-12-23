import { describe, expect, it } from 'vitest';
import { buildAwayEntries, buildAwayRoster, diffPublicAway, formatAwaySms, toPublicAway } from '../../src/utils/awayRoster';

const roster = [['甲', '上尉 甲', '連部'], ['乙', '中士 乙', '連部'], ['丙', '一兵 丙', '連部']]
  .map(([personId, personDisplayName, department]) => ({ personId, personDisplayName, department, rankTier: 'NCO', employmentStatus: 'ACTIVE', isApproved: true }))
  .concat([{ personId: '離', personDisplayName: '一兵 離', department: '連部', rankTier: 'ENLISTED', employmentStatus: 'ARCHIVED_DISCHARGED', isApproved: true }]);
const sched = (id: string, personId: string, x: object = {}) => ({
  id, personId, weekStart: '2027-01-04', mode: 'LEAVE', leaveStartDate: '2027-01-08', leaveEndDate: '2027-01-10', scheduledDays: 3, regularHolidayDays: 2, nonRegularDays: 1,
  allocations: [{ leaveType: 'COMFORT', days: 1, reason: '返家' }], startAt: '2027-01-07T16:00:00+08:00', endAt: '2027-01-11T07:30:00+08:00', restoreEarlyLeave: null, status: 'APPROVED', revision: 3, ...x,
});
const req = (id: string, personId: string, x: object = {}) => ({
  id, personId, leaveType: 'OFFICIAL', startDate: '2027-01-06', endDate: '2027-01-06', startAt: '2027-01-06T13:30:00+08:00', endAt: '2027-01-06T18:00:00+08:00',
  days: 0.5, fractionalHours: 0, reason: '回診', status: 'APPROVED', overrideToAdvance: false, revision: 2, ...x,
});
const build = (s: object[], r: object[] = [], h: object[] = []) => buildAwayEntries(s as never, r as never, h as never);
const list = (e: ReturnType<typeof build>, kind: 'LEAVE' | 'OFFICIAL', from = '2027-01-04', to = '2027-01-10') => buildAwayRoster(e, roster as never, kind, from, to);

describe('休假、洽公名冊', () => {
  it('慰、補、預、事、病等都算休假；公假只在洽公；待核定、退回、外散宿、離退不列', () => {
    const e = build([sched('S1', '甲'), sched('S2', '乙', { status: 'PENDING_COMMANDER' }), sched('S3', '離')], [
      req('R1', '乙'), req('R2', '丙', { leaveType: 'SICK', days: 1 }), req('R3', '丙', { leaveType: 'NIGHT_STAY', days: 0 }), req('R4', '甲', { status: 'CANCELLED' })]);
    expect(list(e, 'LEAVE').map((r) => r.name).sort()).toEqual(['丙', '甲']);
    expect(list(e, 'OFFICIAL')).toMatchObject([{ name: '乙', rank: '中士', days: 0.5, lines: [{ clock: '13:30～18:00', reason: '回診' }] }]);
  });
  it('只要碰到區間就整筆列出，天數是整筆天數；同一人多筆合計', () => {
    const e = build([sched('S1', '甲')], [req('R1', '甲', { leaveType: 'PERSONAL', days: 0, fractionalHours: 3 })]);
    expect(list(e, 'LEAVE', '2027-01-10', '2027-01-20')).toMatchObject([{ days: 3, lines: [{ dates: '1/8（五）～1/10（日）', clock: '1/7 16:00～1/11 07:30', leaveTypes: '慰勞假 1 天、例假 2 天' }] }]);
    expect(list(e, 'LEAVE')).toMatchObject([{ days: 3, hours: 3 }]);
    expect(list(e, 'LEAVE', '2027-01-11', '2027-01-20')).toEqual([]);
  });
  it('同一張排休有慰假也有洽公：兩邊各算各的日期與天數；改留守的那天扣掉', () => {
    const e = build([sched('S1', '甲', { leaveStartDate: '2027-01-04', leaveEndDate: '2027-01-06', regularHolidayDays: 0, nonRegularDays: 3,
      allocations: [{ leaveType: 'COMFORT', days: 2, reason: '' }, { leaveType: 'OFFICIAL', days: 1, reason: '受檢' }] })]);
    expect(list(e, 'LEAVE')).toMatchObject([{ days: 2, lines: [{ dates: '1/4（一）～1/5（二）', clock: '' }] }]);
    expect(list(e, 'OFFICIAL')).toMatchObject([{ days: 1, lines: [{ dates: '1/6（三）', reason: '受檢' }] }]);
    expect(list(build([sched('S1', '甲', { staybehindCancelledDates: { '2027-01-09': 'SB' } })]), 'LEAVE')).toMatchObject([{ days: 2, lines: [{ dates: '1/8（五）、1/10（日）' }] }]);
  });
  it('公開名冊不含假別與事由；有差才寫、來源不在才刪', () => {
    const [e] = build([], [req('R1', '乙')]);
    const pub = { id: e.id, ...toPublicAway(e) };
    expect(JSON.stringify(pub)).not.toMatch(/回診|OFFICIAL|公假|reason|leaveTypes/);
    expect(diffPublicAway([e], [pub])).toEqual({ upsert: [], remove: [] });
    expect(diffPublicAway([{ ...e, revision: 9 }], [pub, { ...pub, id: 'LR_x' }])).toMatchObject({ upsert: [{ id: 'LR_R1' }], remove: ['LR_x'] });
    expect(list([pub] as never, 'OFFICIAL')).toMatchObject([{ name: '乙', days: 0.5, lines: [{ reason: '' }] }]);
  });
  it('簡訊有姓名、日期、天數；只有洽公寫事由，不寫假別', () => {
    const e = build([sched('S1', '甲')], [req('R1', '乙')]);
    const leave = formatAwaySms(list(e, 'LEAVE'), 'LEAVE', '2027-01-04', '2027-01-10');
    expect(leave).toBe('休假名冊 1/4（一）～1/10（日）\n共 1 人\n\n【連部】\n1. 上尉 甲：1/8（五）～1/10（日），3 天');
    expect(formatAwaySms(list(e, 'OFFICIAL'), 'OFFICIAL', '2027-01-04', '2027-01-10')).toContain('中士 乙：1/6（三） 13:30～18:00，0.5 天，事由：回診');
    expect(leave).not.toContain('慰');
  });
});
