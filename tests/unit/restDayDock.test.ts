import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import CalendarActionDock from '../../src/components/calendar/CalendarActionDock';
import { leaveDateIssue } from '../../src/utils/leaveDateGuard';

function render(staff: boolean, selected = false, mixed = false) {
  const noop = () => {};
  return renderToStaticMarkup(createElement(CalendarActionDock, {
    pickStart: mixed ? '2026-12-24' : '2026-12-25', pickEnd: '2026-12-27', pickedDaysCount: mixed ? 4 : 3,
    activeAction: selected ? 'leave' : null, leaveMode: 'DAYS', canScheduleWeek: staff, canScheduleStaybehind: staff,
    canProxy: staff, savedScheduleDraftCount: 0, onSelectAction: noop, onPickLeaveMode: noop, onJumpToWeek: noop,
    onClearSelection: noop, children: selected ? '呈報假參' : null,
  }));
}

it('全例假不顯示申請入口，重送或代填也不能送，排留守仍可操作', () => {
  expect(render(false)).not.toContain('calendar-dock-next');
  expect(render(false)).toContain('無須請假');
  expect(render(true)).not.toContain('leave-path-');
  expect(render(true)).toContain('排留守');
  expect(render(true, true)).not.toContain('呈報假參');
  expect(render(false, false, true)).toContain('leave-path-DAYS');
  expect(render(false, true, true)).toContain('呈報假參');
});

it('舊零日單、例假填入時數或正日數也不可通過', () => {
  const date = { startDate: '2026-12-25', endDate: '2026-12-25' };
  for (const [days, fractionalHours] of [[0, 0], [1, 0], [0, 1]]) {
    expect(leaveDateIssue({ ...date, days, fractionalHours })).toContain('全是例假');
  }
});

it('假參排的純例假排休不能存、不能送、不能核准；扣 0.5 日、含平日或已核定（換班）不擋', async () => {
  const { scheduleRestOnlyIssue } = await import('../../src/utils/leaveDateGuard');
  const base = { mode: 'LEAVE' as const, nonRegularDays: 0, restoreEarlyLeave: null, status: 'PENDING_COMMANDER' as const };
  expect(scheduleRestOnlyIssue(base)).toContain('全是例假');
  expect(scheduleRestOnlyIssue({ ...base, status: 'DRAFT' })).toContain('全是例假');
  expect(scheduleRestOnlyIssue({ ...base, nonRegularDays: 0.5 })).toBeUndefined();
  expect(scheduleRestOnlyIssue({ ...base, status: 'APPROVED' })).toBeUndefined();
  expect(scheduleRestOnlyIssue({ ...base, mode: 'STAYBEHIND' })).toBeUndefined();
  expect(scheduleRestOnlyIssue({ ...base, restoreEarlyLeave: { leaveType: 'COMPENSATORY', days: 0.5, reason: '' } as never })).toBeUndefined();
});

it('只有例假日＋多請半天（扣 0.5 日，或兩邊各半天共 1 日）可以送', () => {
  expect(leaveDateIssue({ startDate: '2027-02-20', endDate: '2027-02-21', days: 0.5, fractionalHours: 0 })).toBeUndefined();
  expect(leaveDateIssue({ startDate: '2027-02-20', endDate: '2027-02-21', days: 1, fractionalHours: 0 })).toBeUndefined();
  expect(leaveDateIssue({ startDate: '2027-02-20', endDate: '2027-02-21', days: 2, fractionalHours: 0 })).toContain('全是例假');
});
