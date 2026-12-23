import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { LeaveRequest, LeaveRequestStatus } from '../../src/types/models';
import FragmentProjects from '../../src/components/hr/FragmentProjects';
import { leaveRequestStage } from '../../src/components/hr/LeaveRequestReviewSection';

vi.mock('../../src/config/firebase', () => ({ db: {} }));
const req = (id: string, status: LeaveRequestStatus, name: string) => ({
  id, year: 2027, personId: id, personDisplayName: name, department: '一組', status, leaveType: 'COMFORT', reason: '接送',
  startDate: '2027-01-14', endDate: '2027-01-14', startAt: '2027-01-14T07:30:00+08:00', endAt: '2027-01-14T08:30:00+08:00', days: 0, fractionalHours: 1,
} as LeaveRequest);

it('假參還沒看過 → 待初審；假參看過或待營長 → 待複審；已結案不列', () => {
  expect(leaveRequestStage(req('a', 'PENDING_HR', 'x'))).toBe('hr');
  expect(leaveRequestStage(req('a', 'PENDING_COMMANDER', 'x'))).toBe('cmd');
  expect(leaveRequestStage(req('a', 'AWAITING_BATTALION', 'x'))).toBe('cmd');
  expect(leaveRequestStage(req('a', 'APPROVED', 'x'))).toBeNull();
});

it('零碎假依關卡分格顯示，不會同時出現在兩格', () => {
  const rows = [req('p1', 'PENDING_HR', '甲員'), req('p2', 'PENDING_COMMANDER', '乙員')];
  const render = (stage: 'hr' | 'cmd') => renderToStaticMarkup(createElement(FragmentProjects, {
    requests: rows, schedules: [], busy: false, run: () => {}, issueFor: () => undefined, only: (r) => leaveRequestStage(r) === stage,
    contextFor: () => ({ actor: { role: 'commander' as const, uid: 'c' }, person: undefined, commanderDelegating: false, records: [], syncFor: () => null }),
  }));
  expect(render('hr')).toContain('甲員'); expect(render('hr')).not.toContain('乙員');
  expect(render('cmd')).toContain('乙員'); expect(render('cmd')).not.toContain('甲員');
});
