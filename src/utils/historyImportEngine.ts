import type { HistoryEntry } from '../types/models';
import { parseLeaveType } from '../constants/leaveTypes';
import { currentYearTaipei, normalizeDateInput, resolveYearInput } from './taipeiTime';
import { checkHistoryConflict, toEntry, validateHistoryInput, type HistoryInput } from './historyLedgerEngine';
import { normalizePhone, parseCsv, parseHalfDay, resolveHeaders, summarize, type PreviewResult, type PreviewRow, type RowStatus } from './csvImportEngine';

/**
 * 歷史補登 CSV（如 2026 及各年度）：休假只計日數，不填寫次數。
 * - 無起訖日 → 年度日數合計（SUMMARY），「天數」必填。
 * - 有起訖日 → 日期明細（DETAIL），「天數」選填（留白自動依起訖日曆天數計算，請 3 天即記 3 日）。
 * - 同年同假別合計與明細不可並存；重複列標示為 DUPLICATE。
 */
const HISTORY_HEADERS: Record<string, string[]> = {
  phone: ['手機', '手機號碼', 'phone'],
  personId: ['人員ID', 'personId'],
  year: ['年度', 'year'],
  leaveType: ['假別', 'leaveType'],
  days: ['天數', '日數', 'days'],
  start: ['起日', '開始日', 'startDate'],
  end: ['迄日', '結束日', 'endDate'],
  note: ['備註', 'note'],
};

export interface PersonLookup {
  byPhone: ReadonlyMap<string, string>;
  byId: ReadonlySet<string>;
}

export interface HistoryCsvOptions {
  currentYear?: number;
  /** CSV 列未填年度時的指定年度；未指定時自動使用台灣時間當年 */
  defaultYear?: number | string | null;
  now?: Date;
}

export function previewHistoryCsv(
  text: string,
  people: PersonLookup,
  existing: readonly HistoryEntry[],
  opts: number | HistoryCsvOptions = {},
): PreviewResult<HistoryEntry> {
  const o: HistoryCsvOptions = typeof opts === 'number' ? { currentYear: opts } : opts;
  const currentYear = o.currentYear ?? currentYearTaipei(o.now);
  const hasExplicitDefault = o.defaultYear !== undefined && o.defaultYear !== null && String(o.defaultYear).trim() !== '';
  const defaultYearRes = hasExplicitDefault ? resolveYearInput(o.defaultYear, o.now) : { year: currentYear, error: null };

  const { headers, records } = parseCsv(text);
  const map = resolveHeaders(headers, HISTORY_HEADERS);
  const missing: string[] = [];
  if (!map.phone && !map.personId) missing.push('手機 或 人員ID');
  if (!map.leaveType) missing.push(HISTORY_HEADERS.leaveType[0]);
  if (!map.days && (!map.start || !map.end)) missing.push('天數（或起日＋迄日）');

  const accepted: HistoryEntry[] = [...existing];
  const lineOf = new Map<string, number>();
  const rows: PreviewRow<HistoryEntry>[] = records.map((raw, i) => {
    const line = i + 2;
    const get = (k: string) => (map[k] ? (raw[map[k]!] ?? '').trim() : '');
    if (missing.length) return { line, raw, value: null, errors: ['缺少必要欄位'], duplicateOf: null, status: 'ERROR' as RowStatus };
    const errors: string[] = [];
    const pidRaw = get('personId');
    const phone = normalizePhone(get('phone'));
    const personId = pidRaw && people.byId.has(pidRaw) ? pidRaw : phone ? (people.byPhone.get(phone) ?? null) : null;
    if (!personId) errors.push('找不到此人員（請先建檔或核對手機／人員ID）');
    const leaveType = parseLeaveType(get('leaveType'));
    if (!leaveType) errors.push(`無法辨識假別「${get('leaveType')}」`);
    const startRaw = get('start');
    const endRaw = get('end');
    const startDate = startRaw ? normalizeDateInput(startRaw) : null;
    const endDate = endRaw ? normalizeDateInput(endRaw) : null;
    if (startRaw && !startDate) errors.push('起日格式錯誤');
    if (endRaw && !endDate) errors.push('迄日格式錯誤');
    const kind = startRaw || endRaw ? 'DETAIL' : 'SUMMARY';

    const yRaw = get('year');
    let year = defaultYearRes.year;
    if (yRaw) {
      year = Number(yRaw);
    } else if (kind === 'DETAIL' && startDate) {
      year = Number(startDate.slice(0, 4));
    } else if (defaultYearRes.error) {
      errors.push(`指定補登${defaultYearRes.error}`);
    }

    const days = parseHalfDay(get('days'), '天數', errors);
    if (errors.length || !personId || !leaveType) return { line, raw, value: null, errors, duplicateOf: null, status: 'ERROR' as RowStatus };

    const input: HistoryInput = { personId, year, leaveType, kind, days, startDate, endDate, note: get('note') };
    const vErrs = validateHistoryInput(input, currentYear);
    if (vErrs.length) return { line, raw, value: null, errors: vErrs, duplicateOf: null, status: 'ERROR' as RowStatus };

    const entry = toEntry(input, 'IMPORT');
    const conflict = checkHistoryConflict(entry, accepted);
    if (!conflict.ok) {
      const prev = lineOf.get(entry.id);
      const reason = prev ? `與第 ${prev} 列重複` : conflict.reason!;
      return { line, raw, value: null, errors: [], duplicateOf: reason, status: 'DUPLICATE' as RowStatus };
    }
    accepted.push(entry);
    lineOf.set(entry.id, line);
    return { line, raw, value: entry, errors: [], duplicateOf: null, status: 'OK' as RowStatus };
  });
  return summarize(rows, missing);
}
