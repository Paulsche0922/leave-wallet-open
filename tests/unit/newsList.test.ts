import { expect, it } from 'vitest';
import { buildNewsList } from '../../src/utils/newsList';

const now = Date.parse('2027-01-20T12:00:00+08:00');
const at = (days: number) => ({ toMillis: () => now - days * 86_400_000 });

it('通知公告只留 14 天內，本人通知與全連公告一起由新到舊', () => {
  const list = buildNewsList({
    nowMs: now,
    personal: [
      { id: 'r-new', tone: 'green', title: '事假已核准', detail: '', atMs: now - 86_400_000 },
      { id: 'r-old', tone: 'red', title: '舊通知', detail: '', atMs: now - 15 * 86_400_000 },
    ],
    early: [{ date: '2027-01-22', departTime: '12:00', note: '', status: 'APPROVED', updatedAt: at(2) },
      { date: '2027-01-29', departTime: '12:00', note: '', status: 'PENDING', updatedAt: at(0) }] as never,
    tasks: [{ id: 't1', title: '裝備保養週', category: 'MAINTENANCE', startDate: '2027-01-25', endDate: '2027-01-27', note: '', updatedAt: at(0.5) },
      { id: 't2', title: '很久以前', category: 'DUTY', startDate: '2026-12-01', endDate: '2026-12-02', note: '', updatedAt: at(30) }] as never,
  });
  expect(list.map((u) => u.id)).toEqual(['t-t1', 'r-new', 'e-2027-01-22']);
});
