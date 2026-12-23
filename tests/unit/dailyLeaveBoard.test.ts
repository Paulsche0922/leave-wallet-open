import { describe, expect, it } from 'vitest';
import { buildDailyBoard, filterDailyBoard, formatDailyBoard, IN_CAMP, ON_LEAVE, type DailyBoardInput } from '../../src/utils/dailyLeaveBoard';

const person = (id: string, rank: string, rankTier: string, department: string, x: object = {}) => ({
  personId: id, employmentStatus: 'ACTIVE', approvalStatus: 'APPROVED', submittedProfile: { name: id, rank, rankTier, department },
  approvedProfile: { name: id, rank, rankTier, department, serviceType: 'VOLUNTEER' }, ...x,
});
const sched = (id: string, personId: string, x: object = {}) => ({
  id, personId, weekStart: '2027-01-04', mode: 'LEAVE', leaveStartDate: '2027-01-08', leaveEndDate: '2027-01-10', scheduledDays: 3, regularHolidayDays: 2, nonRegularDays: 1,
  staybehindDays: 0, allocations: [{ leaveType: 'COMFORT', days: 1, reason: '返家' }], startAt: '2027-01-07T16:00:00+08:00', endAt: '2027-01-11T07:30:00+08:00', taskNote: '', status: 'APPROVED', ...x,
});
const req = (id: string, personId: string, x: object = {}) => ({
  id, personId, leaveType: 'SICK', startDate: '2027-01-08', endDate: '2027-01-08', startAt: '2027-01-08T08:00:00+08:00', endAt: '2027-01-08T17:00:00+08:00',
  days: 1, fractionalHours: 0, reason: '看診', status: 'PENDING_COMMANDER', overrideToAdvance: false, ritualName: null, ...x,
});
const base = {
  people: [person('甲', '上尉', 'OFFICER', '連部'), person('乙', '中士', 'NCO', '連部'), person('丙', '一兵', 'ENLISTED', '連部'), person('丁', '一兵', 'ENLISTED', '連部'), person('離', '一兵', 'ENLISTED', '連部', { employmentStatus: 'DISCHARGED' })],
  schedules: [sched('S1', '甲'), sched('S2', '離'), sched('S3', '丁', { status: 'REJECTED_BY_HR' })],
  requests: [req('R1', '乙'), req('R2', '丁', { status: 'CANCELLED' })],
  records: [
    { id: 'S1_COMFORT', personId: '甲', leaveType: 'COMFORT', startAt: '2027-01-08T08:00:00+08:00', endAt: '2027-01-08T17:00:00+08:00', days: 1, status: 'APPROVED', sourceScheduleId: 'S1' },
    { id: 'FRAC_x', personId: '丁', leaveType: 'PERSONAL', startAt: '2027-01-08T08:00:00+08:00', endAt: '2027-01-08T12:00:00+08:00', days: 0.5, status: 'APPROVED' },
  ],
  history: [], absences: [{ personId: '丙', priorSegments: [], absencePeriods: [{ id: 'A', kind: 'TRAINING', startDate: '2027-01-01', endDate: '2027-02-01', note: '駕訓' }] }],
};
const at = (date: string, x: object = {}) => buildDailyBoard({ date, ...base, ...x } as unknown as DailyBoardInput);
const of = (list: ReturnType<typeof at>, id: string) => list.find((p) => p.personId === id)!;

describe('每日假況總表', () => {
  it('列出在職每個人：假別、時間、事由；離退、退回、取消的不算，核定紀錄不重複', () => {
    const b = at('2027-01-08');
    expect(b.map((p) => p.personId).sort()).toEqual(['甲', '乙', '丙', '丁'].sort());
    expect(of(b, '甲').items).toMatchObject([{ kind: 'LEAVE', types: ['慰勞假'], reason: '返家', pending: false, startAt: '2027-01-07T16:00:00+08:00' }]);
    expect(of(b, '乙').items).toMatchObject([{ types: ['病假'], reason: '看診', pending: true }]);
    expect(of(b, '丙').items).toMatchObject([{ kind: 'ABSENCE', reason: '駕訓' }]);
    expect(of(b, '丁').items).toEqual([]);
  });
  it('前一天離營、隔天收假、假日算例假', () => {
    expect(of(at('2027-01-07'), '甲').items[0].kind).toBe('DEPART');
    expect(of(at('2027-01-09'), '甲').items[0].types).toEqual(['例假']);
    expect(of(at('2027-01-11'), '甲').items[0].kind).toBe('RETURN');
    expect(of(at('2027-01-12'), '甲').items).toEqual([]);
  });
  it('改為留守的那天不算休假；外宿當天與隔天早上分得出來；沒有來源的正式紀錄也列入', () => {
    expect(of(at('2027-01-09', { schedules: [sched('S1', '甲', { staybehindCancelledDates: { '2027-01-09': 'SB' } })] }), '甲').items).toEqual([]);
    const night = [{ id: 'N', personId: '丁', leaveType: 'NIGHT_STAY', startAt: '2027-01-08T18:00:00+08:00', endAt: '2027-01-09T07:30:00+08:00', days: 0, status: 'APPROVED', sourceScheduleId: null }];
    expect(of(at('2027-01-08', { records: night }), '丁').items).toMatchObject([{ kind: 'NIGHT', types: ['外宿'] }]);
  });
  it('休假（全部）含慰、病、例假、請幾小時；公假改叫洽公、另外算', () => {
    const b = at('2027-01-08', { requests: [req('R1', '乙'), req('R3', '丁', { leaveType: 'OFFICIAL', status: 'APPROVED' })] });
    const f = (type: string) => filterDailyBoard(b, { type, department: null, rank: null }).map((p) => p.personId).sort();
    expect(f(ON_LEAVE)).toEqual(['甲', '乙'].sort());
    expect(f('洽公')).toEqual(['丁']);
  });
  it('假別、班組、階級可同時篩選；複製文字含事由', () => {
    const b = at('2027-01-08');
    const f = (type: string | null, rank: string | null) => filterDailyBoard(b, { type, department: '連部', rank }).map((p) => p.personId);
    expect(f('病假', null)).toEqual(['乙']);
    expect(f(null, 'ENLISTED')).toHaveLength(2);
    expect(f(null, '上尉')).toEqual(['甲']);
    expect(f(IN_CAMP, null)).toEqual(['丁']);
    expect(f('病假', 'OFFICER')).toEqual([]);
    expect(formatDailyBoard('t', b)).toContain('中士 乙：病假（待核定），1/8 08:00～1/8 17:00，看診');
  });
});
