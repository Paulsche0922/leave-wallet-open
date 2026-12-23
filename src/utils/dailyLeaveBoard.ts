import { LEAVE_TYPES, RANKS } from '../constants/leaveTypes';
import type { HistoryEntry, LeaveRecord, LeaveType, Personnel, PersonSeniorityRecord, RankTier, WeeklyScheduleEntry, YMD } from '../types/models';
import type { LeaveRequest } from '../types/phase3Models';
import { ABSENCE_KIND_LABELS } from './comfortLeaveEngine';
import { allocateScheduleToDays, buildAllStaybehindDayItems, dayLeaveLabel, inferRecordLeaveDates, type DayLeaveTag } from './dailyLeaveAllocator';
import { compareDepartment } from './departmentOrder';
import { applyEarlyRelease } from './earlyReleaseEngine';
import { resolveEffectiveProfile } from './effectiveProfileResolver';

/** LEAVE 當天放假、DEPART 當天離營明天起放、RETURN 當天收假、HOURS 零碎幾小時、NIGHT 外散宿、STAY 留守、ABSENCE 受訓留停等 */
export type DayItemKind = 'LEAVE' | 'DEPART' | 'RETURN' | 'HOURS' | 'NIGHT' | 'STAY' | 'ABSENCE';
export const DAY_KIND_LABEL: Record<DayItemKind, string> = { LEAVE: '休假', DEPART: '今天離營', RETURN: '今天收假', HOURS: '請幾小時', NIGHT: '外散宿', STAY: '留守', ABSENCE: '不在營' };

export interface DayItem {
  id: string;
  kind: DayItemKind;
  /** 假別名稱（篩選用；一天可能含兩種） */
  types: string[];
  startAt: string | null;
  endAt: string | null;
  reason: string;
  pending: boolean;
}
export interface DayPerson {
  personId: string;
  name: string;
  rank: string;
  tier: RankTier;
  department: string;
  /** 空陣列＝沒請假、在營 */
  items: DayItem[];
}

const DEAD = new Set(['DRAFT', 'REJECTED_BY_HR', 'CANCELLED']);
/** 公假就是洽公：假況與名冊一律寫「洽公」，跟休假分開算 */
export const OFFICIAL_LABEL = '洽公';
const official = (label: string) => (label === LEAVE_TYPES.OFFICIAL.label ? OFFICIAL_LABEL : label);
const typeLabel = (t: LeaveType) => official(LEAVE_TYPES[t]?.label ?? t);
const uniq = (a: string[]) => [...new Set(a.map((x) => x.trim()).filter(Boolean))];
const ymdOf = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');

/** 該日落在這筆假的哪一段；不相干回 null */
function phaseOf(date: YMD, startDate: YMD, endDate: YMD, startAt: string | null, endAt: string | null): 'LEAVE' | 'DEPART' | 'RETURN' | null {
  if (date >= startDate && date <= endDate) return 'LEAVE';
  if (date < startDate && ymdOf(startAt) && date >= ymdOf(startAt)) return 'DEPART';
  if (date > endDate && ymdOf(endAt) && date <= ymdOf(endAt)) return 'RETURN';
  return null;
}

function scheduleItem(s: WeeklyScheduleEntry, date: YMD): DayItem | null {
  if (DEAD.has(s.status) || s.mode !== 'LEAVE' || !s.leaveStartDate || !s.leaveEndDate || s.staybehindCancelledDates?.[date]) return null;
  const startAt = (applyEarlyRelease(s.startAt) ?? null) as string | null;
  const kind = phaseOf(date, s.leaveStartDate, s.leaveEndDate, startAt, s.endAt);
  if (!kind) return null;
  const all = allocateScheduleToDays(s);
  const onDay = kind === 'LEAVE' ? all.filter((i) => i.date === date) : [];
  const tags: DayLeaveTag[] = (onDay.length ? onDay : all).map((i) => i.tag);
  const reasons = s.allocations.filter((a) => tags.includes(a.leaveType)).map((a) => [a.reason, a.ritualName ?? ''].filter(Boolean).join('・'));
  return { id: s.id, kind, types: uniq(tags.map((t) => official(dayLeaveLabel(t)))), startAt, endAt: s.endAt, reason: uniq([...reasons, s.taskNote ?? '']).join('；'), pending: s.status !== 'APPROVED' };
}

function requestItem(r: LeaveRequest, date: YMD): DayItem | null {
  if (DEAD.has(r.status)) return null;
  const night = r.leaveType === 'NIGHT_PASS' || r.leaveType === 'NIGHT_STAY';
  const startAt = (night ? r.startAt : applyEarlyRelease(r.startAt) ?? null) as string | null;
  const phase = phaseOf(date, r.startDate, r.endDate, startAt, r.endAt);
  if (!phase) return null;
  const kind: DayItemKind = night ? 'NIGHT' : r.days <= 0 ? 'HOURS' : phase;
  return {
    id: r.id, kind, types: [typeLabel(r.status === 'APPROVED' && r.overrideToAdvance ? 'ADVANCE' : r.leaveType)], startAt, endAt: r.endAt,
    reason: uniq([r.reason ?? '', r.ritualName ?? '', r.fractionalHours > 0 ? `${r.fractionalHours} 小時` : '']).join('；'), pending: r.status !== 'APPROVED',
  };
}

export interface DailyBoardInput {
  date: YMD;
  people: readonly Personnel[];
  schedules: readonly WeeklyScheduleEntry[];
  requests: readonly LeaveRequest[];
  records: readonly LeaveRecord[];
  history: readonly HistoryEntry[];
  absences: readonly PersonSeniorityRecord[];
}

/** 某一天全連每個人的狀況：假別、時間、事由；沒有任何項目的人就是在營 */
export function buildDailyBoard(o: DailyBoardInput): DayPerson[] {
  const { date } = o;
  const items = new Map<string, DayItem[]>();
  const add = (pid: string, it: DayItem | null) => { if (it) items.set(pid, [...(items.get(pid) ?? []), it]); };

  for (const s of o.schedules) add(s.personId, scheduleItem(s, date));
  for (const r of o.requests) add(r.personId, requestItem(r, date));
  // 只補沒有排假或假單來源的正式紀錄；零碎時數月底進位那筆不是當天請假
  const known = new Set([...o.schedules, ...o.requests].map((x) => x.id));
  for (const r of o.records) {
    if (r.status !== 'APPROVED' || r.id.startsWith('FRAC_') || known.has(r.sourceScheduleId ?? '') || known.has(r.sourceRequestId ?? '')) continue;
    const night = r.leaveType === 'NIGHT_PASS' || r.leaveType === 'NIGHT_STAY';
    const { startDate, endDate } = night ? { startDate: ymdOf(r.startAt), endDate: ymdOf(r.startAt) } : inferRecordLeaveDates(r);
    const kind = phaseOf(date, startDate, endDate, r.startAt, r.endAt);
    if (kind) add(r.personId, { id: r.id, kind: night ? 'NIGHT' : kind, types: [typeLabel(r.leaveType)], startAt: r.startAt, endAt: r.endAt, reason: r.ritualName ?? '', pending: false });
  }
  for (const h of o.history) {
    if (h.kind !== 'DETAIL' || !h.startDate || date < h.startDate || date > (h.endDate ?? h.startDate)) continue;
    add(h.personId, { id: h.id, kind: 'LEAVE', types: [typeLabel(h.leaveType)], startAt: null, endAt: null, reason: h.note ?? '', pending: false });
  }
  for (const s of o.schedules) {
    if (s.mode !== 'STAYBEHIND') continue;
    const st = buildAllStaybehindDayItems([s]).find((x) => x.date === date);
    if (st) add(s.personId, { id: `${s.id}_stay`, kind: 'STAY', types: ['留守'], startAt: null, endAt: null, reason: st.reason === '在營留守' ? '' : st.reason, pending: !st.isApproved });
  }
  for (const a of o.absences) for (const p of a.absencePeriods ?? []) {
    if (date < p.startDate || date > p.endDate) continue;
    add(a.personId, { id: p.id, kind: 'ABSENCE', types: [ABSENCE_KIND_LABELS[p.kind]], startAt: `${p.startDate}T`, endAt: `${p.endDate}T`, reason: p.note ?? '', pending: false });
  }

  const rankNo = (r: string) => { const i = (RANKS as readonly string[]).indexOf(r); return i < 0 ? RANKS.length : i; };
  return o.people.filter((p) => p.employmentStatus === 'ACTIVE').map((p) => {
    const pr = p.approvedProfile ?? p.submittedProfile;
    return { personId: p.personId, name: pr.name, rank: pr.rank, tier: pr.rankTier, department: resolveEffectiveProfile(p).department || '未分組', items: items.get(p.personId) ?? [] };
  }).sort((a, b) => compareDepartment(a.department, b.department) || rankNo(a.rank) - rankNo(b.rank) || a.name.localeCompare(b.name, 'zh-Hant'));
}

export interface DayFilter { type: string | null; department: string | null; rank: string | null }
export const IN_CAMP = '在營（沒請假）';
/** 休假全部：慰、補、預、事、榮、例假等都算，請幾小時也算；洽公、外散宿、留守、不在營不算 */
export const ON_LEAVE = '休假（全部）';
const isLeaveItem = (i: DayItem) => (i.kind === 'LEAVE' || i.kind === 'HOURS') && i.types.some((t) => t !== OFFICIAL_LABEL);
const matchType = (i: DayItem, type: string) => (type === ON_LEAVE ? isLeaveItem(i) : i.types.includes(type));
/** rank 可填官士兵（OFFICER／NCO／ENLISTED）或單一級職；選了假別就只留那種假的項目 */
export function filterDailyBoard(list: readonly DayPerson[], f: DayFilter): DayPerson[] {
  return list
    .filter((p) => (!f.department || p.department === f.department) && (!f.rank || p.tier === f.rank || p.rank === f.rank))
    .map((p) => (f.type && f.type !== IN_CAMP ? { ...p, items: p.items.filter((i) => matchType(i, f.type!)) } : p))
    .filter((p) => !f.type || (f.type === IN_CAMP) === (p.items.length === 0));
}

const span = (it: DayItem) => {
  const one = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}${iso.length > 11 ? ` ${iso.slice(11, 16)}` : ''}`;
  return it.startAt && it.endAt ? `${one(it.startAt)}～${one(it.endAt)}` : '';
};
export const dayItemSpan = span;
export function formatDailyBoard(title: string, list: readonly DayPerson[]): string {
  const away = list.filter((p) => p.items.length > 0);
  const lines = away.map((p, i) => `${i + 1}. ${p.department} ${p.rank} ${p.name}：${p.items.map((it) =>
    [`${it.types.join('＋')}${it.kind === 'DEPART' || it.kind === 'RETURN' ? `（${DAY_KIND_LABEL[it.kind]}）` : ''}${it.pending ? '（待核定）' : ''}`, span(it), it.reason].filter(Boolean).join('，')).join('／')}`);
  const camp = list.length - away.length;
  return [title, ...(lines.length ? lines : ['沒有人請假']), ...(camp ? [`在營（沒請假）${camp} 人`] : [])].join('\n');
}
