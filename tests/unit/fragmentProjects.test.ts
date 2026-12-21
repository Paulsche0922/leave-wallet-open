import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { AccountRole, LeaveRequest } from '../../src/types/models';
import { fragmentProjects } from '../../src/utils/fragmentProjects';
import FragmentProjects from '../../src/components/hr/FragmentProjects';

vi.mock('../../src/config/firebase', () => ({ db: {} }));
const rows = ['23','18','21'].map(day => {
  const date = '2026-12-' + day;
  return {
    id: day, year: 2026, personId: 'p1', personDisplayName: '測試甲', department: '一組',
    status: 'PENDING_HR', leaveType: 'COMFORT', reason: '接送', startDate: date, endDate: date,
    startAt: date + 'T07:30:00+08:00', endAt: date + 'T08:00:00+08:00', days: 0, fractionalHours: 0.5,
  } as LeaveRequest;
});

function render(role: AccountRole, requests = rows, date?: string) {
  return renderToStaticMarkup(createElement(FragmentProjects, {
    requests, date, schedules: [], busy: false, run: () => {}, issueFor: () => undefined,
    contextFor: () => ({ actor: { role, uid: 'reviewer' }, person: undefined, commanderDelegating: false,
      records: [], syncFor: () => null }),
  }));
}

it('同名不同人、不同事由與關卡分開，整日、營長案件及已撤回單不併入', () => {
  const r = rows[0];
  const groups = fragmentProjects([...rows, { ...r, personId: 'p2' }, { ...r, reason: '另案' },
    { ...r, status: 'PENDING_COMMANDER' }, { ...r, status: 'CANCELLED' },
    { ...r, requiresBattalionApproval: true }, { ...r, days: 1, fractionalHours: 0 }]);
  expect(groups).toHaveLength(2);
  expect(groups[0].groups.map(g => g.length)).toEqual([3,1,1]);
  expect(groups[0].groups[0].map(r => r.id)).toEqual(['18','21','23']);
});

it('假參只有一組初審，連長可直批或複審，月曆列出同組全部日期', () => {
  const hr = render('hr');
  expect(hr.match(/整批初審通過/g)).toHaveLength(1);
  expect(hr).toContain('1.5h');
  expect(hr).not.toContain('直批');
  const cmd = render('commander', rows, '2026-12-21');
  for (const d of ['12/18','12/21','12/23','連長整批直批（3 筆）']) expect(cmd).toContain(d);
  expect(render('commander', rows.map(r => ({ ...r, status: 'PENDING_COMMANDER' })))).toContain('整批核定（3 筆）');
});
it('其中一天有重疊，該組不允許直接核准', () => {
  const html = render('commander', [...rows, { ...rows[0], id: 'other', status: 'APPROVED' }]);
  expect(html).toContain('⚠️ 與已送出');
  expect(html).toMatch(/<button[^>]*disabled=""/);
  expect(html).toContain('連長整批直批（2 筆）');
});
