import { expect, it, vi } from 'vitest';
import { buildInitialSegmentsForRange, evaluateSegmentedLeavePlan } from '../../src/utils/segmentedLeaveEngine';
import { findContinuationStartAt } from '../../src/utils/overlapAndDeputyChecker';
import { buildWalletYear } from '../../src/utils/walletEngine';
import type { LeaveRecord, Personnel, WeeklyScheduleEntry } from '../../src/types/models';

vi.mock('../../src/config/firebase', () => ({ db: {} }));

const person = { personId: 'p1', employmentStatus: 'ACTIVE', approvedProfile: null,
  submittedProfile: { name: '測試甲', rank: '一兵', department: '一組', residenceZone: 'LOCAL_COUNTY' } } as Personnel;
// 12/24～12/28 休 5 日：12/23 16:00 放、12/29 07:30 收
const prior = { id: 's1', personId: 'p1', mode: 'LEAVE', status: 'APPROVED', weekStart: '2026-12-21',
  startAt: '2026-12-23T16:00:00+08:00', endAt: '2026-12-29T07:30:00+08:00',
  leaveStartDate: '2026-12-24', leaveEndDate: '2026-12-28', scheduledDays: 5 } as WeeklyScheduleEntry;
const plan = (start: string, end: string, schedules: WeeklyScheduleEntry[]) => evaluateSegmentedLeavePlan({
  person, rangeStart: start, rangeEnd: end, segments: buildInitialSegmentsForRange(start, end, 'PERSONAL', false),
  reason: '續假測試', dutyDeputyId: null, dutyDeputyDisplayName: null, punishmentOffset: null, ritualNotices: [],
  punishments: [], walletForYear: () => buildWalletYear({ personId: 'p1', year: 2026, history: [], records: [] as LeaveRecord[], opening: null, isIndigenous: false }),
  lockAdvanceLeave: false, allSchedules: schedules, allRecords: [], allRequests: [], publicRoster: [], publicCalendar: [],
});

it('續假：選收假當天，放假時間直接接在上一筆收假時間，不和上一筆重疊', () => {
  expect(findContinuationStartAt({ personId: 'p1', startDate: '2026-12-29', allSchedules: [prior], allRequests: [], allRecords: [] }))
    .toBe('2026-12-29T07:30:00+08:00');
  const p = plan('2026-12-29', '2026-12-29', [prior]);
  expect(p.overallStartAt).toBe('2026-12-29T07:30:00+08:00');
  expect(p.overallEndAt).toBe('2026-12-30T07:30:00+08:00');
  expect(p.errors.join()).not.toMatch(/重疊/);
  expect(p.warnings.join()).toMatch(/續假/);
});

it('沒有接續的假：照居住地前一日放假；選在休假中間仍擋重疊', () => {
  expect(plan('2026-12-30', '2026-12-30', [prior]).overallStartAt).toBe('2026-12-29T16:00:00+08:00');
  expect(plan('2026-12-27', '2026-12-27', [prior]).errors.join()).toMatch(/重疊/);
});

it('續假可以多日；前後合計連續離營 ≥ 7 日要呈營長批示，6 日以內連長決行', () => {
  const three = plan('2026-12-29', '2026-12-31', [prior]);
  expect(three.overallStartAt).toBe('2026-12-29T07:30:00+08:00');
  expect(three.overallEndAt).toBe('2027-01-01T07:30:00+08:00');
  expect(three.errors.join()).not.toMatch(/重疊/);
  expect(three.continuousAwayDays).toBe(8);
  expect(three.requiresBattalionApproval).toBe(true);
  const one = plan('2026-12-29', '2026-12-29', [prior]);
  expect(one.continuousAwayDays).toBe(6);
  expect(one.requiresBattalionApproval).toBe(false);
  const two = plan('2026-12-29', '2026-12-30', [prior]);
  expect(two.continuousAwayDays).toBe(7);
  expect(two.requiresBattalionApproval).toBe(true);
});
