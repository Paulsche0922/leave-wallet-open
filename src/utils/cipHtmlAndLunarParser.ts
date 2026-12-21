import { normalizeTribeName, UNREGISTERED_TRIBE } from '../constants/indigenousTribes';
import type {
  DiscoveredRitualBulletin, LunarRangeSpec, RitualCeremonySpec, YMD,
} from '../types/models';
import { addDaysYmd, isValidYear, isValidYmd } from './taipeiTime';

/**
 * 原民會歲時祭儀專區 HTML／表格／農曆解析輔助（獨立模組，完全不寫死年份，不把舊日期順延）。
 */

const chineseLunarFmt = new Intl.DateTimeFormat('en-US-u-ca-chinese', {
  timeZone: 'Asia/Taipei',
  month: 'numeric',
  day: 'numeric',
});

function lunarMonthDayOf(ymd: YMD): { month: number; day: number; isLeap: boolean } | null {
  if (!isValidYmd(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  const parts = chineseLunarFmt.formatToParts(new Date(Date.UTC(y, m - 1, d, 4)));
  const mRaw = parts.find((p) => p.type === 'month')?.value ?? '';
  const dRaw = parts.find((p) => p.type === 'day')?.value ?? '';
  const isLeap = /bis|leap/i.test(mRaw);
  const month = Number(mRaw.replace(/\D/g, ''));
  const day = Number(dRaw.replace(/\D/g, ''));
  return month && day ? { month, day, isLeap } : null;
}

/** 將公告明定之農曆月日區間轉換為該「已公告年度」之國曆起訖日（支援農曆小月 29 日對齊月尾） */
export function resolveLunarRangeToSolar(year: number, spec: LunarRangeSpec): { startDate: YMD; endDate: YMD } | null {
  let startDate: YMD | null = null;
  let endDate: YMD | null = null;
  let lastDayOfEndMonth: YMD | null = null;
  let cursor = `${year}-01-01`;
  const limit = `${year + 1}-02-20`;
  while (cursor <= limit) {
    const l = lunarMonthDayOf(cursor);
    if (l && !l.isLeap) {
      if (!startDate && l.month === spec.startMonth && l.day === spec.startDay) startDate = cursor;
      if (startDate) {
        if (l.month === spec.endMonth) {
          lastDayOfEndMonth = cursor;
          if (l.day === spec.endDay) { endDate = cursor; break; }
        } else if (lastDayOfEndMonth) {
          endDate = lastDayOfEndMonth;
          break;
        }
      }
    }
    cursor = addDaysYmd(cursor, 1);
  }
  if (!endDate && lastDayOfEndMonth) endDate = lastDayOfEndMonth;
  return startDate && endDate ? { startDate, endDate } : null;
}

const CN_DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

export function parseChineseNumerals(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  let total = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch in CN_DIGIT) cur = CN_DIGIT[ch];
    else if (ch === '百') { total += (cur || 1) * 100; cur = 0; }
    else if (ch === '十') { total += (cur || 1) * 10; cur = 0; }
    else return null;
  }
  total += cur;
  return total > 0 ? total : null;
}

/** 由公告分類、標題或內文動態解析適用西元年度（不寫死年份；查無明確年度時回傳 null） */
export function extractApplicableYear(text: string): number | null {
  const clean = text.replace(/\s+/g, '');
  const rocNum = clean.match(/(?:民國)?(\d{3})年(?:度)?(?:原住民族|各族)?(?:下半年)?[^。；<>]{0,16}歲時祭儀|公告日期\/(\d{3})年度|(\d{3})年度原住民族歲時祭儀/);
  const rocHit = rocNum?.[1] ?? rocNum?.[2] ?? rocNum?.[3];
  if (rocHit && isValidYear(Number(rocHit) + 1911)) return Number(rocHit) + 1911;
  const rocCn = clean.match(/([零〇一二三四五六七八九十百]{2,7})年(?:度)?(?:原住民族|各族)?[^。；<>]{0,12}歲時祭儀/);
  if (rocCn?.[1]) {
    const n = parseChineseNumerals(rocCn[1]);
    if (n && isValidYear(n + 1911)) return n + 1911;
  }
  const greg = clean.match(/(20\d{2})年(?:度)?(?:原住民族|各族)?[^。；<>]{0,16}歲時祭儀|公告日期\/(20\d{2})年/);
  const gregHit = greg?.[1] ?? greg?.[2];
  if (gregHit && isValidYear(Number(gregHit))) return Number(gregHit);
  const docMatch = clean.match(/原民[^\s，。；<>]{1,6}字第(\d{3})\d{5,9}號/);
  if (docMatch?.[1] && isValidYear(Number(docMatch[1]) + 1911)) return Number(docMatch[1]) + 1911;
  return null;
}

export const isAmendmentText = (text: string): boolean => /(修正|重行公告|更正|調整|增訂|勘誤|補充公告)/.test(text);

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSlashDate(raw: string): YMD | null {
  const m = raw.trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (!m) return null;
  const ymd = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isValidYmd(ymd) ? ymd : null;
}

function inferOfficialNoticeYear(opts: {
  explicitYear: number | null;
  title: string;
  categoryText: string;
  publishedDate: YMD;
}): number | null {
  if (opts.explicitYear !== null) return opts.explicitYear;
  const isOfficialHolidayNotice =
    (/歲時祭儀.*放假日期/.test(opts.title) || (/公告日期/.test(opts.categoryText) && /歲時祭儀/.test(opts.title)))
    && !/年曆表|常見問答|問題集|FAQ/i.test(opts.title);
  if (isOfficialHolidayNotice && opts.publishedDate !== '1970-01-01') {
    const pubYear = Number(opts.publishedDate.slice(0, 4));
    if (isValidYear(pubYear)) return pubYear;
  }
  return null;
}

export function parseCipPortalHtml(
  html: string,
  portalBase = 'https://www.cip.gov.tw/zh-tw/news/data-list/0991B05985DBFF77/',
): DiscoveredRitualBulletin[] {
  const out: DiscoveredRitualBulletin[] = [];
  const blockRe = /<div class="l_items4">([\s\S]*?)<\/a>\s*<\/div>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(html)) !== null) {
    const block = m[1];
    const hrefMatch = block.match(/<a[^>]+href="([^"]+)"/i);
    if (!hrefMatch) continue;
    const rawHref = hrefMatch[1].replace(/&amp;/g, '&').trim();
    const detailUrl = rawHref.startsWith('http') ? rawHref : new URL(rawHref, portalBase).toString();
    const idMatch = detailUrl.match(/([A-F0-9]{16,40})-info\.html/i);
    const bulletinId = idMatch ? idMatch[1].toUpperCase() : detailUrl;
    const categoryText = stripTags(block.match(/<div class="cate">([\s\S]*?)<\/div>/i)?.[1] ?? '');
    const timeStr = stripTags(block.match(/<time[^>]*>([\s\S]*?)<\/time>/i)?.[1] ?? '');
    const publishedDate = normalizeSlashDate(timeStr) ?? '1970-01-01';
    const titleRaw = (block.match(/<div class="h3title">([\s\S]*?)<\/div>/i)?.[1] ?? '').replace(/<time[\s\S]*?<\/time>/gi, '');
    const title = stripTags(titleRaw);
    if (!/歲時祭儀/.test(title) && !/公告日期/.test(categoryText)) continue;
    const summary = stripTags(block.match(/<p>([\s\S]*?)<\/p>/i)?.[1] ?? '');
    const explicitYear = extractApplicableYear(`${categoryText} ${title} ${summary}`);
    const applicableYear = inferOfficialNoticeYear({ explicitYear, title, categoryText, publishedDate });
    out.push({
      bulletinId, applicableYear, title, categoryText, publishedDate,
      updatedAtText: `${publishedDate}T00:00:00+08:00`, detailUrl,
      isAmendment: isAmendmentText(`${title} ${summary}`), summary, attachmentUrls: [],
    });
  }
  return out;
}

export function enrichBulletinFromDetailHtml(
  bulletin: DiscoveredRitualBulletin,
  detailHtml: string,
  origin = 'https://www.cip.gov.tw',
): DiscoveredRitualBulletin {
  const insideIdx = detailHtml.indexOf('<section class="inside_bg"');
  const footerIdx = detailHtml.indexOf('<footer');
  const mainHtml = insideIdx >= 0
    ? detailHtml.slice(insideIdx, footerIdx > insideIdx ? footerIdx : undefined)
    : detailHtml;
  const titleAttrs = [...mainHtml.matchAll(/\btitle="([^"]+)"/gi)].map((x) => x[1]).join(' ');
  const text = `${stripTags(mainHtml)} ${titleAttrs}`.trim();
  const upd = text.match(/更新時間\s*[:：]\s*(\d{4})[/-](\d{2})[/-](\d{2})\s+(\d{2}:\d{2}:\d{2})/);
  const updatedAtText = upd ? `${upd[1]}-${upd[2]}-${upd[3]}T${upd[4]}+08:00` : bulletin.updatedAtText;
  const attachments: string[] = [];
  const linkRe = /href="([^"]+\.(?:pdf|ods|xlsx|csv|json)(?:\?[^"]*)?)"/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(mainHtml)) !== null) {
    const raw = lm[1].replace(/&amp;/g, '&');
    attachments.push(raw.startsWith('http') ? raw : new URL(raw, origin).toString());
  }
  const portalExplicitYear = extractApplicableYear(`${bulletin.categoryText} ${bulletin.title} ${bulletin.summary}`);
  const detailExplicitYear = extractApplicableYear(text);
  const applicableYear = inferOfficialNoticeYear({
    explicitYear: portalExplicitYear ?? detailExplicitYear,
    title: bulletin.title,
    categoryText: bulletin.categoryText,
    publishedDate: bulletin.publishedDate,
  }) ?? bulletin.applicableYear;
  return {
    ...bulletin,
    applicableYear,
    updatedAtText,
    isAmendment: bulletin.isAmendment || isAmendmentText(text.slice(0, 600)),
    attachmentUrls: [...new Set(attachments)],
  };
}

function splitCombinedDateRange(rawStart: string, rawEnd?: string): [string, string] {
  if (rawEnd !== undefined && rawEnd.trim() !== '') return [rawStart.trim(), rawEnd.trim()];
  const s = rawStart.trim();
  const m = s.match(/^(.+?)\s*(?:至|~|～|－|—)\s*(.+)$/);
  if (!m) return [s, s];
  const left = m[1].trim();
  let right = m[2].trim();
  if (/^農曆/.test(left) && !/^農曆/.test(right)) right = `農曆${right}`;
  return [left, right];
}

export function parseCeremonyTableRows(text: string, applicableYear: number): {
  ceremonies: RitualCeremonySpec[];
  errors: string[];
} {
  const ceremonies: RitualCeremonySpec[] = [];
  const errors: string[] = [];
  if (!isValidYear(applicableYear)) return { ceremonies: [], errors: ['適用公告年度不合法'] };

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  lines.forEach((line, idx) => {
    const cols = line.split(/[,\t]/).map((c) => c.trim());
    if (idx === 0 && (cols[0] === '族別' || cols[0].toLowerCase() === 'tribe')) return;
    if (cols.length < 3) { errors.push(`第 ${idx + 1} 行欄位不足（需：族別,祭儀名稱,起日,迄日 或 族別,祭儀名稱,起日至迄日）`); return; }
    const [rawTribe, name, col3, col4] = cols;
    const [rawStart, rawEnd] = splitCombinedDateRange(col3, col4);
    const tribe = normalizeTribeName(rawTribe, false);
    if (!tribe || tribe === UNREGISTERED_TRIBE) { errors.push(`第 ${idx + 1} 行無法辨識法定 17 原住民族別：「${rawTribe}」`); return; }
    if (!name) { errors.push(`第 ${idx + 1} 行缺少祭儀名稱`); return; }

    const lm1 = rawStart.match(/^農曆\s*(\d{1,2})[月/-](\d{1,2})日?$/);
    const lm2 = rawEnd.match(/^(?:農曆\s*)?(\d{1,2})[月/-](\d{1,2})日?$/);
    if (lm1 && lm2) {
      const lunarSpec = { startMonth: Number(lm1[1]), startDay: Number(lm1[2]), endMonth: Number(lm2[1]), endDay: Number(lm2[2]) };
      const solar = resolveLunarRangeToSolar(applicableYear, lunarSpec);
      if (!solar) { errors.push(`第 ${idx + 1} 行無法換算 ${applicableYear} 年度農曆區間`); return; }
      ceremonies.push({ id: `${applicableYear}-${tribe}-${ceremonies.length + 1}`, tribe, name, startDate: solar.startDate, endDate: solar.endDate, isCrossYear: solar.startDate.slice(0, 4) !== solar.endDate.slice(0, 4), lunarSpec });
      return;
    }

    const parseDate = (s: string, allowNext: boolean): YMD | null => {
      const full = normalizeSlashDate(s);
      if (full) return full;
      const nextYr = allowNext && /^次年/.test(s);
      const md = s.replace(/^次年/, '').match(/^(\d{1,2})[月/-](\d{1,2})日?$/);
      if (!md) return null;
      const ymd = `${nextYr ? applicableYear + 1 : applicableYear}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
      return isValidYmd(ymd) ? ymd : null;
    };
    const startDate = parseDate(rawStart, false);
    let endDate = parseDate(rawEnd, true);
    if (startDate && endDate && endDate < startDate && !/^\d{4}/.test(rawEnd)) {
      const shifted = `${applicableYear + 1}${endDate.slice(4)}`;
      if (isValidYmd(shifted)) endDate = shifted;
    }
    if (!startDate || !endDate || endDate < startDate) { errors.push(`第 ${idx + 1} 行日期區間不合法：「${rawStart} ～ ${rawEnd}」`); return; }
    if (Number(startDate.slice(0, 4)) !== applicableYear) { errors.push(`第 ${idx + 1} 行起日年份（${startDate}）須等於公告適用年度（${applicableYear}）`); return; }
    ceremonies.push({ id: `${applicableYear}-${tribe}-${ceremonies.length + 1}`, tribe, name, startDate, endDate, isCrossYear: startDate.slice(0, 4) !== endDate.slice(0, 4) });
  });
  return { ceremonies, errors };
}
