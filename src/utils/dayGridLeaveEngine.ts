import type { LeaveType, YMD } from '../types/models';
import { isRegularHolidayYmd } from './nationalHolidays';
import type { LeaveSegmentDraft } from './segmentedLeaveEngine';
import { isValidYmd } from './taipeiTime';
import { expandDates } from './weeklyScheduleEngine';

/** 請假日期格子：每一天一格；週末與國定假日為例假格（不扣額度、不可改假別），平日可整日一種假或上午／下午分開；null＝使用者還沒選（空白格） */
export interface DayCell {
  date: YMD;
  regular: boolean;
  am: LeaveType | null;
  pm: LeaveType | null;
}

/** 收假那天多請半天（0.5）、照常（0）；-0.5 只用在「續假只續到中午」（單日續假扣 0.5 日） */
export type HalfDayAdjust = -0.5 | 0 | 0.5;

interface Unit { date: YMD; half: 'FULL' | 'AM' | 'PM'; reg: boolean; type: LeaveType | null }

const RITUAL_KEYS = ['ritualRelation', 'ritualTribe', 'ritualCeremonyId'] as const;

/** 由目前的分段還原成逐日格子，並推回「收假那天多請半天」與「放假那天多請半天（head）」 */
export function segmentsToCells(
  rangeStart: YMD, rangeEnd: YMD, segments: readonly LeaveSegmentDraft[], fallback: LeaveType | null,
): { cells: DayCell[]; adjust: HalfDayAdjust; head: boolean } {
  if (!isValidYmd(rangeStart) || !isValidYmd(rangeEnd) || rangeEnd < rangeStart) return { cells: [], adjust: 0, head: false };
  const map = new Map<YMD, DayCell>();
  for (const d of expandDates(rangeStart, rangeEnd)) {
    map.set(d, { date: d, regular: isRegularHolidayYmd(d), am: fallback, pm: fallback });
  }
  segments.forEach((seg, i) => {
    if (!isValidYmd(seg.startDate) || !isValidYmd(seg.endDate) || seg.endDate < seg.startDate) return;
    const startsOnPrevEnd = i > 0 && segments[i - 1].endDate === seg.startDate;
    const endsOnNextStart = i < segments.length - 1 && segments[i + 1].startDate === seg.endDate;
    for (const d of expandDates(seg.startDate, seg.endDate)) {
      const c = map.get(d);
      if (!c) continue;
      const pmOnly = d === seg.startDate && startsOnPrevEnd;
      const amOnly = d === seg.endDate && endsOnNextStart;
      const t = seg.unset ? null : seg.leaveType;
      if (!pmOnly) c.am = t;
      if (!amOnly) c.pm = t;
    }
  });
  const cells = [...map.values()];
  const rebuilt = cellsToSegments(cells, 0, segments);
  const last = segments[segments.length - 1];
  const lastRebuilt = rebuilt[rebuilt.length - 1];
  const head = Boolean(segments[0]?.headHalf);
  const headInLast = head && segments.length === 1 ? 0.5 : 0;
  const diff = last && lastRebuilt ? Math.round((last.days - lastRebuilt.days - headInLast) * 2) / 2 : 0;
  const adjust: HalfDayAdjust = diff >= 0.5 ? 0.5 : diff <= -0.5 ? -0.5 : 0;
  return { cells, adjust, head };
}

/** 由逐日格子組回送審用分段：相鄰同假別合併，例假格併入前一段（開頭的例假併入第一段），最後一段套用半日微調；還沒選的格子組成 unset 段（送出前必須選完） */
export function cellsToSegments(
  cells: readonly DayCell[], adjust: HalfDayAdjust, previous: readonly LeaveSegmentDraft[] = [], fallback: LeaveType = 'COMFORT', head = false,
): LeaveSegmentDraft[] {
  const units: Unit[] = [];
  for (const c of cells) {
    if (c.regular) units.push({ date: c.date, half: 'FULL', reg: true, type: null });
    else if (c.am === c.pm) units.push({ date: c.date, half: 'FULL', reg: false, type: c.am });
    else units.push({ date: c.date, half: 'AM', reg: false, type: c.am }, { date: c.date, half: 'PM', reg: false, type: c.pm });
  }
  const firstWork = units.find((u) => !u.reg);
  let carry: LeaveType | null = firstWork ? firstWork.type : fallback;
  for (const u of units) {
    if (u.reg) u.type = carry;
    else carry = u.type;
  }

  const ritual = previous.find((s) => s.leaveType === 'INDIGENOUS');
  const segs: LeaveSegmentDraft[] = [];
  for (const u of units) {
    const add = u.half === 'FULL' ? 1 : 0.5;
    const cur = segs[segs.length - 1];
    const unset = u.type === null;
    if (cur && Boolean(cur.unset) === unset && (unset || cur.leaveType === u.type)) {
      cur.endDate = u.date;
      cur.days = Math.round((cur.days + add) * 2) / 2;
    } else {
      segs.push({ id: `seg-${segs.length + 1}`, startDate: u.date, endDate: u.date, days: add, leaveType: u.type ?? fallback, ...(unset ? { unset: true } : {}) });
    }
  }
  if (segs.length > 0 && adjust !== 0 && segs[segs.length - 1].days + adjust >= 0.5) segs[segs.length - 1].days = Math.round((segs[segs.length - 1].days + adjust) * 2) / 2;
  if (segs.length > 0 && head) { segs[0].days = Math.round((segs[0].days + 0.5) * 2) / 2; segs[0].headHalf = true; }
  // 婚喪產假的事件日期／親屬關係：同假別沿用先前填的
  for (const s of segs) {
    const prev = previous.find((p) => p.leaveType === s.leaveType && (p.eventDate || p.eventRelation));
    if (prev) { if (prev.eventDate) s.eventDate = prev.eventDate; if (prev.eventRelation) s.eventRelation = prev.eventRelation; }
  }
  if (ritual) {
    for (const s of segs) {
      if (s.leaveType !== 'INDIGENOUS') continue;
      for (const k of RITUAL_KEYS) if (ritual[k] !== undefined) (s as unknown as Record<string, unknown>)[k] = ritual[k];
    }
  }
  return segs;
}

/** 各假別合計扣幾日（例假不扣），給格子下方的小計列使用 */
export function summarizeCells(cells: readonly DayCell[], adjust: HalfDayAdjust, head = false): { leaveType: LeaveType; days: number }[] {
  const totals = new Map<LeaveType, number>();
  const add = (t: LeaveType, d: number) => totals.set(t, Math.round(((totals.get(t) ?? 0) + d) * 2) / 2);
  for (const c of cells) {
    if (c.regular) continue;
    if (c.am) add(c.am, 0.5);
    if (c.pm) add(c.pm, 0.5);
  }
  const lastWork = [...cells].reverse().find((c) => !c.regular);
  if (lastWork?.pm && adjust !== 0) add(lastWork.pm, adjust);
  const firstWork = cells.find((c) => !c.regular);
  if (firstWork?.am && head) add(firstWork.am, 0.5);
  return [...totals.entries()].filter(([, d]) => d > 0).map(([leaveType, days]) => ({ leaveType, days }));
}

/** 還沒選假別的平日天數（半天算 0.5） */
export function countUnsetDays(cells: readonly DayCell[]): number {
  return cells.reduce((n, c) => (c.regular ? n : n + (c.am ? 0 : 0.5) + (c.pm ? 0 : 0.5)), 0);
}
