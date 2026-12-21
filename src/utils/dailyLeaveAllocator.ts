import { LEAVE_TYPES } from '../constants/leaveTypes';
import type {
  HistoryEntry, LeaveAllocation, LeaveRecord, LeaveType, RitualRelation, WeeklyScheduleEntry, WeeklyScheduleStatus, YMD,
} from '../types/models';
import { isRegularHolidayYmd } from './nationalHolidays';
import { addDaysYmd, daysBetween, isValidYmd } from './taipeiTime';

/**
 * 逐日休假拆分與歸屬引擎：
 * - 休假只計日數（不計次數）。
 * - 跨週、跨月、跨年的排假／假單／歷史明細，一律按「實際休假日期」逐日切分到各該日所屬的週、月、年，
 *   絕不把整筆天數全算在起假第一天。
 */
export type DayLeaveTag = 'REGULAR' | 'UNREPORTED' | LeaveType;

export function dayLeaveLabel(tag: DayLeaveTag): string {
  if (tag === 'REGULAR') return '例假';
  if (tag === 'UNREPORTED') return '待回報假別';
  return LEAVE_TYPES[tag]?.label ?? tag;
}

export function dayLeaveShortLabel(tag: DayLeaveTag): string {
  if (tag === 'REGULAR') return '例假';
  if (tag === 'UNREPORTED') return '待回報';
  return (LEAVE_TYPES[tag]?.label ?? tag).replace(/勞假$|假$/, '') || LEAVE_TYPES[tag]?.label || tag;
}

export interface DateDaySlice {
  date: YMD;
  days: number;
}

/**
 * 將一段起訖日期 [startDate .. endDate] 與總休假日數 totalDays 精準切分到每一天（0.5 日為最小單位）：
 * - 例：01/30 ～ 02/01 共 3 日 → 01/30(1日)、01/31(1日)、02/01(1日)（1月計 2 日、2月計 1 日）。
 * - 例：08/14 ～ 08/15 共 1.5 日 → 08/14(1日)、08/15(0.5日)。
 * - 例：其他縣市 12/30 ～ 12/31 尾端加 0.5 日共 2.5 日 → 12/30(1日)、12/31(1.5日)。
 */
export function splitDateRangeDays(startDate: YMD, endDate: YMD, totalDays: number): DateDaySlice[] {
  if (!isValidYmd(startDate) || !isValidYmd(endDate) || totalDays <= 0) return [];
  const span = daysBetween(startDate, endDate) + 1;
  if (span <= 0) return [];
  if (span === 1) return [{ date: startDate, days: totalDays }];

  const dates = Array.from({ length: span }, (_, i) => addDaysYmd(startDate, i));
  if (Math.abs(totalDays - span) < 1e-6) {
    return dates.map((date) => ({ date, days: 1 }));
  }
  if (totalDays > span) {
    // 如其他縣市尾端加 0.5 日：前 span-1 天各 1 日，最後一天承載尾端加假
    const extra = Math.round((totalDays - (span - 1)) * 2) / 2;
    return dates.map((date, idx) => ({ date, days: idx < span - 1 ? 1 : extra }));
  }
  // totalDays < span（如含半日假）：依序每日分配 1 日，剩餘 0.5 日落於對應日
  const out: DateDaySlice[] = [];
  let rem = Math.round(totalDays * 2) / 2;
  for (const date of dates) {
    if (rem <= 0) break;
    const take = rem >= 1 ? 1 : rem;
    out.push({ date, days: take });
    rem = Math.round((rem - take) * 2) / 2;
  }
  return out;
}

/** 由正式假單之離收假 ISO 時間（可能含前一日提早離營與隔日收假）推回實際休假日曆區間 */
export function inferRecordLeaveDates(record: Pick<LeaveRecord, 'startAt' | 'endAt' | 'days'>): { startDate: YMD; endDate: YMD } {
  let startDate = record.startAt.slice(0, 10);
  let endDate = record.endAt.slice(0, 10);
  if (!isValidYmd(startDate) || !isValidYmd(endDate)) return { startDate, endDate };
  const needed = Math.max(1, Math.ceil(record.days));
  const startHm = record.startAt.slice(11, 16);
  const endHm = record.endAt.slice(11, 16);
  if (record.days >= 1 && startHm >= '12:00' && daysBetween(startDate, endDate) >= needed) {
    startDate = addDaysYmd(startDate, 1);
  }
  if (endHm <= '18:00' && daysBetween(startDate, endDate) >= needed) {
    endDate = addDaysYmd(endDate, -1);
  }
  if (daysBetween(startDate, endDate) < 0) endDate = startDate;
  return { startDate, endDate };
}

export interface DailyRitualMeta {
  noticeYear: number;
  relation?: RitualRelation | null;
  tribe?: string | null;
  name?: string | null;
}

export interface DailyLeaveItem {
  date: YMD;
  tag: DayLeaveTag;
  label: string;
  days: number;
  isApproved: boolean;
  scheduleStatus?: WeeklyScheduleStatus;
  source: 'SCHEDULE' | 'RECORD' | 'HISTORY_DETAIL';
  sourceId: string;
  /** 歲時祭儀假附加資訊：排假畫面依 date 實際日期顯示，存摺額度依 ritualMeta.noticeYear 公告年度歸屬 */
  ritualMeta?: DailyRitualMeta | null;
}

/** 將單筆週排表拆成逐日假別明細（例假優先配置於週末，非例假依回報假別順序逐日配置） */
export function allocateScheduleToDays(entry: WeeklyScheduleEntry): DailyLeaveItem[] {
  if (entry.mode !== 'LEAVE' || entry.status === 'REJECTED_BY_HR' || entry.status === 'DRAFT' || !entry.leaveStartDate || !entry.leaveEndDate || entry.scheduledDays <= 0) {
    return [];
  }
  const slices = splitDateRangeDays(entry.leaveStartDate, entry.leaveEndDate, entry.scheduledDays);
  if (slices.length === 0) return [];

  const remainingCap = new Map<YMD, number>(slices.map((s) => [s.date, s.days]));
  const itemsByDate = new Map<YMD, DailyLeaveItem[]>();
  const pushItem = (date: YMD, tag: DayLeaveTag, days: number, alloc?: LeaveAllocation) => {
    if (days <= 0) return;
    const ritualMeta: DailyRitualMeta | null = tag === 'INDIGENOUS' && alloc
      ? {
          noticeYear: alloc.ritualNoticeYear ?? Number(date.slice(0, 4)),
          relation: alloc.ritualRelation ?? null,
          tribe: alloc.ritualTribe ?? null,
          name: alloc.ritualName ?? null,
        }
      : null;
    const list = itemsByDate.get(date) ?? [];
    const existing = list.find((x) => x.tag === tag && (x.ritualMeta?.noticeYear ?? null) === (ritualMeta?.noticeYear ?? null));
    if (existing) {
      existing.days = Math.round((existing.days + days) * 2) / 2;
    } else {
      list.push({
        date,
        tag,
        label: dayLeaveLabel(tag),
        days,
        isApproved: entry.status === 'APPROVED',
        scheduleStatus: entry.status,
        source: 'SCHEDULE',
        sourceId: entry.id,
        ritualMeta,
      });
    }
    itemsByDate.set(date, list);
  };

  // 1. 先配置紅字例假（優先填入週六、週日與國定假日，若例假多於紅字天數再依序填入其餘日期）
  let regLeft = Math.round(entry.regularHolidayDays * 2) / 2;
  const weekendFirst = [
    ...slices.filter((s) => isRegularHolidayYmd(s.date)),
    ...slices.filter((s) => !isRegularHolidayYmd(s.date)),
  ];
  for (const s of weekendFirst) {
    if (regLeft <= 0) break;
    const cap = remainingCap.get(s.date) ?? 0;
    if (cap <= 0) continue;
    // 例假日整日最多先佔 1 日（尾端 +0.5 日留給非例假核銷）
    const maxRegForDay = isRegularHolidayYmd(s.date) && cap > 1 ? 1 : cap;
    const take = Math.min(regLeft, maxRegForDay);
    if (take > 0) {
      pushItem(s.date, 'REGULAR', take);
      remainingCap.set(s.date, Math.round((cap - take) * 2) / 2);
      regLeft = Math.round((regLeft - take) * 2) / 2;
    }
  }
  // 若還有例假未放完（例如尾端也是例假），補入剩餘容量
  if (regLeft > 0) {
    for (const s of slices) {
      if (regLeft <= 0) break;
      const cap = remainingCap.get(s.date) ?? 0;
      const take = Math.min(regLeft, cap);
      if (take > 0) {
        pushItem(s.date, 'REGULAR', take);
        remainingCap.set(s.date, Math.round((cap - take) * 2) / 2);
        regLeft = Math.round((regLeft - take) * 2) / 2;
      }
    }
  }

  // 2. 依時間順序將弟兄回報之核銷假別填入各非例假日容量
  const queue: { tag: DayLeaveTag; days: number; alloc?: LeaveAllocation }[] = entry.allocations.map((a) => ({
    tag: a.leaveType, days: a.days, alloc: a,
  }));
  const allocTotal = queue.reduce((acc, q) => acc + q.days, 0);
  if (entry.nonRegularDays > allocTotal + 1e-6) {
    queue.push({ tag: 'UNREPORTED', days: Math.round((entry.nonRegularDays - allocTotal) * 2) / 2 });
  }

  for (const s of slices) {
    let cap = remainingCap.get(s.date) ?? 0;
    while (cap > 1e-6 && queue.length > 0) {
      const head = queue[0];
      const take = Math.min(cap, head.days);
      pushItem(s.date, head.tag, take, head.alloc);
      cap = Math.round((cap - take) * 2) / 2;
      head.days = Math.round((head.days - take) * 2) / 2;
      if (head.days <= 1e-6) queue.shift();
    }
    remainingCap.set(s.date, cap);
  }

  // 3. 若有扣 0.5 日恢復提早假，計入起假當日（前一日提早離營日）或首日之假別扣除明細
  if (entry.restoreEarlyLeave) {
    const earlyDate = entry.startAt && isValidYmd(entry.startAt.slice(0, 10))
      ? entry.startAt.slice(0, 10)
      : entry.leaveStartDate;
    pushItem(earlyDate, entry.restoreEarlyLeave.leaveType, 0.5);
  }

  const cancelledByStay = entry.staybehindCancelledDates ?? {}; // 連長改為留守之日期不算休假、不扣假
  return [...itemsByDate.entries()].filter(([d]) => !cancelledByStay[d])
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, list]) => list);
}

/** 彙整個人所有週排表、非週表正式假單、歷史日期明細為逐日假別項目（自動跨週、跨月、跨年拆分，不重複計算） */
export function buildAllDailyLeaveItems(
  schedules: readonly WeeklyScheduleEntry[],
  records: readonly LeaveRecord[],
  history: readonly HistoryEntry[],
): DailyLeaveItem[] {
  const out: DailyLeaveItem[] = [];
  const coveredScheduleIds = new Set<string>();

  for (const s of schedules) {
    coveredScheduleIds.add(s.id);
    out.push(...allocateScheduleToDays(s));
  }

  for (const r of records) {
    if (r.status !== 'APPROVED' && r.status !== 'PENDING') continue;
    if (r.sourceScheduleId && coveredScheduleIds.has(r.sourceScheduleId)) continue;
    if (!LEAVE_TYPES[r.leaveType]?.isDayLeave) continue;
    if (r.days <= 0 && (r.fractionalHours ?? 0) > 0) continue;
    const { startDate, endDate } = inferRecordLeaveDates(r);
    const span = isValidYmd(startDate) && isValidYmd(endDate) ? daysBetween(startDate, endDate) + 1 : 0;
    if (span <= 0) continue;
    const allDates = Array.from({ length: span }, (_, i) => addDaysYmd(startDate, i));
    const holSet = new Set(r.leaveType !== 'TRAINING_END' && r.days < span ? allDates.filter((d) => isRegularHolidayYmd(d)) : []);
    let rem = Math.round(r.days * 2) / 2;
    const nonHolDates = allDates.filter((d) => !holSet.has(d));
    for (const d of allDates) {
      if (holSet.has(d)) {
        out.push({
          date: d, tag: 'REGULAR', label: dayLeaveLabel('REGULAR'), days: 1,
          isApproved: r.status === 'APPROVED', source: 'RECORD', sourceId: r.id,
        });
      } else if (rem > 0) {
        const isLastNonHol = d === nonHolDates[nonHolDates.length - 1];
        const take = isLastNonHol && rem > 1 ? rem : Math.min(1, rem);
        rem = Math.round((rem - take) * 2) / 2;
        out.push({
          date: d, tag: r.leaveType, label: dayLeaveLabel(r.leaveType), days: take,
          isApproved: r.status === 'APPROVED', source: 'RECORD', sourceId: r.id,
          ritualMeta: r.leaveType === 'INDIGENOUS'
            ? { noticeYear: r.ritualNoticeYear ?? r.year, relation: r.ritualRelation ?? null, tribe: r.ritualTribe ?? null, name: r.ritualName ?? null }
            : null,
        });
      }
    }
  }

  for (const h of history) {
    if (h.kind !== 'DETAIL' || !h.startDate || !LEAVE_TYPES[h.leaveType]?.isDayLeave || h.days <= 0) continue;
    const end = h.endDate ?? h.startDate;
    for (const sl of splitDateRangeDays(h.startDate, end, h.days)) {
      out.push({
        date: sl.date,
        tag: h.leaveType,
        label: dayLeaveLabel(h.leaveType),
        days: sl.days,
        isApproved: true,
        source: 'HISTORY_DETAIL',
        sourceId: h.id,
      });
    }
  }

  // 連長核定「改為留守」之假日：該日以留守為準，不再顯示原排休之例假
  const stayDays = new Set(schedules.filter((x) => x.mode === 'STAYBEHIND' && x.status === 'APPROVED').flatMap((x) => x.staybehindDates ?? []));
  return out.filter((it) => !(it.tag === 'REGULAR' && stayDays.has(it.date))).sort((a, b) => a.date.localeCompare(b.date));
}

export interface StaybehindDayItem {
  date: YMD;
  days: number;
  reason: string;
  isApproved: boolean;
  scheduleId: string;
}

/** 將週表／月表留守天數對應至實際留守日期（若有 staybehindDates 則直接採用，否則對應至該週週六、週日） */
export function buildAllStaybehindDayItems(schedules: readonly WeeklyScheduleEntry[]): StaybehindDayItem[] {
  const out: StaybehindDayItem[] = [];
  for (const s of schedules) {
    if (s.status === 'REJECTED_BY_HR' || s.status === 'DRAFT') continue;
    const sbDays = s.mode === 'STAYBEHIND' ? (s.staybehindDays || s.staybehindDates?.length || 2) : s.staybehindDays;
    if (sbDays <= 0) continue;
    if (s.staybehindDates && s.staybehindDates.length > 0) {
      for (const d of s.staybehindDates) {
        out.push({
          date: d,
          days: 1,
          reason: s.staybehindReason || '在營留守',
          isApproved: s.status === 'APPROVED',
          scheduleId: s.id,
        });
      }
      continue;
    }
    const sat = addDaysYmd(s.weekStart, 5);
    const sun = addDaysYmd(s.weekStart, 6);
    const candidateDates = [sat, sun].filter((d) =>
      s.mode === 'STAYBEHIND' || !s.leaveStartDate || !s.leaveEndDate || d < s.leaveStartDate || d > s.leaveEndDate,
    );
    const targetDates = candidateDates.length > 0 ? candidateDates : [sat];
    let rem = sbDays;
    for (let i = 0; i < targetDates.length && rem > 0; i++) {
      const take = i === targetDates.length - 1 ? rem : Math.min(1, rem);
      out.push({
        date: targetDates[i],
        days: take,
        reason: s.staybehindReason || '在營留守',
        isApproved: s.status === 'APPROVED',
        scheduleId: s.id,
      });
      rem = Math.round((rem - take) * 2) / 2;
    }
  }
  return out;
}

/** 按假別統計一段日期區間內的排假日數（依例假、慰勞假、補假、榮譽假、其他假別排序） */
export function summarizeItemsByTag(items: readonly DailyLeaveItem[]): { tag: DayLeaveTag; label: string; days: number }[] {
  const map = new Map<DayLeaveTag, number>();
  for (const it of items) {
    map.set(it.tag, Math.round(((map.get(it.tag) ?? 0) + it.days) * 2) / 2);
  }
  const order = (t: DayLeaveTag): number => {
    if (t === 'REGULAR') return 0;
    if (t === 'COMFORT') return 1;
    if (t === 'COMPENSATORY') return 2;
    if (t === 'HONOR') return 3;
    if (t === 'ADVANCE') return 4;
    if (t === 'UNREPORTED') return 99;
    return 10;
  };
  return [...map.entries()]
    .map(([tag, days]) => ({ tag, label: dayLeaveLabel(tag), days }))
    .sort((a, b) => order(a.tag) - order(b.tag) || a.label.localeCompare(b.label, 'zh-Hant'));
}
