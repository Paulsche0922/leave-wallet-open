import type { YMD } from '../types/models';
import type { DutyNightOutBan } from './nightOutEligibilityEngine';
import { addDaysYmd } from './taipeiTime';

/** 一次最多設定兩個月 */
export const MAX_RANGE_DAYS = 62;

export function dateList(from: YMD, to: YMD): YMD[] {
  const out: YMD[] = [];
  for (let d = from; d <= to && out.length < MAX_RANGE_DAYS; d = addDaysYmd(d, 1)) out.push(d);
  return out;
}

const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
export function rangeLabel(dates: readonly YMD[]): string {
  const s = [...dates].sort();
  return s.length <= 1 ? md(s[0] ?? '') : `${md(s[0])}～${md(s[s.length - 1])}（${s.length}天）`;
}

/** 從 from 起，同一個人、同一勤務連續禁止的日期 */
export function banRun(all: readonly DutyNightOutBan[], personId: string, from: YMD): YMD[] {
  const byDate = new Map(all.filter((b) => b.personId === personId && b.active).map((b) => [b.date, b.dutyReason]));
  const reason = byDate.get(from);
  const out: YMD[] = [];
  for (let d = from; reason !== undefined && byDate.get(d) === reason; d = addDaysYmd(d, 1)) out.push(d);
  return out;
}

export interface PendingGroup {
  key: string;
  action: 'BAN' | 'RELEASE';
  reason: string;
  dates: YMD[];
  names: string[];
  by: string;
  items: DutyNightOutBan[];
}

/** 待核定申請：同一種動作、勤務、日期的人併成一組，連長一次決定 */
export function groupPending(items: readonly DutyNightOutBan[]): PendingGroup[] {
  const perPerson = new Map<string, DutyNightOutBan[]>();
  for (const it of items) {
    if (!it.pendingAction) continue;
    const k = `${it.personId}|${it.pendingAction}|${it.pendingAction === 'BAN' ? it.pendingReason : it.dutyReason}`;
    perPerson.set(k, [...(perPerson.get(k) ?? []), it]);
  }
  const groups = new Map<string, PendingGroup>();
  for (const list of perPerson.values()) {
    const first = list[0];
    const action = first.pendingAction as 'BAN' | 'RELEASE';
    const reason = action === 'BAN' ? first.pendingReason ?? '' : first.dutyReason;
    const dates = list.map((x) => x.date).sort();
    const by = `${first.pendingByLabel} ${first.pendingByName}`;
    const key = `${action}|${reason}|${dates.join(',')}|${by}`;
    const g = groups.get(key) ?? { key, action, reason, dates, names: [], by, items: [] };
    g.names.push(first.personDisplayName);
    g.items.push(...list);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.dates[0].localeCompare(b.dates[0]));
}
