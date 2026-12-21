import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import RejectChooser from '../../src/components/hr/RejectChooser';
import type { WeeklyScheduleEntry } from '../../src/types/models';

vi.mock('../../src/config/firebase', () => ({ db: {} }));
function render(isCmd: boolean, status: WeeklyScheduleEntry['status']) {
  const s = { id: 'sample', personDisplayName: '測試甲', mode: 'LEAVE', nonRegularDays: 1,
    leaveStartDate: '2026-12-24', leaveEndDate: '2026-12-29', status, allocations: [{ days: 1 }] } as WeeklyScheduleEntry;
  return renderToStaticMarkup(createElement(RejectChooser, {
    target: { kind: 'S', s }, isCmd, onDone: () => {},
    ctx: { actorUid: 'test', person: null, existingRecords: [], syncFor: () => null, schedules: [] },
  }));
}
it('原本的退回選項保留，僅連長看得到清除功能', () => {
  expect(render(false, 'PENDING_HR')).toContain('退回使用者重填假別');
  expect(render(false, 'PENDING_HR')).not.toContain('永久刪除');
  expect(render(true, 'APPROVED')).toContain('永久刪除測試單');
});
it('剔退和退回假參的舊單須先核對日期、檢查關聯，不能直接刪', () => {
  for (const status of ['DRAFT', 'REJECTED_BY_HR'] as const) {
    const html = render(true, status);
    expect(html).toContain('2026-12-24');
    expect(html).toContain('檢查要清除的資料');
    expect(html).not.toContain('確定永久刪除');
    expect(render(false, status)).not.toContain('永久刪除');
  }
});
