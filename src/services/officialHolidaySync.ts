import type { YMD } from '../types/models';
import { getNationalHolidaysForYear, setOfficialHolidayPatch, type OfficialHolidayPatch } from '../utils/nationalHolidays';
import { addDaysYmd, currentYearTaipei, daysBetween, isWeekendYmd } from '../utils/taipeiTime';

/**
 * 每天一次抓取人事行政總處公布的辦公日曆（公開整理檔、免費、不帶任何個人資料），自動修正今年與明年的國定假日。
 * - 抓不到、還沒公布、格式不對、或與系統試算差太多：一律不採用，沿用系統試算。
 * - 軍人節只有軍人放假，辦公日曆不會列，永遠保留。
 */
const SOURCE = 'https://cdn.jsdelivr.net/gh/ruyut/TaiwanCalendar/data';
const KEY = 'lw_official_holidays_v1';
const RECHECK_MS = 24 * 3_600_000;
const MAX_DIFF_DAYS = 8;

type Cache = Record<string, { patch: OfficialHolidayPatch | null; at: number }>;

/** 比對官方日曆與系統試算（呼叫前須先清掉該年度既有修正）；資料可疑回傳 null */
export function buildOfficialPatch(year: number, raw: unknown): OfficialHolidayPatch | null {
  const total = daysBetween(`${year}-01-01`, `${year + 1}-01-01`);
  if (!Array.isArray(raw) || raw.length !== total) return null;
  const ours = getNationalHolidaysForYear(year);
  const patch: OfficialHolidayPatch = { add: [], remove: [] };
  let date: YMD = `${year}-01-01`;
  for (const item of raw as { date?: unknown; isHoliday?: unknown; description?: unknown }[]) {
    if (item?.date !== date.replace(/-/g, '') || typeof item.isHoliday !== 'boolean') return null;
    if (!isWeekendYmd(date)) {
      const mine = ours.get(date);
      if (item.isHoliday && !mine) patch.add.push({ date, name: String(item.description || '放假日').slice(0, 20) });
      if (!item.isHoliday && mine && !mine.name.startsWith('軍人節')) patch.remove.push(date);
    }
    date = addDaysYmd(date, 1);
  }
  return patch.add.length + patch.remove.length > MAX_DIFF_DAYS ? null : patch;
}

function readCache(): Cache {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Cache; } catch { return {}; }
}

const effective = (p: OfficialHolidayPatch | null) => (p && p.add.length + p.remove.length > 0 ? JSON.stringify(p) : '');

export function applyCachedOfficialHolidays(): void {
  for (const [y, v] of Object.entries(readCache())) if (Array.isArray(v?.patch?.add) && Array.isArray(v.patch.remove)) setOfficialHolidayPatch(Number(y), v.patch);
}

/** 回傳 true＝日期有變，畫面要重算 */
export async function syncOfficialHolidays(now = Date.now()): Promise<boolean> {
  const cache = readCache(); let changed = false;
  const cur = currentYearTaipei();
  for (const year of [cur, cur + 1]) {
    const old = cache[year];
    if (old && now - old.at < RECHECK_MS) continue;
    try {
      const res = await fetch(`${SOURCE}/${year}.json`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok && res.status !== 404) continue;
      const raw: unknown = res.ok ? await res.json() : null;
      setOfficialHolidayPatch(year, null);
      const patch = (raw ? buildOfficialPatch(year, raw) : null) ?? old?.patch ?? null;
      setOfficialHolidayPatch(year, patch);
      if (effective(patch) !== effective(old?.patch ?? null)) changed = true;
      cache[year] = { patch, at: now };
    } catch { /* 沒網路就沿用上次結果，下次再試 */ }
  }
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* 存不了就下次再抓 */ }
  return changed;
}
