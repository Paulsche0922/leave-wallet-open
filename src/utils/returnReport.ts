import type { DutyReturnCheckoff, LeaveRecord, PublicCalendarEntry, PublicRosterEntry, YMD } from '../types/models';
import { byRank, DEFAULT_UNIT_NAME, tierCounts } from './dutySmsReport';
import { addDaysYmd } from './taipeiTime';

/**
 * 返營回報（收假、洽公外出、外散、外宿）。紀錄沿用值星清點 lw_duty_checkoffs：
 * 收假／外出＝{日期}_{人}；外散宿＝{應返日}_{人}_N（checked=false 代表出去了還沒回來）。
 */
export type ReturnKind = 'LEAVE' | 'OFFICIAL' | 'NIGHT_PASS' | 'NIGHT_STAY';
export const RETURN_KIND_LABEL: Record<ReturnKind, string> = { LEAVE: '休假', OFFICIAL: '洽公', NIGHT_PASS: '外散', NIGHT_STAY: '外宿' };
/** 統計與簡訊分三類 */
export const RETURN_GROUPS: readonly { key: string; title: string; kinds: readonly ReturnKind[] }[] = [
  { key: 'official', title: '💼 洽公返營', kinds: ['OFFICIAL'] },
  { key: 'leave', title: '🌴 休假返營', kinds: ['LEAVE'] },
  { key: 'night', title: '🌙 外散宿返營', kinds: ['NIGHT_PASS', 'NIGHT_STAY'] },
];
/** 應返營時間（外散 24:00 記為 23:59） */
export const NIGHT_DUE = { NIGHT_PASS: '23:59', NIGHT_STAY: '07:30' } as const;
/** 剩多久開始大字提醒 */
export const SOON_MS = 2 * 3_600_000;
const OPEN_MS = 24 * 3_600_000;
const KEEP_MS = 36 * 3_600_000;

export interface ReturnItem { id: string; personId: string; kind: ReturnKind; date: YMD; clock: string }
export type ReturnState = 'done' | 'late' | 'soon' | 'open' | 'later' | 'gone';

export const returnDocId = (date: YMD, personId: string, kind: ReturnKind) => `${date}_${personId}${kind.startsWith('NIGHT') ? '_N' : ''}`;
export const dueMs = (i: { date: YMD; clock: string }) => Date.parse(`${i.date}T${i.clock}:00+08:00`);

/** 由已公告的行事曆、核定的外散宿、本人按過「我要外出」的紀錄，整理出每個人要回營的時間 */
export function buildReturnItems(
  calendar: readonly PublicCalendarEntry[],
  nightRecords: readonly LeaveRecord[],
  checkoffs: ReadonlyMap<string, DutyReturnCheckoff>,
  away: readonly { id: string; officialDates: readonly YMD[] }[] = [],
): ReturnItem[] {
  // LR_假單＝行事曆代號；週排休＝WS_＋排表代號
  const officialBy = new Map(away.map((a) => [a.id, a.officialDates]));
  const out = new Map<string, ReturnItem>();
  const put = (personId: string, kind: ReturnKind, date: YMD, clock: string) => {
    const id = returnDocId(date, personId, kind);
    const prev = out.get(id);
    if (!prev || prev.clock < clock) out.set(id, { id, personId, kind, date, clock });
  };
  const leaves = calendar.filter((e) => e.state === 'PUBLISHED' && e.mode === 'LEAVE' && e.startAt && e.endAt);
  for (const e of leaves) {
    // 續假接著下一段：中間不用回營
    const end = Date.parse(e.endAt!);
    if (leaves.some((o) => o !== e && o.personId === e.personId && Date.parse(o.startAt!) <= end && end < Date.parse(o.endAt!))) continue;
    const date = e.endAt!.slice(0, 10);
    const official = (officialBy.get(e.entryId) ?? officialBy.get(`WS_${e.entryId}`))?.includes(date);
    put(e.personId, official ? 'OFFICIAL' : 'LEAVE', date, e.endAt!.slice(11, 16));
  }
  for (const r of nightRecords) {
    if (r.status !== 'APPROVED' || (r.leaveType !== 'NIGHT_PASS' && r.leaveType !== 'NIGHT_STAY')) continue;
    const start = r.startAt.slice(0, 10);
    put(r.personId, r.leaveType, r.leaveType === 'NIGHT_STAY' ? addDaysYmd(start, 1) : start, NIGHT_DUE[r.leaveType]);
  }
  for (const c of checkoffs.values()) {
    if (c.id.endsWith('_N')) put(c.personId, c.returnClock === NIGHT_DUE.NIGHT_PASS ? 'NIGHT_PASS' : 'NIGHT_STAY', c.date, c.returnClock);
  }
  return [...out.values()].sort((a, b) => dueMs(a) - dueMs(b));
}

export function returnState(item: ReturnItem, checked: boolean, nowMs: number): ReturnState {
  const left = dueMs(item) - nowMs;
  if (left < -KEEP_MS) return 'gone';
  if (checked) return 'done';
  if (left < 0) return 'late';
  if (left <= SOON_MS) return 'soon';
  return left <= OPEN_MS ? 'open' : 'later';
}

export interface ReturnRow extends ReturnItem {
  name: string; department: string; rankTier: PublicRosterEntry['rankTier'];
  checked: boolean; checkedAt: string | null; bySelf: boolean; state: ReturnState;
}

/** 幹部／值星統計：今天要回營的、逾時還沒回報的，以及今晚外宿（明早回） */
export function buildReturnRows(
  items: readonly ReturnItem[],
  roster: readonly PublicRosterEntry[],
  checkoffs: ReadonlyMap<string, DutyReturnCheckoff>,
  today: YMD,
  nowMs: number,
): ReturnRow[] {
  const people = new Map(roster.filter((r) => r.employmentStatus === 'ACTIVE').map((r) => [r.personId, r]));
  return items.flatMap((i) => {
    const p = people.get(i.personId);
    const c = checkoffs.get(i.id);
    const state = returnState(i, Boolean(c?.checked), nowMs);
    const tonight = i.kind.startsWith('NIGHT') && i.date === addDaysYmd(today, 1);
    if (!p || state === 'gone' || !(i.date === today || tonight || state === 'late')) return [];
    return [{
      ...i, name: p.personDisplayName, department: p.department, rankTier: p.rankTier,
      checked: Boolean(c?.checked), checkedAt: c?.checked ? c.checkedAt : null, bySelf: Boolean(c?.bySelf), state,
    }];
  });
}

export function formatReturnSms(unitName: string | undefined, capturedAtIso: string, rows: readonly ReturnRow[]): string {
  const [y, m, d] = capturedAtIso.slice(0, 10).split('-');
  const named = (list: readonly ReturnRow[]) => byRank(list.map((r) => ({ ...r, personDisplayName: r.name })));
  const when = (r: ReturnRow) => `${r.kind.startsWith('NIGHT') ? RETURN_KIND_LABEL[r.kind] : ''}${Number(r.date.slice(5, 7))}/${Number(r.date.slice(8, 10))} ${r.clock === '23:59' ? '24:00' : r.clock}`;
  const out = [
    `${unitName?.trim() || DEFAULT_UNIT_NAME}返營回報（${Number(y) - 1911}/${m}/${d} ${capturedAtIso.slice(11, 16)}）`,
    '',
    `應返營：${tierCounts(rows)}`,
    `已在營：${tierCounts(rows.filter((r) => r.checked))}`,
    `未回報：${tierCounts(rows.filter((r) => !r.checked))}`,
  ];
  for (const g of RETURN_GROUPS) {
    const list = rows.filter((r) => g.kinds.includes(r.kind));
    if (!list.length) continue;
    const missing = list.filter((r) => !r.checked);
    const done = list.filter((r) => r.checked);
    out.push('', `【${g.title.slice(3)}】${tierCounts(list)}`);
    if (missing.length) out.push('未回報：', ...named(missing).map((r) => `${r.name} ${when(r)}${r.state === 'late' ? '（已逾時）' : ''}`));
    if (done.length) out.push('已在營：', ...named(done).map((r) => `${r.name} ${r.checkedAt?.slice(11, 16) ?? ''}${r.bySelf ? '' : '（值星清點）'}`));
  }
  return out.join('\n');
}
