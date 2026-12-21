import type { HistoryEntry, LeaveRecord, WeeklyScheduleEntry, YMD } from '../types/models';
import { buildAllDailyLeaveItems, buildAllStaybehindDayItems, summarizeItemsByTag, type DayLeaveTag } from './dailyLeaveAllocator';

export interface MonthCardSummary {
  month: number;
  leaveDays: number;
  staybehindDays: number;
  byTag: { tag: DayLeaveTag; label: string; days: number }[];
  items: { id: string; date: YMD; label: string; days: number; status: string }[];
}

/** 建立 [年] 視角下半部 1～12 月雙欄大字摘要卡（按實際休假日期切分歸月，只計日數不計次數） */
export function buildYearMonthlySummaries(
  year: number,
  schedules: readonly WeeklyScheduleEntry[],
  records: readonly LeaveRecord[],
  history: readonly HistoryEntry[],
): MonthCardSummary[] {
  const allDaily = buildAllDailyLeaveItems(schedules, records, history);
  const allStay = buildAllStaybehindDayItems(schedules);
  const prefix = `${year}-`;

  return Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    const ym = `${prefix}${String(month).padStart(2, '0')}-`;
    const monthLeaves = allDaily.filter((it) => it.isApproved && it.date.startsWith(ym));
    const monthStays = allStay.filter((st) => st.date.startsWith(ym));
    const leaveDays = monthLeaves.reduce((acc, it) => Math.round((acc + it.days) * 2) / 2, 0);
    const staybehindDays = monthStays.reduce((acc, st) => Math.round((acc + st.days) * 2) / 2, 0);
    const byTag = summarizeItemsByTag(monthLeaves);
    const items = [
      ...monthLeaves.map((it, i) => ({
        id: `${it.sourceId}-${it.date}-${it.tag}-${i}`,
        date: it.date,
        label: it.label,
        days: it.days,
        status: it.source === 'HISTORY_DETAIL' ? '歷史明細' : '已核准排假',
      })),
      ...monthStays.map((st, i) => ({
        id: `stay-${st.scheduleId}-${st.date}-${i}`,
        date: st.date,
        label: `留守（${st.reason}）`,
        days: st.days,
        status: st.isApproved ? '已核定留守' : '簽核中留守',
      })),
    ].sort((a, b) => a.date.localeCompare(b.date));

    return { month, leaveDays, staybehindDays, byTag, items };
  });
}
