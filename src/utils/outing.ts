import type { YMD } from '../types/models';
import { hourlyClock, isHourlyAway } from './hourlyAway';
import { formatShortIso } from './taipeiTime';

/**
 * 「不是休假」的離營：洽公（公假）與只出去幾小時。
 * 值星的放假名單不列這些人，另外列在洽公／外出名單。
 */
export interface OutingSlot {
  personId: string; personDisplayName: string; department: string; mode: string;
  leaveStartDate: YMD | null; leaveEndDate: YMD | null; startAt: string | null; endAt: string | null;
  /** 這筆裡屬於洽公的日期（來自公開名冊） */
  officialDates?: readonly YMD[];
  /** 整筆都是洽公 */
  officialOnly?: boolean;
  /** 洽公事由（只有幹部與值星讀得到） */
  officialReason?: string;
}

export const isOfficialOn = (s: OutingSlot, ymd: YMD): boolean => Boolean(s.officialOnly || s.officialDates?.includes(ymd));
export const isOutingSlot = (s: OutingSlot): boolean => s.mode === 'LEAVE' && (isHourlyAway(s) || Boolean(s.officialOnly));

/** 公開名冊標了洽公日期就掛到值星用的排休資料上 */
export const withOfficial = <T extends object>(slot: T, a: { officialDates: YMD[]; leaveDays: number } | undefined) =>
  (a?.officialDates.length ? { ...slot, officialDates: a.officialDates, officialOnly: a.leaveDays === 0 } : slot);

export interface OutingItem {
  personId: string; name: string; department: string; official: boolean; hourly: boolean;
  clock: string; returnsToday: boolean; returnClock: string; reason: string;
}

/** 某天洽公／外出的現員，一人一列（同天分兩段就合在一起） */
export function outingsOn(ymd: YMD, slots: readonly OutingSlot[], activeSet: ReadonlySet<string>): OutingItem[] {
  const out = new Map<string, OutingItem>();
  const hits = slots.filter((s) => {
    if (!isOutingSlot(s) || !activeSet.has(s.personId)) return false;
    const from = s.startAt?.slice(0, 10) ?? s.leaveStartDate ?? '';
    const to = s.endAt?.slice(0, 10) ?? s.leaveEndDate ?? from;
    return from <= ymd && ymd <= to;
  }).sort((a, b) => (a.startAt ?? '').localeCompare(b.startAt ?? ''));
  for (const s of hits) {
    const hourly = isHourlyAway(s);
    const clock = hourly ? hourlyClock(s)
      : s.startAt && s.endAt ? `${formatShortIso(s.startAt)}～${formatShortIso(s.endAt)}` : '整天';
    const returnsToday = s.endAt?.slice(0, 10) === ymd;
    const prev = out.get(s.personId);
    out.set(s.personId, {
      personId: s.personId, name: s.personDisplayName, department: s.department,
      official: Boolean(prev?.official) || Boolean(s.officialOnly || s.officialDates?.length),
      hourly: (prev?.hourly ?? true) && hourly,
      clock: prev ? `${prev.clock}、${clock}` : clock,
      returnsToday: Boolean(prev?.returnsToday) || returnsToday,
      returnClock: returnsToday ? s.endAt!.slice(11, 16) : prev?.returnClock ?? '',
      reason: [...new Set([prev?.reason, s.officialReason].filter(Boolean))].join('；'),
    });
  }
  return [...out.values()];
}
