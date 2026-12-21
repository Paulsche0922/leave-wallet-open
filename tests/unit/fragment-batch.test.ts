import { describe, expect, it } from 'vitest';
import type { LeaveRequest, Personnel, WeeklyScheduleEntry } from '../../src/types/models';
import { evaluateFragmentBatch, fragmentBatchToDrafts, fragmentWeekdays, type FragmentDayPlan } from '../../src/utils/fragmentBatchEngine';
import { validateAndBuildLeaveRequest } from '../../src/utils/leaveValidationEngine';
import { buildWalletYear } from '../../src/utils/walletEngine';

const prof = {
  name: '王零碎', rank: '上兵', rankTier: 'ENLISTED' as const, serviceType: 'VOLUNTEER' as const, department: '一排',
  gender: 'MALE' as const, isIndigenous: false, indigenousTribe: null, residenceZone: 'LOCAL_COUNTY' as const,
  expectedDischargeDate: '2029-06-30', commissionDate: '2023-07-01', nightOutTier: 'STAY_ELIGIBLE' as const,
};
const p1: Personnel = {
  personId: 'p1', rollcallPersonId: 'rc-p1', phone: '0911000099', employmentStatus: 'ACTIVE', submittedProfile: prof, approvedProfile: prof,
  approvalStatus: 'APPROVED', createdByMode: 'SEED', createdBy: 'seed', accountUid: 'u-p1', mustRefillBalancesOnReturn: false,
};
const wallet = buildWalletYear({
  personId: 'p1', year: 2027, history: [], records: [],
  opening: { comfortQuota: 0, compensatory: 5, honor: 0, advanceDebt: 0, isApproved: true, pending: null }, isIndigenous: false, person: p1,
});
const base = (over: Partial<Parameters<typeof evaluateFragmentBatch>[0]> = {}) => ({
  person: p1, leaveType: 'COMFORT' as const, requestedDays: 0, requestedHours: 0.5, startTimeHm: '07:30', reason: '早上晚到',
  dutyDeputyId: null, punishmentOffset: null, punishments: [], wallet, lockAdvanceLeave: false,
  allSchedules: [] as WeeklyScheduleEntry[], allRecords: [], allRequests: [] as LeaveRequest[], publicRoster: [], ...over,
});
const req = (id: string, date: string, from: string, to: string, hours: number): LeaveRequest => ({
  id, personId: 'p1', leaveType: 'COMFORT', status: 'PENDING_HR', startDate: date, endDate: date,
  startAt: `${date}T${from}:00+08:00`, endAt: `${date}T${to}:00+08:00`, days: 0, fractionalHours: hours,
}) as LeaveRequest;

const plansOf = (s: string, e: string, plan: Partial<FragmentDayPlan> = {}, perDay: Record<string, Partial<FragmentDayPlan>> = {}) =>
  new Map(fragmentWeekdays(s, e).map((d) => [d, { leaveType: 'COMPENSATORY', startTimeHm: '07:30', hours: 0.5, ...plan, ...perDay[d] } as FragmentDayPlan]));

describe('零碎時數多天同一時段批次', () => {
  it('框選 2027/03/08（一）～03/14（日）：週末自動略過，5 個平日每天 07:30～08:00 一起送', () => {
    const ev = evaluateFragmentBatch(base(), '2027-03-08', '2027-03-14', plansOf('2027-03-08', '2027-03-14'));
    expect(ev.weekdays).toEqual(['2027-03-08', '2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12']);
    expect(ev.ok).toBe(true);
    expect(ev.totalHours).toBe(2.5);
    expect(ev.days.map((d) => `${d.draft.startAt.slice(11, 16)}-${d.draft.endAt.slice(11, 16)}`)).toEqual(Array(5).fill('07:30-08:00'));
    const drafts = fragmentBatchToDrafts(ev, { person: p1, displayName: '上兵 王零碎', department: '一排', rankTier: 'ENLISTED', reason: '早上晚到', deputyId: null, deputyName: null });
    expect(drafts).toHaveLength(5);
    expect(drafts.every((d) => d.fractionalHours === 0.5 && d.days === 0)).toBe(true);
  });

  it('取消勾選的日子不送；全部取消時擋下', () => {
    const ev = evaluateFragmentBatch(base(), '2027-03-08', '2027-03-12', plansOf('2027-03-08', '2027-03-12', {}, { '2027-03-10': { off: true } }));
    expect(ev.days.map((d) => d.date)).not.toContain('2027-03-10');
    const none = evaluateFragmentBatch(base(), '2027-03-08', '2027-03-08', plansOf('2027-03-08', '2027-03-08', { off: true }));
    expect(none.ok).toBe(false);
  });

  it('已送出同時段的那天標出重疊，其他天照常', () => {
    const ev = evaluateFragmentBatch(base({ allRequests: [req('r1', '2027-03-09', '07:30', '08:00', 0.5)] }), '2027-03-08', '2027-03-10', plansOf('2027-03-08', '2027-03-10'));
    expect(ev.ok).toBe(false);
    expect(ev.days.find((d) => d.date === '2027-03-09')!.draft.errors.join()).toMatch(/重疊/);
    expect(ev.days.find((d) => d.date === '2027-03-08')!.draft.errors).toEqual([]);
  });

  it('同一天分段疊零碎假沒有每日上限：已請 3 小時再請 1 小時也可以（只擋時間重疊）', () => {
    const existing = [req('a', '2027-03-08', '08:00', '09:00', 1), req('b', '2027-03-08', '10:00', '11:00', 1), req('c', '2027-03-08', '13:30', '14:30', 1)];
    const d = validateAndBuildLeaveRequest({
      ...base({ allRequests: existing }), requestedHours: 1, startTimeHm: '15:00', durationMode: 'HOURS', startDate: '2027-03-08', endDate: '2027-03-08',
    });
    expect(d.errors.join()).not.toMatch(/3.5 小時/);
    expect(d.ok).toBe(true);
  });

  it('每天各自選假別與時段；各假別各自一池，不再照順序（還有慰假也能直接用補假）', () => {
    const ev = evaluateFragmentBatch(base(), '2027-03-08', '2027-03-09', plansOf('2027-03-08', '2027-03-09', {}, {
      '2027-03-08': { leaveType: 'OFFICIAL', startTimeHm: '07:30', hours: 1.5 },
      '2027-03-09': { leaveType: 'COMPENSATORY', startTimeHm: '07:30', hours: 2.5 },
    }));
    expect(ev.ok).toBe(true);
    expect(ev.days.map((d) => `${d.date} ${d.leaveType} ${d.draft.startAt.slice(11, 16)}-${d.draft.endAt.slice(11, 16)}`))
      .toEqual(['2027-03-08 OFFICIAL 07:30-09:00', '2027-03-09 COMPENSATORY 07:30-10:00']);
  });

  it('額度不夠的時數自動改記預假（欠部隊），退伍欠假鎖預假時擋下', () => {
    const ev = evaluateFragmentBatch(base(), '2027-03-08', '2027-03-08', plansOf('2027-03-08', '2027-03-08', { leaveType: 'HONOR', hours: 2 }));
    expect(ev.ok).toBe(true);
    expect(ev.days).toHaveLength(1);
    expect(ev.days[0]).toMatchObject({ leaveType: 'ADVANCE', hours: 2, overflowFrom: 'HONOR' });
    const locked = evaluateFragmentBatch(base({ lockAdvanceLeave: true }), '2027-03-08', '2027-03-08', plansOf('2027-03-08', '2027-03-08', { leaveType: 'HONOR', hours: 2 }));
    expect(locked.ok).toBe(false);
  });

  it('喪假按小時請要填亡故日與親屬關係；填好才可送', () => {
    const miss = evaluateFragmentBatch(base(), '2027-03-08', '2027-03-08', plansOf('2027-03-08', '2027-03-08', { leaveType: 'BEREAVEMENT', hours: 1 }));
    expect(miss.ok).toBe(false);
    const ok = evaluateFragmentBatch(base(), '2027-03-08', '2027-03-08', plansOf('2027-03-08', '2027-03-08', { leaveType: 'BEREAVEMENT', hours: 1, eventDate: '2027-03-05', eventRelation: 'PARENT_SPOUSE' }));
    expect(ok.errors).toEqual([]);
    const drafts = fragmentBatchToDrafts(ok, { person: p1, displayName: '上兵 王零碎', department: '一排', rankTier: 'ENLISTED', reason: '奔喪', deputyId: null, deputyName: null });
    expect(drafts[0]).toMatchObject({ leaveType: 'BEREAVEMENT', eventDate: '2027-03-05', eventRelation: 'PARENT_SPOUSE', fractionalHours: 1 });
  });
});

describe('結訓假防偷假', () => {
  const tr = (days: number) => validateAndBuildLeaveRequest({
    ...base(), leaveType: 'TRAINING_END', durationMode: 'TRAINING_END', requestedDays: days, requestedHours: 0,
    startDate: '2027-03-08', endDate: '2027-03-12', trainingEndDate: '2027-03-07',
  });
  it('圈選 5 天就是 5 天；自己改成 150 天會被擋', () => {
    expect(tr(5).errors.join()).not.toMatch(/結訓假天數要跟月曆/);
    expect(tr(5).days).toBe(5);
    expect(tr(150).ok).toBe(false);
    expect(tr(150).errors.join()).toMatch(/結訓假天數要跟月曆圈選的日期一樣/);
  });
});

describe('零碎時數當天回營，不算連續離營', () => {
  it('12/21～12/29 每個平日 07:30～15:30（8 小時）：每天都有回營，不用呈營長', () => {
    const ev = evaluateFragmentBatch(base({ wallet: undefined }), '2026-12-21', '2026-12-29', plansOf('2026-12-21', '2026-12-29', { hours: 8, leaveType: 'ADVANCE' }));
    expect(ev.days.length).toBeGreaterThan(4);
    for (const d of ev.days) {
      expect(d.draft.warnings.join()).not.toMatch(/連續離營/);
      expect(d.draft.requiresBattalionApproval).toBe(false);
    }
  });
});
