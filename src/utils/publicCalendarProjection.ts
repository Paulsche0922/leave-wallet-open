import { HOURLY_AWAY_LABEL, isHourlyAway } from './hourlyAway';
import type { PublicCalendarEntry, WeeklyScheduleEntry, YMD } from '../types/models'; import { compareDepartment } from './departmentOrder';
import { addDaysYmd, daysBetween, formatShortIso } from './taipeiTime';

/**
 * 將已核定之排表轉為公開行事曆遮罩文件（lw_public_calendar/{id}）：
 * 嚴格剔除所有敏感欄位（不含具體假別 allocations、不含處罰事由、不含留守/禁足事由、不含電話）。
 */
export function toPublicCalendarEntry(
  entry: WeeklyScheduleEntry,
  publishedAtIso: string,
  state: 'PUBLISHED' | 'CANCELLED' = 'PUBLISHED',
): PublicCalendarEntry {
  const sbDates = entry.mode === 'STAYBEHIND'
    ? (entry.staybehindDates && entry.staybehindDates.length > 0
        ? entry.staybehindDates
        : [addDaysYmd(entry.weekStart, 5), addDaysYmd(entry.weekStart, 6)])
    : [];
  return {
    entryId: entry.id,
    weekStart: entry.weekStart,
    personId: entry.personId,
    personDisplayName: entry.personDisplayName,
    department: entry.department,
    rankTier: entry.rankTier,
    mode: entry.mode,
    batchLabel: entry.batchLabel ?? (entry.mode === 'STAYBEHIND' ? '在營留守' : '核定休假'),
    leaveStartDate: entry.leaveStartDate,
    leaveEndDate: entry.leaveEndDate,
    scheduledDays: entry.scheduledDays,
    startAt: entry.startAt,
    endAt: entry.endAt,
    staybehindDates: sbDates,
    state,
    publishedAt: publishedAtIso,
    revision: entry.revision,
  };
}

export interface ClockBatchGroup {
  clock: string;
  items: {
    personId: string;
    personDisplayName: string;
    department: string;
    batchLabel: string;
    spanText: string;
    is0800Warning?: boolean;
  }[];
}

export interface ClockBatchEntryLike {
  personId: string;
  personDisplayName: string;
  department: string;
  mode: 'LEAVE' | 'STAYBEHIND';
  startAt: string | null;
  endAt: string | null;
  batchLabel?: string;
  state?: string;
  status?: string;
  cancelEarlyLeaveApplied?: boolean;
  restoreEarlyLeave?: unknown;
}

/** 週表／值星看板「單日鐘點梯次」分組：統計某日各鐘點放假梯次、收假梯次與全日休假中名單 */
export function groupDayClockBatches(
  targetDate: YMD,
  entries: readonly ClockBatchEntryLike[],
): {
  departBatches: ClockBatchGroup[];
  returnBatches: ClockBatchGroup[];
  allDayAway: { personId: string; personDisplayName: string; department: string; batchLabel: string; spanText: string }[];
} {
  const depMap = new Map<string, ClockBatchGroup['items']>();
  const retMap = new Map<string, ClockBatchGroup['items']>();
  const allDayAway: { personId: string; personDisplayName: string; department: string; batchLabel: string; spanText: string }[] = [];

  for (const e of entries) {
    if ('state' in e && e.state !== 'PUBLISHED') continue;
    if ('status' in e && e.status !== 'APPROVED') continue;
    if (e.mode !== 'LEAVE' || !e.startAt || !e.endAt) continue;

    const depDate = e.startAt.slice(0, 10);
    const depClock = e.startAt.slice(11, 16);
    const retDate = e.endAt.slice(0, 10);
    const retClock = e.endAt.slice(11, 16);
    const batchLabel = isHourlyAway(e) ? HOURLY_AWAY_LABEL : e.batchLabel ?? '核定休假';
    const spanText = `${formatShortIso(e.startAt)} ～ ${formatShortIso(e.endAt)}`;
    const is0800 = !isHourlyAway(e) && ('cancelEarlyLeaveApplied' in e
      ? Boolean(e.cancelEarlyLeaveApplied && !e.restoreEarlyLeave)
      : depClock === '08:00');

    if (depDate === targetDate) {
      const list = depMap.get(depClock) ?? [];
      list.push({ personId: e.personId, personDisplayName: e.personDisplayName, department: e.department, batchLabel, spanText, is0800Warning: is0800 });
      depMap.set(depClock, list);
    }
    if (retDate === targetDate) {
      const list = retMap.get(retClock) ?? [];
      list.push({ personId: e.personId, personDisplayName: e.personDisplayName, department: e.department, batchLabel, spanText });
      retMap.set(retClock, list);
    }
    if (depDate < targetDate && retDate > targetDate && daysBetween(depDate, targetDate) > 0) {
      allDayAway.push({ personId: e.personId, personDisplayName: e.personDisplayName, department: e.department, batchLabel, spanText });
    }
  }

  const toSorted = (m: Map<string, ClockBatchGroup['items']>): ClockBatchGroup[] =>
    [...m.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([clock, items]) => ({
        clock,
        items: items.sort((x, y) => compareDepartment(x.department, y.department) || x.personDisplayName.localeCompare(y.personDisplayName, 'zh-Hant')),
      }));

  return { departBatches: toSorted(depMap), returnBatches: toSorted(retMap), allDayAway };
}

export interface SavedScheduleBlockGroup {
  key: string;
  batchLabel: string;
  startDate: string;
  endDate: string;
  scheduledDays: number;
  regularHolidayDays: number;
  nonRegularDays: number;
  entries: WeeklyScheduleEntry[];
}

export function groupDraftScheduleBlocks(drafts: readonly WeeklyScheduleEntry[]): SavedScheduleBlockGroup[] {
  const map = new Map<string, SavedScheduleBlockGroup>();
  for (const d of drafts) {
    if (d.mode !== 'LEAVE' || !d.leaveStartDate || !d.leaveEndDate) continue;
    const label = (d.batchLabel ?? '').trim() || '未命名區塊';
    const key = `${label}__${d.leaveStartDate}__${d.leaveEndDate}__${d.scheduledDays}`;
    const existing = map.get(key);
    if (existing) {
      existing.entries.push(d);
    } else {
      map.set(key, {
        key,
        batchLabel: label,
        startDate: d.leaveStartDate,
        endDate: d.leaveEndDate,
        scheduledDays: d.scheduledDays,
        regularHolidayDays: d.regularHolidayDays,
        nonRegularDays: d.nonRegularDays,
        entries: [d],
      });
    }
  }
  return [...map.values()].sort(
    (a, b) => a.batchLabel.localeCompare(b.batchLabel, 'zh-Hant') || a.startDate.localeCompare(b.startDate),
  );
}

const CN_NUMS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

export function nextAutoBlockLabel(existingBlocks: readonly SavedScheduleBlockGroup[]): string {
  const used = new Set(existingBlocks.map((b) => b.batchLabel));
  for (let i = 0; i < 30; i += 1) {
    const label = i < CN_NUMS.length ? `區塊${CN_NUMS[i]}` : `區塊${i + 1}`;
    if (!used.has(label)) return label;
  }
  return `區塊${existingBlocks.length + 1}`;
}
