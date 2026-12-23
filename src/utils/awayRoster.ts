import { LEAVE_TYPES } from '../constants/leaveTypes';
import type { PublicRosterEntry } from '../types/comfortAndCalendarModels';
import type { HistoryEntry, LeaveType, WeeklyScheduleEntry, YMD } from '../types/models';
import type { LeaveRequest } from '../types/phase3Models';
import { allocateScheduleToDays, dayLeaveLabel } from './dailyLeaveAllocator';
import { compareDepartment } from './departmentOrder';
import { applyEarlyRelease } from './earlyReleaseEngine';
import { addDaysYmd, dowLabel, isValidYmd } from './taipeiTime';
import { expandDates } from './weeklyScheduleEngine';
import { splitPlace } from './officialPlace';

/** 公開名冊一筆（lw_public_away/{id}）：只分休假與洽公，不含假別、事由 */
export interface PublicAway {
  id: string;
  personId: string;
  leaveDates: YMD[];
  leaveDays: number;
  officialDates: YMD[];
  officialDays: number;
  /** 零碎幾小時（整日請假為 0） */
  hours: number;
  startAt: string | null;
  endAt: string | null;
  /** 來源單的版本；安全規則只收跟來源同版的，舊畫面不會蓋掉新資料 */
  revision: number;
}
/** 幹部看的多了假別天數與事由；這兩欄不寫進公開名冊 */
export interface AwayEntry extends PublicAway { leaveTypes: string; reason: string }

const half = (n: number) => Math.round(n * 2) / 2;
const NIGHT = new Set<LeaveType>(['NIGHT_PASS', 'NIGHT_STAY']);

/** 已核定的排休、假單、補登明細 → 名冊；外散宿與留守不算 */
export function buildAwayEntries(schedules: readonly WeeklyScheduleEntry[], requests: readonly LeaveRequest[], history: readonly HistoryEntry[]): AwayEntry[] {
  const out: AwayEntry[] = [];
  for (const s of schedules) {
    if (s.status !== 'APPROVED' || s.mode !== 'LEAVE') continue;
    const items = allocateScheduleToDays(s);
    const off = items.filter((i) => i.tag === 'OFFICIAL');
    const rest = items.filter((i) => i.tag !== 'OFFICIAL');
    // 前一天提早離營扣的 0.5 日算天數，但不算多休一個日期
    const datesOf = (list: typeof items) => [...new Set(list.map((i) => i.date))].filter((d) => d >= (s.leaveStartDate ?? d)).sort();
    const byType = new Map<string, number>();
    for (const i of rest) byType.set(dayLeaveLabel(i.tag), (byType.get(dayLeaveLabel(i.tag)) ?? 0) + i.days);
    const sum = (list: typeof items) => half(list.reduce((n, i) => n + i.days, 0));
    out.push({
      id: `WS_${s.id}`, personId: s.personId, leaveDates: datesOf(rest), leaveDays: sum(rest), officialDates: datesOf(off), officialDays: sum(off), hours: 0,
      startAt: s.startAt, endAt: s.endAt, revision: s.revision,
      leaveTypes: [...byType].map(([t, n]) => `${t} ${n} 天`).join('、'),
      reason: [...new Set(s.allocations.filter((a) => a.leaveType === 'OFFICIAL').map((a) => a.reason.trim()).filter(Boolean))].join('；'),
    });
  }
  const single = (id: string, personId: string, type: LeaveType, dates: YMD[], days: number, hours: number, startAt: string | null, endAt: string | null, revision: number, label: string, reason: string) => {
    const off = type === 'OFFICIAL';
    out.push({
      id, personId, leaveDates: off ? [] : dates, leaveDays: off ? 0 : half(days), officialDates: off ? dates : [], officialDays: off ? half(days) : 0,
      hours: days > 0 ? 0 : hours, startAt, endAt, revision, leaveTypes: off ? '' : label, reason: off ? reason.trim() : '',
    });
  };
  for (const r of requests) {
    if (r.status !== 'APPROVED' || NIGHT.has(r.leaveType)) continue;
    single(`LR_${r.id}`, r.personId, r.leaveType, expandDates(r.startDate, r.endDate), r.days, r.fractionalHours, r.startAt, r.endAt, r.revision,
      LEAVE_TYPES[r.overrideToAdvance ? 'ADVANCE' : r.leaveType].label, r.reason ?? '');
  }
  for (const h of history) {
    if (h.kind !== 'DETAIL' || !h.startDate || NIGHT.has(h.leaveType)) continue;
    single(`LH_${h.id}`, h.personId, h.leaveType, expandDates(h.startDate, h.endDate ?? h.startDate), h.days, 0, null, null, 0, LEAVE_TYPES[h.leaveType]?.label ?? h.leaveType, h.note ?? '');
  }
  return out;
}

/** 去掉假別與事由，剩公開名冊要寫的欄位 */
export function toPublicAway(e: PublicAway): Omit<PublicAway, 'id'> {
  const { personId, leaveDates, leaveDays, officialDates, officialDays, hours, startAt, endAt, revision } = e;
  return { personId, leaveDates, leaveDays, officialDates, officialDays, hours, startAt, endAt, revision };
}

export function diffPublicAway(want: readonly PublicAway[], have: readonly PublicAway[]): { upsert: PublicAway[]; remove: string[] } {
  const now = new Map(have.map((h) => [h.id, JSON.stringify(toPublicAway(h))]));
  const ids = new Set(want.map((w) => w.id));
  return { upsert: want.filter((w) => now.get(w.id) !== JSON.stringify(toPublicAway(w))), remove: have.filter((h) => !ids.has(h.id)).map((h) => h.id) };
}

export type AwayKind = 'LEAVE' | 'OFFICIAL';
export const AWAY_LABEL: Record<AwayKind, string> = { LEAVE: '休假', OFFICIAL: '洽公' };
export interface AwayLine {
  id: string;
  /** 連續日期合成一段 */
  dates: string;
  /** 離營、收假時間；整段都是同一種才寫 */
  clock: string;
  days: number;
  hours: number;
  leaveTypes: string;
  reason: string;
}
export interface AwayRow { personId: string; name: string; rank: string; department: string; lines: AwayLine[]; days: number; hours: number }

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const full = (d: YMD) => `${md(d)}（${dowLabel(d)}）`;
function spans(dates: readonly YMD[]): [YMD, YMD][] {
  const out: [YMD, YMD][] = [];
  for (const d of dates) {
    const last = out[out.length - 1];
    if (last && addDaysYmd(last[1], 1) === d) last[1] = d; else out.push([d, d]);
  }
  return out;
}
const sortKey = (e: PublicAway) => `${[...e.leaveDates, ...e.officialDates].sort()[0] ?? ''}${e.startAt ?? ''}`;

/** 區間內有休假（或洽公）的人；跨出區間的整筆列出，天數是整筆的天數 */
export function buildAwayRoster(entries: readonly (PublicAway | AwayEntry)[], roster: readonly PublicRosterEntry[], kind: AwayKind, from: YMD, to: YMD): AwayRow[] {
  const people = new Map(roster.filter((r) => r.employmentStatus === 'ACTIVE').map((r) => [r.personId, r]));
  const rows = new Map<string, AwayRow>();
  for (const e of [...entries].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))) {
    const p = people.get(e.personId);
    const dates = kind === 'LEAVE' ? e.leaveDates : e.officialDates;
    if (!p || !dates.some((d) => d >= from && d <= to)) continue;
    const seg = spans(dates);
    const whole = seg.length === 1 && (e.leaveDates.length === 0 || e.officialDates.length === 0);
    const startAt = whole ? applyEarlyRelease(e.startAt) ?? null : null;
    const clock = startAt && e.endAt
      ? (startAt.slice(0, 10) === e.endAt.slice(0, 10) ? `${startAt.slice(11, 16)}～${e.endAt.slice(11, 16)}` : `${md(startAt)} ${startAt.slice(11, 16)}～${md(e.endAt)} ${e.endAt.slice(11, 16)}`)
      : '';
    const line: AwayLine = {
      id: e.id, dates: seg.map(([a, b]) => (a === b ? full(a) : `${full(a)}～${full(b)}`)).join('、'), clock,
      days: kind === 'LEAVE' ? e.leaveDays : e.officialDays, hours: e.hours,
      leaveTypes: kind === 'LEAVE' && 'leaveTypes' in e ? e.leaveTypes : '', reason: kind === 'OFFICIAL' && 'reason' in e ? e.reason : '',
    };
    const [rank, ...rest] = p.personDisplayName.split(' ');
    const row = rows.get(e.personId) ?? { personId: e.personId, name: rest.join(' ') || rank, rank: rest.length ? rank : '', department: p.department || '未分組', lines: [], days: 0, hours: 0 };
    row.lines.push(line);
    row.days = half(row.days + line.days);
    row.hours = half(row.hours + line.hours);
    rows.set(e.personId, row);
  }
  return [...rows.values()].sort((a, b) => compareDepartment(a.department, b.department) || a.name.localeCompare(b.name, 'zh-Hant'));
}

export const amountText = (x: { days: number; hours: number }) => [x.days > 0 ? `${x.days} 天` : '', x.hours > 0 ? `${x.hours} 小時` : ''].filter(Boolean).join(' ') || '0 天';
export const rangeText = (from: YMD, to: YMD) => (from === to ? full(from) : `${full(from)}～${full(to)}`);
export const isRange = (from: string, to: string) => isValidYmd(from) && isValidYmd(to) && from <= to;

/** 「【地點】事由」拆成「地點：…」「事由：…」兩段 */
export function placeAndReason(reason: string): string[] {
  const { place, text } = splitPlace(reason);
  return [place && `地點：${place}`, text && `事由：${text}`].filter(Boolean) as string[];
}

/** 簡訊：姓名、日期、天數；洽公另寫事由（畫面看得到事由的人才帶得出來）。休假不寫假別與事由 */
export function formatAwaySms(rows: readonly AwayRow[], kind: AwayKind, from: YMD, to: YMD): string {
  const out = [`${AWAY_LABEL[kind]}名冊 ${rangeText(from, to)}`, `共 ${rows.length} 人`];
  const when = (l: AwayLine) => `${l.dates}${kind === 'OFFICIAL' && l.clock ? ` ${l.clock}` : ''}，${amountText(l)}${placeAndReason(l.reason).map((x) => `，${x}`).join('')}`;
  let dept = '';
  rows.forEach((r, i) => {
    if (r.department !== dept) { dept = r.department; out.push('', `【${dept}】`); }
    const who = `${i + 1}. ${[r.rank, r.name].filter(Boolean).join(' ')}：`;
    if (r.lines.length === 1) out.push(who + when(r.lines[0]));
    else out.push(`${who}共 ${amountText(r)}`, ...r.lines.map((l) => `　${when(l)}`));
  });
  if (rows.length === 0) out.push(`這段期間沒有人${AWAY_LABEL[kind]}`);
  return out.join('\n');
}
