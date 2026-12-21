import { TZDate } from '@date-fns/tz';
import { addDays, differenceInCalendarDays, format, isValid } from 'date-fns';
import type { YMD } from '../types/models';

/** 所有日期運算鎖定台灣時間（UTC+8） */
export const TAIPEI_TZ = 'Asia/Taipei';

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function nowTaipei(): TZDate {
  return TZDate.tz(TAIPEI_TZ);
}

export function todayTaipei(now: Date = new Date()): YMD {
  return format(new TZDate(now.getTime(), TAIPEI_TZ), 'yyyy-MM-dd');
}

export function currentYearTaipei(now: Date = new Date()): number {
  return Number(todayTaipei(now).slice(0, 4));
}

export const MIN_VALID_YEAR = 2000;
export const MAX_VALID_YEAR = 2100;

export function isValidYear(y: number): boolean {
  return Number.isInteger(y) && y >= MIN_VALID_YEAR && y <= MAX_VALID_YEAR;
}

/** 解析選填年度：未指定（空白／null／undefined）時自動採用台灣時間當年 */
export function resolveYearInput(raw: string | number | null | undefined, now: Date = new Date()): { year: number; error: string | null } {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { year: currentYearTaipei(now), error: null };
  }
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!isValidYear(n)) return { year: NaN, error: `年度須為 ${MIN_VALID_YEAR}～${MAX_VALID_YEAR} 之整數` };
  return { year: n, error: null };
}

/** 嚴格解析 YYYY-MM-DD（含日曆合法性檢查），回傳台灣時區午夜 */
export function parseYmd(s: string): TZDate | null {
  const m = YMD_RE.exec(s.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new TZDate(y, mo - 1, d, TAIPEI_TZ);
  if (!isValid(dt) || dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

export function isValidYmd(s: string): boolean {
  return parseYmd(s) !== null;
}

/** 接受 2027/1/5、2027-01-05、116/1/5（民國）等寫法並正規化為 YYYY-MM-DD */
export function normalizeDateInput(raw: string): YMD | null {
  const s = raw.trim();
  if (!s) return null;
  const m = /^(\d{2,4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (!m) return null;
  let y = Number(m[1]);
  if (m[1].length <= 3) y += 1911; // 民國年
  const ymd = `${y}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isValidYmd(ymd) ? ymd : null;
}

export function daysBetween(from: YMD, to: YMD): number {
  const a = parseYmd(from);
  const b = parseYmd(to);
  if (!a || !b) throw new Error(`invalid date ${from} / ${to}`);
  return differenceInCalendarDays(b, a);
}

export function addDaysYmd(d: YMD, n: number): YMD {
  const dt = parseYmd(d);
  if (!dt) throw new Error(`invalid date ${d}`);
  return format(addDays(dt, n), 'yyyy-MM-dd');
}

/** 週六日（台灣時區） */
export function isWeekendYmd(d: YMD): boolean {
  const dt = parseYmd(d);
  if (!dt) return false;
  const dow = dt.getDay();
  return dow === 0 || dow === 6;
}

/** 計算 (from, to) 開區間內的紅字假日數：週六日＋（已確認的）國定假日 */
export function countRedDaysBetween(fromExclusive: YMD, toExclusive: YMD, holidays: ReadonlySet<YMD> = new Set()): number {
  const total = daysBetween(fromExclusive, toExclusive);
  let count = 0;
  for (let i = 1; i < total; i++) {
    const d = addDaysYmd(fromExclusive, i);
    if (isWeekendYmd(d) || holidays.has(d)) count++;
  }
  return count;
}

export function formatTaipeiDateTime(ms: number): string {
  return format(new TZDate(ms, TAIPEI_TZ), 'yyyy/MM/dd HH:mm');
}

export function ymdToTaipeiStartMs(d: YMD): number {
  const dt = parseYmd(d);
  if (!dt) throw new Error(`invalid date ${d}`);
  return dt.getTime();
}

export function nowIsoTaipei(now: Date = new Date()): string {
  return format(new TZDate(now.getTime(), TAIPEI_TZ), "yyyy-MM-dd'T'HH:mm:ss'+08:00'");
}

const DOW_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const;

export function dowLabel(d: YMD): string {
  const dt = parseYmd(d);
  return dt ? DOW_LABELS[dt.getDay()] : '';
}

/** 取得任一日期所在週的週一（YYYY-MM-DD，台灣時區，週一為一週起始） */
export function startOfWeekMonday(d: YMD): YMD {
  const dt = parseYmd(d);
  if (!dt) throw new Error(`invalid date ${d}`);
  const dow = dt.getDay(); // 0=Sun, 1=Mon ... 6=Sat
  const diff = dow === 0 ? -6 : 1 - dow;
  return addDaysYmd(d, diff);
}

/** 回傳週一至週日共 7 天之 YYYY-MM-DD 陣列 */
export function weekDaysOf(weekStartMonday: YMD): YMD[] {
  const mon = startOfWeekMonday(weekStartMonday);
  return Array.from({ length: 7 }, (_, i) => addDaysYmd(mon, i));
}

export function daysInMonth(year: number, month1To12: number): number {
  return new Date(year, month1To12, 0).getDate();
}

/** 產生指定年月（month: 1..12）之 7 欄月曆格（週日起始，前後補 null） */
export function monthCalendarCells(year: number, month1To12: number): (YMD | null)[] {
  const mm = String(month1To12).padStart(2, '0');
  const firstYmd = `${year}-${mm}-01`;
  const firstDt = parseYmd(firstYmd);
  if (!firstDt) return [];
  const leading = firstDt.getDay();
  const count = daysInMonth(year, month1To12);
  const cells: (YMD | null)[] = Array.from({ length: leading }, () => null);
  for (let d = 1; d <= count; d++) cells.push(`${year}-${mm}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/** 格式化 ISO (+08:00) 為精簡手機顯示，例：12/18(五) 16:00 */
export function formatShortIso(iso: string): string {
  const ymd = iso.slice(0, 10);
  const hm = iso.slice(11, 16);
  if (!isValidYmd(ymd)) return iso;
  return `${ymd.slice(5).replace('-', '/')}(${dowLabel(ymd)}) ${hm}`;
}
