import type { HistoryEntry, HistoryKind, LeaveType, YMD } from '../types/models';
import { isValidYmd, daysBetween } from './taipeiTime';
import { LEAVE_TYPES } from '../constants/leaveTypes';
import { splitDateRangeDays } from './dailyLeaveAllocator';

/**
 * 歷史補登帳（如 2026）：休假只計日數，不計次數。
 * - SUMMARY：年度日數合計（無起訖日期），直接記錄該年度已休日數（0.5 的倍數）。
 * - DETAIL：具實際起訖日之休假明細；未填日數時自動以起訖日曆天數計算（請 3 天即記 3 日），跨年明細按實際休假日期自動拆分至各年度。
 * - 同一人、同一年、同一假別「年度合計」與「日期明細」不可並存，防止重複加總。
 */

export const summaryId = (personId: string, year: number, t: LeaveType) => `S_${personId}_${year}_${t}`;
export const detailId = (personId: string, t: LeaveType, start: YMD, end: YMD) => `D_${personId}_${t}_${start}_${end}`;

export interface HistoryInput {
  personId: string;
  year: number;
  leaveType: LeaveType;
  kind: HistoryKind;
  days: number | null;
  startDate: YMD | null;
  endDate: YMD | null;
  note: string;
}

export function resolveHistoryDays(h: Pick<HistoryInput, 'kind' | 'days' | 'startDate' | 'endDate'>): number | null {
  if (h.days !== null) return h.days;
  if (h.kind === 'DETAIL' && h.startDate && h.endDate && isValidYmd(h.startDate) && isValidYmd(h.endDate)) {
    const span = daysBetween(h.startDate, h.endDate) + 1;
    return span > 0 ? span : null;
  }
  return null;
}

export function validateHistoryInput(h: HistoryInput, currentYear: number): string[] {
  const errs: string[] = [];
  if (!h.personId) errs.push('缺少人員');
  if (!LEAVE_TYPES[h.leaveType]?.isDayLeave) errs.push('請選擇計日之休假假別');
  if (!Number.isInteger(h.year) || h.year < 2000 || h.year > currentYear + 1) errs.push(`年度不合理：${h.year}`);

  const resolvedDays = resolveHistoryDays(h);
  if (h.kind === 'SUMMARY') {
    if (h.startDate || h.endDate) errs.push('年度合計不可填日期；有起訖日期請改用「日期明細」');
    if (resolvedDays === null || !Number.isFinite(resolvedDays) || resolvedDays < 0 || (resolvedDays * 2) % 1 !== 0) {
      errs.push('年度合計須填寫休假日數（0.5 的非負倍數）');
    }
  } else {
    if (!h.startDate || !h.endDate) {
      errs.push('日期明細須填寫實際起訖日；無日期請改登「年度日數合計」');
    } else if (!isValidYmd(h.startDate) || !isValidYmd(h.endDate)) {
      errs.push('日期格式錯誤');
    } else {
      if (daysBetween(h.startDate, h.endDate) < 0) errs.push('迄日不可早於起日');
      const startYr = Number(h.startDate.slice(0, 4));
      // 跨年度歲時祭儀假：允許公告年度為前一年（如 2026 公告之跨年祭儀於 2027 年初放假，額度依規定歸屬 2026 公告年度）
      const validCrossYearRitual = h.leaveType === 'INDIGENOUS' && (startYr === h.year || startYr === h.year + 1);
      if (!validCrossYearRitual && startYr !== h.year) errs.push('起日年份須與所選年度一致');
    }
    if (resolvedDays === null || !Number.isFinite(resolvedDays) || resolvedDays <= 0 || (resolvedDays * 2) % 1 !== 0) {
      errs.push('休假日數須為大於 0 且為 0.5 的倍數');
    }
  }
  return errs;
}

export function toEntry(h: HistoryInput, source: HistoryEntry['source']): HistoryEntry {
  const days = resolveHistoryDays(h) ?? 0;
  const id = h.kind === 'SUMMARY'
    ? summaryId(h.personId, h.year, h.leaveType)
    : detailId(h.personId, h.leaveType, h.startDate!, h.endDate!);
  return {
    id,
    personId: h.personId,
    year: h.year,
    leaveType: h.leaveType,
    kind: h.kind,
    days,
    startDate: h.kind === 'DETAIL' ? h.startDate : null,
    endDate: h.kind === 'DETAIL' ? h.endDate : null,
    note: h.note,
    source,
  };
}

export interface ConflictCheck {
  ok: boolean;
  reason?: string;
}

function entryTouchesYear(e: HistoryEntry, year: number): boolean {
  // 歲時祭儀假依國軍規定以「公告年度（e.year）」歸屬額度，不將跨年祭儀日數拆入次一年度額度
  if (e.leaveType === 'INDIGENOUS') return e.year === year;
  if (e.kind === 'SUMMARY' || !e.startDate) return e.year === year;
  const y1 = Number(e.startDate.slice(0, 4));
  const y2 = Number((e.endDate ?? e.startDate).slice(0, 4));
  return year >= y1 && year <= y2;
}

/** 檢查新紀錄是否重複，或造成同年度同假別「合計＋明細」重複加總 */
export function checkHistoryConflict(entry: HistoryEntry, existing: readonly HistoryEntry[]): ConflictCheck {
  if (existing.some((e) => e.id === entry.id)) {
    return { ok: false, reason: entry.kind === 'SUMMARY' ? '同年同假別已有年度日數合計（重複）' : '相同起訖日的休假明細已存在（重複）' };
  }
  const touchedYears = entry.kind === 'DETAIL' && entry.startDate
    ? [...new Set([Number(entry.startDate.slice(0, 4)), Number((entry.endDate ?? entry.startDate).slice(0, 4))])]
    : [entry.year];

  for (const y of touchedYears) {
    const sameKey = existing.filter((e) => e.personId === entry.personId && e.leaveType === entry.leaveType && entryTouchesYear(e, y));
    if (entry.kind === 'DETAIL' && sameKey.some((e) => e.kind === 'SUMMARY')) {
      return { ok: false, reason: `${y} 年同假別已登「年度日數合計」，再登明細會重複加總；請先刪除合計或直接修改合計日數` };
    }
    if (entry.kind === 'SUMMARY' && sameKey.some((e) => e.kind === 'DETAIL')) {
      return { ok: false, reason: `${y} 年同假別已有日期明細，再登年度合計會重複加總` };
    }
  }
  return { ok: true };
}

export interface YearTypeAggregate {
  leaveType: LeaveType;
  days: number;
  mode: HistoryKind;
  ignoredDetails: number;
}

/** 彙總某人某年度之歷史補登日數（跨年之 DETAIL 明細按實際休假日期精準切分到各年度） */
export function aggregateHistoryYear(entries: readonly HistoryEntry[], personId: string, year: number): Map<LeaveType, YearTypeAggregate> {
  const out = new Map<LeaveType, YearTypeAggregate>();
  const mine = entries.filter((e) => e.personId === personId && entryTouchesYear(e, year));
  const types = new Set(mine.map((e) => e.leaveType));
  for (const t of types) {
    const rows = mine.filter((e) => e.leaveType === t);
    const summary = rows.find((e) => e.kind === 'SUMMARY' && e.year === year);
    const details = rows.filter((e) => e.kind === 'DETAIL');
    if (summary) {
      out.set(t, { leaveType: t, days: summary.days, mode: 'SUMMARY', ignoredDetails: details.length });
    } else {
      let sum = 0;
      for (const d of details) {
        if (!d.startDate) continue;
        if (t === 'INDIGENOUS') {
          if (d.year === year) sum = Math.round((sum + d.days) * 2) / 2;
          continue;
        }
        for (const sl of splitDateRangeDays(d.startDate, d.endDate ?? d.startDate, d.days)) {
          if (Number(sl.date.slice(0, 4)) === year) {
            sum = Math.round((sum + sl.days) * 2) / 2;
          }
        }
      }
      if (sum > 0) out.set(t, { leaveType: t, days: sum, mode: 'DETAIL', ignoredDetails: 0 });
    }
  }
  return out;
}
