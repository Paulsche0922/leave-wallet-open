import { BUILTIN_CONFIRMED_2026_NOTICE } from '../constants/indigenousTribes';
import type { RitualCeremonySpec, RitualYearNotice, YMD } from '../types/models';
import { parseCipPortalHtml, resolveLunarRangeToSolar } from './cipHtmlAndLunarParser';

/** 現行公告（115/7/9 原民綜字第1150028707號）在官網的公告代碼；官網最新一則還是它，就代表沒有新公告 */
export const STANDING_BULLETIN_ID = 'C782A9E0C4FE437EDAFFA5ED88C834AE';

/**
 * 現行公告只寫月日、沒有寫年度：把它換算成某一年的日期（農曆祭儀逐年換算），給假參核對後按確認才生效。
 * 只產生草稿，不會自行開放請假。
 */
export function standingCeremoniesForYear(year: number): RitualCeremonySpec[] {
  const shift = (d: YMD) => `${Number(d.slice(0, 4)) + year - 2026}${d.slice(4)}`;
  return BUILTIN_CONFIRMED_2026_NOTICE.ceremonies.map((c) => {
    const lunar = c.lunarSpec ? resolveLunarRangeToSolar(year, c.lunarSpec) : null;
    if (c.lunarSpec && !lunar) throw new Error(`${c.tribe}「${c.name}」的農曆日期換算失敗，請改用人工登錄`);
    return { ...c, id: c.id.replace(/^2026-/, `${year}-`), startDate: lunar?.startDate ?? shift(c.startDate), endDate: lunar?.endDate ?? shift(c.endDate) };
  });
}

/** 還沒確認的年度：今年；11 月起連明年一起提醒 */
export function ritualYearsToConfirm(today: YMD, stored: readonly Pick<RitualYearNotice, 'applicableYear' | 'status'>[]): number[] {
  const y = Number(today.slice(0, 4));
  return [y, ...(today.slice(5, 7) >= '11' ? [y + 1] : [])]
    .filter((n) => n > 2026 && !stored.some((s) => s.applicableYear === n && s.status === 'CONFIRMED'));
}

export type CipCheck = { state: 'SAME' } | { state: 'NEW'; title: string; url: string; date: YMD } | { state: 'UNKNOWN' };

/** 看原民會專區最新一則「放假日期」公告是不是現行這一份（年曆圖卡、常見問題不算） */
export function checkStandingBulletin(portalHtml: string): CipCheck {
  const list = parseCipPortalHtml(portalHtml)
    .filter((b) => /放假日期/.test(b.title) && !/年曆/.test(b.title))
    .sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
  if (!list.some((b) => b.bulletinId === STANDING_BULLETIN_ID)) return { state: 'UNKNOWN' };
  const top = list[0];
  return top.bulletinId === STANDING_BULLETIN_ID ? { state: 'SAME' } : { state: 'NEW', title: top.title, url: top.detailUrl, date: top.publishedDate };
}
