import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import LeaveDayDetailSheet from '../../src/components/wallet/LeaveDayDetailSheet';
import { buildWalletYear } from '../../src/utils/walletEngine';
import { buildInitialSegmentsForRange, evaluateSegmentedLeavePlan } from '../../src/utils/segmentedLeaveEngine';
import { walletIssue } from '../../src/utils/savingsOrderEngine';
import type { LeaveRecord, LeaveRequest, Personnel, WeeklyScheduleEntry } from '../../src/types/models';

vi.mock('../../src/config/firebase', () => ({ db: {} }));

const person = { personId: 'p1', employmentStatus: 'ACTIVE', approvedProfile: null,
  submittedProfile: { name: '測試甲', rank: '上兵', department: '一組', residenceZone: 'LOCAL_COUNTY' } } as Personnel;
const date = '2026-12-11';
const end = '2026-12-15';
const req = { id: 'r1', personId: 'p1', year: 2026, status: 'PENDING_HR', leaveType: 'HONOR', days: 3,
  startDate: date, endDate: end, startAt: date+'T08:00:00+08:00', endAt: end+'T18:00:00+08:00' } as LeaveRequest;
const wallet = (records: LeaveRecord[] = []) => buildWalletYear({
  personId: 'p1', year: 2026, history: [], records, opening: null, isIndigenous: false,
});
const render = (remaining: number | null, schedules: WeeklyScheduleEntry[] = []) => renderToStaticMarkup(createElement(LeaveDayDetailSheet, {
  date, schedules, requests: [req], onClose: () => {}, actions: {
    uid: 'cmd', role: 'commander', delegating: false, person, records: [], punishments: [],
    syncFor: () => null, nameOf: () => null, remainingOf: () => remaining,
  },
}));

it('未核給時榮譽假 0 日；用超的自動改記欠預假', () => {
  expect(wallet().rows.find(r => r.leaveType === 'HONOR')).toMatchObject({ opening: 0, remaining: 0 });
  const old = wallet([{ ...req, status: 'APPROVED', revision: 1 } as LeaveRecord]).rows.find(r => r.leaveType === 'HONOR');
  expect(old).toMatchObject({ usedDays: 3, remaining: 0 });
  expect(old?.note).toContain('榮譽假多用 3 日，已改記為欠預假');
  expect(wallet([{ ...req, status: 'APPROVED', revision: 1 } as LeaveRecord]).rows.find(r => r.leaveType === 'ADVANCE')?.remaining).toBe(3);
});
it('月曆框選五天，例假免扣後仍需三日榮譽假：缺額自動改記預假；退伍欠假鎖預假時才擋', () => {
  const plan = (lockAdvanceLeave: boolean) => evaluateSegmentedLeavePlan({
    person, rangeStart: date, rangeEnd: end, segments: buildInitialSegmentsForRange(date,end,'HONOR',false),
    reason: '測試', dutyDeputyId: null, dutyDeputyDisplayName: null, punishmentOffset: null, ritualNotices: [],
    punishments: [], walletForYear: () => wallet(), lockAdvanceLeave, allSchedules: [], allRecords: [],
    allRequests: [], publicRoster: [], publicCalendar: [],
  });
  expect(plan(false).warnings.join()).toContain('超過的 3 日自動改記預假');
  expect(plan(false).errors.join()).not.toContain('剩餘額度不足');
  expect(plan(true).errors.join()).toContain('預假已鎖');
  expect(plan(true).ok).toBe(false);
});
it('存摺月曆直批：額度不足也能核准（超過的改記預假）', () => {
  for (const n of [null,0,2,3]) expect(render(n)).toContain('連長直接核准');
  const other = { id: 's', personId:'p1', year:2026, status:'PENDING_COMMANDER',
    allocations:[{leaveType:'HONOR',days:0.5}] } as WeeklyScheduleEntry;
  expect(render(3,[other])).toContain('連長直接核准');
});
it('零碎榮譽假超用：一般改記預假；退伍欠假鎖預假時才擋', () => {
  const fragment = { leaveType:'HONOR', days:0, fractionalHours: 2 } as const;
  expect(walletIssue([fragment,fragment], () => 0.5, { lockAdvance: true })).toBeNull();
  expect(walletIssue([fragment,fragment,fragment], () => 0.5)).toBeNull();
  expect(walletIssue([fragment,fragment,fragment], () => 0.5, { lockAdvance: true })).toContain('榮譽假只剩');
});

