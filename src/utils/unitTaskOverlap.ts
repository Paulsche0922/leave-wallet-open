import type { UnitTask, YMD } from '../types/models';

export const TASK_CAT_LABELS: Record<UnitTask['category'], string> = {
  TRAINING: '戰備訓練',
  MAINTENANCE: '裝備保養',
  INSPECTION: '督導整備',
  DUTY: '專案勤務',
};

/** 框選的日期範圍碰到哪些公開任務（只要有一天重疊就算；內容完全相同的重複任務只算一次） */
export function overlappingTasks(tasks: readonly UnitTask[], start: YMD | null, end: YMD | null): UnitTask[] {
  if (!start) return [];
  const a = start <= (end ?? start) ? start : end!;
  const b = start <= (end ?? start) ? (end ?? start) : start;
  const seen = new Set<string>();
  return tasks.filter((t) => t.startDate <= b && t.endDate >= a)
    .sort((x, y) => x.startDate.localeCompare(y.startDate))
    .filter((t) => { const k = `${t.category}|${t.title.trim()}|${t.startDate}|${t.endDate}`; if (seen.has(k)) return false; seen.add(k); return true; }); // 同一任務存了兩次只列一次
}

const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
export const taskLabel = (t: UnitTask) => `[${TASK_CAT_LABELS[t.category]}] ${t.title}（${t.startDate === t.endDate ? md(t.startDate) : `${md(t.startDate)}～${md(t.endDate)}`}）`;
