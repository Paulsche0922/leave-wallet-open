import type { YMD } from '../types/models';
import { DEFAULT_UNIT_NAME } from './dutySmsReport';
import { DISCHARGE_NOTICE_DAYS } from './separationAndDischargeEngine';
import { daysBetween, isValidYmd } from './taipeiTime';

export interface DischargePerson { personId: string; personDisplayName: string; department: string; dischargeDate: string | null | undefined }
export interface DischargeRow { personId: string; personDisplayName: string; department: string; dischargeDate: YMD; days: number }
export interface DischargeYearGroup { year: number; count: number; months: { month: number; rows: DischargeRow[] }[] }
export type DischargeScope = 'THIS_YEAR' | 'NEXT_YEAR' | 'ALL';

/** 依退伍日先後排好；沒填或日期不對的另外列出 */
export function buildDischargeRows(people: readonly DischargePerson[], today: YMD) {
  const rows: DischargeRow[] = []; const missing: string[] = [];
  for (const p of people) {
    if (!p.dischargeDate || !isValidYmd(p.dischargeDate)) { missing.push(p.personDisplayName); continue; }
    rows.push({ ...p, dischargeDate: p.dischargeDate, days: daysBetween(today, p.dischargeDate) });
  }
  rows.sort((a, b) => a.dischargeDate.localeCompare(b.dischargeDate) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant'));
  return { upcoming: rows.filter((r) => r.days >= 0), overdue: rows.filter((r) => r.days < 0), missing };
}

export function scopeRows(rows: readonly DischargeRow[], scope: DischargeScope, today: YMD): DischargeRow[] {
  if (scope === 'ALL') return [...rows];
  const max = Number(today.slice(0, 4)) + (scope === 'NEXT_YEAR' ? 1 : 0);
  return rows.filter((r) => Number(r.dischargeDate.slice(0, 4)) <= max);
}

export function groupByYearMonth(rows: readonly DischargeRow[]): DischargeYearGroup[] {
  const out: DischargeYearGroup[] = [];
  for (const r of rows) {
    const year = Number(r.dischargeDate.slice(0, 4)); const month = Number(r.dischargeDate.slice(5, 7));
    let y = out.find((g) => g.year === year);
    if (!y) { y = { year, count: 0, months: [] }; out.push(y); }
    let m = y.months.find((g) => g.month === month);
    if (!m) { m = { month, rows: [] }; y.months.push(m); }
    m.rows.push(r); y.count += 1;
  }
  return out;
}

const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const roc = (d: YMD) => `${Number(d.slice(0, 4)) - 1911}/${d.slice(5, 7)}/${d.slice(8, 10)}`;
/** 1 → 1️⃣、12 → 1️⃣2️⃣（連上簡訊固定格式） */
const numIcon = (n: number) => [...String(n)].map((c) => `${c}\uFE0F\u20E3`).join('');
export const daysLeftText = (n: number) => (n === 0 ? '今天退伍' : `剩 ${n} 天`);

/** 退伍名單簡訊：依年、月排列，從今天起算剩幾天；不含電話、假數與欠假 */
export function formatDischargeReport(o: { unitName?: string; today: YMD; upcoming: readonly DischargeRow[]; overdue: readonly DischargeRow[]; scope: DischargeScope }): string {
  const list = scopeRows(o.upcoming, o.scope, o.today);
  const thisYear = o.upcoming.filter((r) => r.dischargeDate.slice(0, 4) === o.today.slice(0, 4)).length;
  const lines = [
    `【${o.unitName?.trim() || DEFAULT_UNIT_NAME} 退伍名單】`,
    `統計日：${roc(o.today)}`,
    `今年退伍 ${thisYear} 員、${DISCHARGE_NOTICE_DAYS} 日內退伍 ${o.upcoming.filter((r) => r.days <= DISCHARGE_NOTICE_DAYS).length} 員`,
  ];
  for (const y of groupByYearMonth(list)) {
    lines.push('', `▍${y.year - 1911} 年（${y.year}）${y.count} 員`);
    for (const m of y.months) {
      lines.push(`〈${m.month} 月〉${m.rows.length} 員`);
      m.rows.forEach((r, i) => lines.push(`${numIcon(i + 1)}${r.personDisplayName}　${md(r.dischargeDate)}（${daysLeftText(r.days)}）`));
    }
  }
  if (!list.length) lines.push('', '這段期間沒有人退伍');
  if (o.overdue.length) {
    lines.push('', `▍退伍日已過、請本人更新 ${o.overdue.length} 員`);
    o.overdue.forEach((r, i) => lines.push(`${numIcon(i + 1)}${r.personDisplayName}　${roc(r.dischargeDate)}`));
  }
  return lines.join('\n');
}
