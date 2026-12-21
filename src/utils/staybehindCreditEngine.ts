import type { StaybehindConflict, StaybehindConflictDecision, WeeklyScheduleEntry, YMD } from '../types/models';
import { classifyRegularHolidaysInRange, isRegularHolidayYmd } from './nationalHolidays';

/**
 * 排留守補假入帳引擎：
 * - 框選區間內只有週六、週日與國定假日改排「留守」（同日兼週末與國定假日僅計 1 日），平日一律不動。
 * - 留守以日數計，不扣任何假別；每留守 1 日產生 1 日補假。
 * - 補假先抵該員尚未抵銷之預假（欠部隊假），剩餘才加進補假餘額。
 * - 入帳以「留守日期」為單位取聯集：同一人同一天不論儲存、送審或核准幾次，都只入帳 1 日。
 * - 禁足管制之留守（confinementApplied）依處分規則強制留守不補假，不產生補假。
 */

const half = (n: number) => Math.round(n * 2) / 2;

/** 框選區間內應改排為留守的日期：僅週六、週日與國定假日（每個日期只出現一次，已排序） */
export function staybehindDatesInRange(startDate: YMD, endDate: YMD): YMD[] {
  const lo = startDate <= endDate ? startDate : endDate;
  const hi = startDate <= endDate ? endDate : startDate;
  return classifyRegularHolidaysInRange(lo, hi).regularHolidays.map((r) => r.date);
}

/** 單筆留守紀錄可入帳補假之日期（只認週末／國定假日；禁足管制留守不補假） */
export function creditableDatesOfEntry(e: WeeklyScheduleEntry): YMD[] {
  if (e.mode !== 'STAYBEHIND' || e.confinementApplied) return [];
  return (e.staybehindDates ?? []).filter((d) => isRegularHolidayYmd(d));
}

/**
 * 某員於某年度已入帳的留守日期（聯集去重）。
 * statuses 預設只認已核准（APPROVED）；送出前試算時可傳入含待審狀態，避免同一天重複試算。
 */
export function collectStaybehindCreditDates(
  schedules: readonly WeeklyScheduleEntry[],
  personId: string,
  year: number | null,
  statuses: readonly WeeklyScheduleEntry['status'][] = ['APPROVED'],
  excludeEntryId?: string | null,
): YMD[] {
  const set = new Set<YMD>();
  for (const e of schedules) {
    if (e.personId !== personId || !statuses.includes(e.status)) continue;
    if (excludeEntryId && e.id === excludeEntryId) continue;
    for (const d of creditableDatesOfEntry(e)) {
      if (year === null || Number(d.slice(0, 4)) === year) set.add(d);
    }
  }
  return [...set].sort();
}

export interface StaybehindSettlement {
  /** 留守日數（1 日 = 1 日補假） */
  staybehindDays: number;
  /** 抵銷尚欠預假之日數 */
  advanceOffsetDays: number;
  /** 實際新增至補假餘額之日數 */
  compensatoryCreditDays: number;
}

/** 依留守日數與尚欠預假淨額結算：先抵預假，剩餘轉補假 */
export function settleStaybehind(staybehindDays: number, advanceOutstanding: number): StaybehindSettlement {
  const stay = Math.max(0, half(staybehindDays));
  const debt = Math.max(0, half(advanceOutstanding));
  const offset = Math.min(stay, debt);
  return { staybehindDays: stay, advanceOffsetDays: offset, compensatoryCreditDays: half(stay - offset) };
}

export interface StaybehindPreviewYear {
  year: number;
  newDates: YMD[];
  advanceOutstandingBefore: number;
  settlement: StaybehindSettlement;
}

export interface StaybehindPersonPreview {
  /** 本次框選範圍內的週末／國定假日 */
  candidateDates: YMD[];
  /** 本次直接排為留守之日期（該員當天無排休、也未排過留守） */
  newDates: YMD[];
  /** 已排過留守（或已列為留守衝突）而不重複排入的日期 */
  alreadyStayDates: YMD[];
  /** 該員當天已排休之假日：標示衝突、照常送審，由連長逐筆決定保留休假或改為留守 */
  conflicts: StaybehindConflict[];
  byYear: StaybehindPreviewYear[];
  /** 只計直接排入之日期（衝突日待連長決定，不先入帳） */
  totals: StaybehindSettlement;
  /** 試算：若連長將全部衝突日改為留守，總計之抵預假／新增補假 */
  totalsIfAllConverted: StaybehindSettlement;
}

const PENDING_STATUSES: WeeklyScheduleEntry['status'][] = ['DRAFT', 'AWAITING_REPORT', 'PENDING_HR', 'PENDING_COMMANDER', 'APPROVED'];

function projectByYear(opts: {
  personId: string; dates: YMD[]; schedules: readonly WeeklyScheduleEntry[];
  advanceGrossByYear: (year: number) => number; excludeEntryId?: string | null; confinement?: boolean;
}): { byYear: StaybehindPreviewYear[]; totals: StaybehindSettlement } {
  const years = [...new Set(opts.dates.map((d) => Number(d.slice(0, 4))))].sort();
  const byYear: StaybehindPreviewYear[] = years.map((y) => {
    const newInYear = opts.dates.filter((d) => Number(d.slice(0, 4)) === y);
    const gross = Math.max(0, opts.advanceGrossByYear(y));
    const prior = collectStaybehindCreditDates(opts.schedules, opts.personId, y, PENDING_STATUSES, opts.excludeEntryId).length;
    const before = settleStaybehind(prior, gross);
    const after = settleStaybehind(opts.confinement ? prior : prior + newInYear.length, gross);
    return {
      year: y, newDates: newInYear, advanceOutstandingBefore: half(gross - before.advanceOffsetDays),
      settlement: {
        staybehindDays: newInYear.length,
        advanceOffsetDays: half(after.advanceOffsetDays - before.advanceOffsetDays),
        compensatoryCreditDays: half(after.compensatoryCreditDays - before.compensatoryCreditDays),
      },
    };
  });
  const totals = byYear.reduce<StaybehindSettlement>((acc, y) => ({
    staybehindDays: half(acc.staybehindDays + y.settlement.staybehindDays),
    advanceOffsetDays: half(acc.advanceOffsetDays + y.settlement.advanceOffsetDays),
    compensatoryCreditDays: half(acc.compensatoryCreditDays + y.settlement.compensatoryCreditDays),
  }), { staybehindDays: 0, advanceOffsetDays: 0, compensatoryCreditDays: 0 });
  return { byYear, totals };
}

/**
 * 送出前逐人試算：
 * - leaveOn(date)：該員當天已排休之來源（排週表／請假申請／正式假單），無則 null。
 * - 既有（已核准＋待審）留守日期先行淨額結算，本次只計增量，與存摺入帳結果一致且可重複試算。
 */
export function previewStaybehindForPerson(opts: {
  personId: string;
  startDate: YMD;
  endDate: YMD;
  schedules: readonly WeeklyScheduleEntry[];
  leaveOn: (date: YMD) => Omit<StaybehindConflict, 'date'> | null;
  advanceGrossByYear: (year: number) => number;
  excludeEntryId?: string | null;
  confinement?: boolean;
}): StaybehindPersonPreview {
  const candidateDates = staybehindDatesInRange(opts.startDate, opts.endDate);
  const existingStay = new Set<YMD>();
  for (const e of opts.schedules) {
    if (e.personId !== opts.personId || e.mode !== 'STAYBEHIND' || !PENDING_STATUSES.includes(e.status)) continue;
    if (opts.excludeEntryId && e.id === opts.excludeEntryId) continue;
    for (const d of e.staybehindDates ?? []) existingStay.add(d);
    // 尚待連長決定之衝突日也視為已排，避免重複送出同一衝突
    if (e.status !== 'APPROVED') for (const c of e.staybehindConflicts ?? []) existingStay.add(c.date);
  }
  const alreadyStayDates = candidateDates.filter((d) => existingStay.has(d));
  const conflicts: StaybehindConflict[] = [];
  const newDates: YMD[] = [];
  for (const d of candidateDates) {
    if (existingStay.has(d)) continue;
    const src = opts.leaveOn(d);
    if (src) conflicts.push({ date: d, ...src });
    else newDates.push(d);
  }
  const base = { personId: opts.personId, schedules: opts.schedules, advanceGrossByYear: opts.advanceGrossByYear, excludeEntryId: opts.excludeEntryId, confinement: opts.confinement };
  const direct = projectByYear({ ...base, dates: newDates });
  const all = projectByYear({ ...base, dates: [...newDates, ...conflicts.map((c) => c.date)].sort() });
  return { candidateDates, newDates, alreadyStayDates, conflicts, byYear: direct.byYear, totals: direct.totals, totalsIfAllConverted: all.totals };
}

/** 連長核定時套用逐筆決定：改為留守之衝突日併入留守日期；保留休假者維持原排休 */
export function applyConflictDecisions(
  entry: WeeklyScheduleEntry,
  decisions: Readonly<Record<YMD, StaybehindConflictDecision>>,
): WeeklyScheduleEntry {
  const conflicts = entry.staybehindConflicts ?? [];
  if (conflicts.length === 0) return entry;
  const missing = conflicts.filter((c) => decisions[c.date] !== 'KEEP_LEAVE' && decisions[c.date] !== 'CONVERT_TO_STAY');
  if (missing.length > 0) {
    throw new Error(`尚有 ${missing.length} 筆排休與留守衝突未決定（${missing.map((c) => c.date).join('、')}）`);
  }
  const converted = conflicts.filter((c) => decisions[c.date] === 'CONVERT_TO_STAY').map((c) => c.date);
  // 衝突日從不屬於原排留守日期；先移除再依本次決定併入，連長改判時可正確回復
  const conflictSet = new Set(conflicts.map((c) => c.date));
  const base = (entry.staybehindDates ?? []).filter((d) => !conflictSet.has(d));
  const dates = [...new Set([...base, ...converted])].sort();
  const picked: Record<YMD, StaybehindConflictDecision> = {};
  for (const c of conflicts) picked[c.date] = decisions[c.date];
  return { ...entry, staybehindDates: dates, staybehindDays: dates.length, staybehindConflictDecisions: picked };
}
