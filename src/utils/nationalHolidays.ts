import type { YMD } from '../types/models';
import { addDaysYmd, isValidYear, isValidYmd, isWeekendYmd, parseYmd } from './taipeiTime';

/**
 * 台灣法定國定假日（紀念日及節日）與例假日（週六、週日、國定假日）統一判定引擎：
 * - 依據現行《紀念日及節日實施條例》動態計算任意年度（不寫死單一年份）：
 *   開國紀念日（01/01）、小年夜、農曆除夕、春節（初一～初三）、和平紀念日（02/28）、
 *   兒童節（04/04）、清明節（定氣 04/04 或 04/05）、勞動節（05/01）、端午節（農曆 5/5）、
 *   軍人節（09/03）、教師節（09/28）、中秋節（農曆 8/15）、國慶日（10/10）、
 *   臺灣光復紀念日（10/25）、行憲紀念日（12/25），以及逢週六、週日之法定補假日。
 * - 個人請假與假參排週表共用同一套例假判定：月曆框選範圍內只要包含週六、週日或國定假日，
 *   該日即自動列為「例假」，計入放假總天數，但不扣慰假、補假或其他假別額度；
 *   同一天同時為週末與國定假日時，該日僅計為 1 日例假，絕不重複計算。
 */
export interface NationalHolidayInfo {
  date: YMD;
  name: string;
  shortName: string;
  isMakeUp: boolean;
}

export type RegularHolidayKind = 'WEEKEND' | 'NATIONAL_HOLIDAY' | 'WEEKEND_AND_NATIONAL_HOLIDAY';

export interface RegularHolidayInfo {
  date: YMD;
  kind: RegularHolidayKind;
  isWeekend: boolean;
  nationalHoliday: NationalHolidayInfo | null;
  shortLabel: string;
  detailLabel: string;
}

export interface RangeRegularHolidaySummary {
  startDate: YMD;
  endDate: YMD;
  dates: YMD[];
  regularHolidays: RegularHolidayInfo[];
  regularHolidayDateSet: ReadonlySet<YMD>;
  regularHolidayDays: number;
  weekendOnlyCount: number;
  nationalHolidayOnlyCount: number;
  overlapCount: number;
  nationalHolidays: NationalHolidayInfo[];
  nonRegularDates: YMD[];
}

const lunarFormatter = new Intl.DateTimeFormat('en-US-u-ca-chinese', {
  timeZone: 'Asia/Taipei',
  month: 'numeric',
  day: 'numeric',
});

function getLunarMonthDay(ymd: YMD): { month: number; day: number; isLeap: boolean } | null {
  const [y, m, d] = ymd.split('-').map(Number);
  const parts = lunarFormatter.formatToParts(new Date(Date.UTC(y, m - 1, d, 4)));
  const mRaw = parts.find((p) => p.type === 'month')?.value ?? '';
  const dRaw = parts.find((p) => p.type === 'day')?.value ?? '';
  const isLeap = /bis|leap/i.test(mRaw);
  const month = Number(mRaw.replace(/\D/g, ''));
  const day = Number(dRaw.replace(/\D/g, ''));
  return month && day ? { month, day, isLeap } : null;
}

/** 春節初一校正：朔時刻接近午夜，各瀏覽器內建農曆會差一天，以政府公布日期為準 */
const LUNAR_NEW_YEAR_FIX: Readonly<Record<number, string>> = { 2027: '02-06', 2030: '02-03' };

function findLunarSolarDate(year: number, targetMonth: number, targetDay: number, searchStartMmDd: string, maxDays: number): YMD | null {
  let cur: YMD = `${year}-${searchStartMmDd}`;
  for (let i = 0; i <= maxDays; i += 1) {
    const l = getLunarMonthDay(cur);
    if (l && !l.isLeap && l.month === targetMonth && l.day === targetDay) return cur;
    cur = addDaysYmd(cur, 1);
  }
  return null;
}

function computeQingmingDate(year: number): YMD {
  const c = year >= 2000 && year <= 2099 ? 4.81 : 5.59;
  const base = year >= 2000 && year <= 2099 ? year - 2000 : year - 1900;
  const day = Math.max(4, Math.min(6, Math.floor(base * 0.2422 + c) - Math.floor(base / 4)));
  return `${year}-04-0${day}`;
}

function buildRawYearHolidays(year: number, into: Map<YMD, NationalHolidayInfo>): void {
  if (!isValidYear(year)) return;
  const occupied = new Set<YMD>(into.keys());
  const put = (date: YMD, name: string, shortName: string, isMakeUp: boolean) => {
    occupied.add(date);
    into.set(date, { date, name, shortName, isMakeUp });
  };
  const nextFreeWorkday = (from: YMD, step: -1 | 1): YMD => {
    let cur = addDaysYmd(from, step);
    while (isWeekendYmd(cur) || occupied.has(cur)) {
      cur = addDaysYmd(cur, step);
    }
    return cur;
  };
  const addWithMakeUp = (date: YMD, name: string, shortName: string, makeUpShort = `${shortName}補`) => {
    const collided = occupied.has(date);
    if (!collided) {
      put(date, name, shortName, false);
    } else {
      // 同日雙節重疊（如兒童節與清明節同在 4/4）：補假一日
      const dt0 = parseYmd(date);
      const step0: -1 | 1 = dt0 && dt0.getDay() === 4 ? 1 : -1;
      const mk = nextFreeWorkday(date, step0);
      put(mk, `${name}補假`, makeUpShort, true);
      return;
    }
    const dt = parseYmd(date);
    if (!dt) return;
    const dow = dt.getDay();
    if (dow === 6) {
      const mk = nextFreeWorkday(date, -1);
      put(mk, `${name}補假`, makeUpShort, true);
    } else if (dow === 0) {
      const mk = nextFreeWorkday(date, 1);
      put(mk, `${name}補假`, makeUpShort, true);
    }
  };

  // 1. 農曆春節連假（小年夜、除夕、初一～初三；撞週六日順延於初三後補假）
  const cny1 = LUNAR_NEW_YEAR_FIX[year] ? `${year}-${LUNAR_NEW_YEAR_FIX[year]}` : findLunarSolarDate(year, 1, 1, '01-15', 50);
  if (cny1) {
    const cnyDefs: [YMD, string, string][] = [
      [addDaysYmd(cny1, -2), '小年夜', '小年夜'],
      [addDaysYmd(cny1, -1), '農曆除夕', '除夕'],
      [cny1, '春節（初一）', '春節'],
      [addDaysYmd(cny1, 1), '春節（初二）', '春節'],
      [addDaysYmd(cny1, 2), '春節（初三）', '春節'],
    ];
    let weekendHits = 0;
    for (const [d, name, shortName] of cnyDefs) {
      put(d, name, shortName, false);
      if (isWeekendYmd(d)) weekendHits += 1;
    }
    let cursor = addDaysYmd(cny1, 2);
    for (let k = 0; k < weekendHits; k += 1) {
      const mk = nextFreeWorkday(cursor, 1);
      put(mk, '春節補假', '春節補', true);
      cursor = mk;
    }
  }

  // 2. 固定國曆與其他農曆法定國定假日
  addWithMakeUp(`${year}-01-01`, '開國紀念日（元旦）', '元旦');
  addWithMakeUp(`${year}-02-28`, '和平紀念日', '228');
  // 兒童節逢週日、隔天就是清明節時，補假順延到清明節之後（例：2027/4/4 週日 → 4/6 補假）
  const qingming = computeQingmingDate(year);
  const reserve = qingming !== `${year}-04-04` && !occupied.has(qingming);
  if (reserve) occupied.add(qingming);
  addWithMakeUp(`${year}-04-04`, '兒童節', '兒童');
  if (reserve) occupied.delete(qingming);
  addWithMakeUp(qingming, '清明節', '清明');
  addWithMakeUp(`${year}-05-01`, '勞動節', '勞動');

  const dragonBoat = findLunarSolarDate(year, 5, 5, '05-20', 45);
  if (dragonBoat) addWithMakeUp(dragonBoat, '端午節', '端午');

  addWithMakeUp(`${year}-09-03`, '軍人節', '軍人');

  const midAutumn = findLunarSolarDate(year, 8, 15, '09-01', 45);
  if (midAutumn) addWithMakeUp(midAutumn, '中秋節', '中秋');

  addWithMakeUp(`${year}-09-28`, '教師節', '教師');
  addWithMakeUp(`${year}-10-10`, '國慶日', '國慶');
  addWithMakeUp(`${year}-10-25`, '臺灣光復紀念日', '光復');
  addWithMakeUp(`${year}-12-25`, '行憲紀念日', '行憲');
}

const yearCache = new Map<number, ReadonlyMap<YMD, NationalHolidayInfo>>();

/** 政府公布日曆與系統試算不同的日子（只記差異）：add＝多放、remove＝不放 */
export interface OfficialHolidayPatch { add: { date: YMD; name: string }[]; remove: YMD[] }
const officialPatches = new Map<number, OfficialHolidayPatch>();

export function setOfficialHolidayPatch(year: number, patch: OfficialHolidayPatch | null): void {
  if (patch) officialPatches.set(year, patch); else officialPatches.delete(year);
  yearCache.delete(year);
}

export function getNationalHolidaysForYear(year: number): ReadonlyMap<YMD, NationalHolidayInfo> {
  const cached = yearCache.get(year);
  if (cached) return cached;
  const combined = new Map<YMD, NationalHolidayInfo>();
  buildRawYearHolidays(year, combined);
  // 納入隔年元旦若逢週六提前於 12/31 補假之跨年情形
  if (isValidYear(year + 1)) buildRawYearHolidays(year + 1, combined);
  const filtered = new Map<YMD, NationalHolidayInfo>();
  const prefix = `${year}-`;
  for (const [k, v] of combined.entries()) {
    if (k.startsWith(prefix)) filtered.set(k, v);
  }
  const patch = officialPatches.get(year);
  for (const d of patch?.remove ?? []) filtered.delete(d);
  for (const h of patch?.add ?? []) filtered.set(h.date, { date: h.date, name: h.name, shortName: h.name.includes('補') ? '補假' : h.name.slice(0, 2), isMakeUp: h.name.includes('補') });
  yearCache.set(year, filtered);
  return filtered;
}

export function getNationalHoliday(ymd: YMD): NationalHolidayInfo | null {
  if (!isValidYmd(ymd)) return null;
  const y = Number(ymd.slice(0, 4));
  return getNationalHolidaysForYear(y).get(ymd) ?? null;
}

export function isNationalHolidayYmd(ymd: YMD): boolean {
  return getNationalHoliday(ymd) !== null;
}

/** 取得單日之法定例假分類（週六、週日、國定假日，或同日重疊）；非例假日回傳 null */
export function getRegularHolidayInfo(ymd: YMD): RegularHolidayInfo | null {
  if (!isValidYmd(ymd)) return null;
  const weekend = isWeekendYmd(ymd);
  const hol = getNationalHoliday(ymd);
  if (!weekend && !hol) return null;
  if (weekend && hol) {
    return {
      date: ymd,
      kind: 'WEEKEND_AND_NATIONAL_HOLIDAY',
      isWeekend: true,
      nationalHoliday: hol,
      shortLabel: hol.shortName,
      detailLabel: `週末＋${hol.name}`,
    };
  }
  if (hol) {
    return {
      date: ymd,
      kind: 'NATIONAL_HOLIDAY',
      isWeekend: false,
      nationalHoliday: hol,
      shortLabel: hol.shortName,
      detailLabel: hol.name,
    };
  }
  return {
    date: ymd,
    kind: 'WEEKEND',
    isWeekend: true,
    nationalHoliday: null,
    shortLabel: '週末',
    detailLabel: '週末例假',
  };
}

/** 是否為法定例假日（週六、週日或國定假日／法定補假日） */
export function isRegularHolidayYmd(ymd: YMD): boolean {
  return getRegularHolidayInfo(ymd) !== null;
}

/**
 * 個人請假與假參排週表共用之框選區間例假分類器：
 * - 僅針對實際框選區間 [startYmd .. endYmd] 內之日期逐日判定，未選到的週末絕不自動加入。
 * - 週六、週日或國定假日皆列為例假；同日同時為週末與國定假日時，該日僅計算 1 次。
 */
export function classifyRegularHolidaysInRange(startYmd: YMD, endYmd: YMD): RangeRegularHolidaySummary {
  const emptySet = new Set<YMD>();
  if (!isValidYmd(startYmd) || !isValidYmd(endYmd)) {
    return {
      startDate: startYmd, endDate: endYmd, dates: [], regularHolidays: [],
      regularHolidayDateSet: emptySet, regularHolidayDays: 0,
      weekendOnlyCount: 0, nationalHolidayOnlyCount: 0, overlapCount: 0,
      nationalHolidays: [], nonRegularDates: [],
    };
  }
  const [s, e] = startYmd <= endYmd ? [startYmd, endYmd] : [endYmd, startYmd];
  const dates: YMD[] = [];
  const regularHolidays: RegularHolidayInfo[] = [];
  const regularHolidayDateSet = new Set<YMD>();
  const nationalHolidays: NationalHolidayInfo[] = [];
  const nonRegularDates: YMD[] = [];
  let weekendOnlyCount = 0;
  let nationalHolidayOnlyCount = 0;
  let overlapCount = 0;

  let cur = s;
  for (let guard = 0; guard <= 400 && cur <= e; guard += 1) {
    dates.push(cur);
    const info = getRegularHolidayInfo(cur);
    if (info) {
      regularHolidays.push(info);
      regularHolidayDateSet.add(cur);
      if (info.kind === 'WEEKEND') weekendOnlyCount += 1;
      else if (info.kind === 'NATIONAL_HOLIDAY') nationalHolidayOnlyCount += 1;
      else overlapCount += 1;
      if (info.nationalHoliday) nationalHolidays.push(info.nationalHoliday);
    } else {
      nonRegularDates.push(cur);
    }
    cur = addDaysYmd(cur, 1);
  }

  return {
    startDate: s,
    endDate: e,
    dates,
    regularHolidays,
    regularHolidayDateSet,
    regularHolidayDays: regularHolidays.length,
    weekendOnlyCount,
    nationalHolidayOnlyCount,
    overlapCount,
    nationalHolidays,
    nonRegularDates,
  };
}

export function getNationalHolidaySetForRange(startYmd: YMD, endYmd: YMD): Set<YMD> {
  const out = new Set<YMD>();
  if (!isValidYmd(startYmd) || !isValidYmd(endYmd) || endYmd < startYmd) return out;
  const y0 = Number(startYmd.slice(0, 4));
  const y1 = Number(endYmd.slice(0, 4));
  for (let y = y0; y <= y1; y += 1) {
    for (const d of getNationalHolidaysForYear(y).keys()) {
      if (d >= startYmd && d <= endYmd) out.add(d);
    }
  }
  return out;
}

/** 所有月曆／週表日期數字共用：週六、週日、國定假日一律紅字 */
export function restDayTextCls(ymd: YMD): string {
  return isRegularHolidayYmd(ymd) ? 'text-red-600' : '';
}
