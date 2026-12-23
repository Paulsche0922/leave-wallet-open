import type { UnitTask } from '../types/models';
import type { EarlyRelease } from './earlyReleaseEngine';
import { TASK_CAT_LABELS } from './unitTaskOverlap';
import type { UpdateItem } from './updateFeedEngine';

/** 通知公告只留最近 2 週 */
export const NEWS_DAYS = 14;

const ms = (x: unknown): number => {
  const t = (x as { updatedAt?: { toMillis?: () => number } | null }).updatedAt;
  return t && typeof t.toMillis === 'function' ? t.toMillis() : 0;
};
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const span = (a: string, b: string) => (a === b ? md(a) : `${md(a)}～${md(b)}`);

/** 本人的通知（假單核定、退回、換班…）＋全連公告（提早放假、公開任務），依時間新到舊 */
export function buildNewsList(o: {
  personal: readonly UpdateItem[]; early: readonly EarlyRelease[]; tasks: readonly UnitTask[]; nowMs: number;
}): UpdateItem[] {
  const unit: UpdateItem[] = [
    ...o.early.filter((r) => r.status === 'APPROVED').map((r) => ({
      id: `e-${r.date}`, atMs: ms(r), tone: 'green' as const,
      title: `全連公告：${md(r.date)} 提早 ${r.departTime} 放假（不扣假）`, detail: r.note,
    })),
    ...o.tasks.map((t) => ({
      id: `t-${t.id}`, atMs: ms(t), tone: 'blue' as const,
      title: `公開任務：${t.title}（${span(t.startDate, t.endDate)}）`,
      detail: [TASK_CAT_LABELS[t.category], t.note].filter(Boolean).join('・'),
    })),
  ];
  const since = o.nowMs - NEWS_DAYS * 86_400_000;
  return [...o.personal, ...unit].filter((u) => u.atMs >= since).sort((a, b) => b.atMs - a.atMs);
}
