import type { LeaveRecord, LeaveRequest, Punishment, StaybehindConflict, WeeklyScheduleEntry, YMD } from '../types/models';
import { LEAVE_TYPES } from '../constants/leaveTypes';
import { previewStaybehindForPerson, type StaybehindPersonPreview } from './staybehindCreditEngine';
import { hasConfinementOnDates } from './unitCalendarEngine';

/**
 * 月曆「排留守」逐人檢核：
 * - 只取框選區間內的週六、週日與國定假日；平日不改、不檢核。
 * - 該員當天已排休者：標出人員與日期、提示「排休與留守衝突」，照常送審，由連長逐筆決定保留休假或改為留守；
 *   連長核定前不改原排休、不入帳。
 * - 已排過留守的日期不再重複排入；區間內沒有任何可排或待決定日期時才阻擋。
 */
export interface StaybehindSlotCheck {
  preview: StaybehindPersonPreview;
  confinement: boolean;
  blockedReason: string | null;
}

type LeaveSource = Omit<StaybehindConflict, 'date'>;
const md = (d: string) => d.slice(5).replace('-', '/');

export function personLeaveSourceLookup(opts: {
  personId: string;
  schedules: readonly WeeklyScheduleEntry[];
  requests?: readonly LeaveRequest[];
  records?: readonly LeaveRecord[];
}): (date: YMD) => LeaveSource | null {
  const spans: { a: YMD; b: YMD; src: LeaveSource }[] = [];
  for (const s of opts.schedules) {
    if (s.personId !== opts.personId || s.mode !== 'LEAVE' || s.status === 'REJECTED_BY_HR') continue;
    if (!s.leaveStartDate || !s.leaveEndDate) continue;
    spans.push({ a: s.leaveStartDate, b: s.leaveEndDate, src: { sourceKind: 'SCHEDULE', sourceId: s.id, label: `排休 ${md(s.leaveStartDate)}～${md(s.leaveEndDate)}${s.batchLabel ? `（${s.batchLabel}）` : ''}` } });
  }
  for (const rq of opts.requests ?? []) {
    if (rq.personId !== opts.personId || rq.status === 'REJECTED_BY_HR' || rq.status === 'CANCELLED') continue;
    spans.push({ a: rq.startDate, b: rq.endDate, src: { sourceKind: 'REQUEST', sourceId: rq.id, label: `請假申請 ${md(rq.startDate)}～${md(rq.endDate)}` } });
  }
  for (const r of opts.records ?? []) {
    if (r.personId !== opts.personId || (r.status !== 'APPROVED' && r.status !== 'PENDING') || r.days <= 0) continue;
    if (r.leaveType === 'NIGHT_PASS' || r.leaveType === 'NIGHT_STAY') continue;
    const a = r.startAt.slice(0, 10); const b = r.endAt.slice(0, 10);
    spans.push({ a, b, src: { sourceKind: 'RECORD', sourceId: r.id, label: `${LEAVE_TYPES[r.leaveType]?.label ?? '休假'} ${md(a)}～${md(b)}` } });
  }
  return (d) => spans.find((x) => d >= x.a && d <= x.b)?.src ?? null;
}

export function checkStaybehindSlot(opts: {
  personId: string;
  startDate: YMD;
  endDate: YMD;
  punishments: readonly Punishment[];
  schedules: readonly WeeklyScheduleEntry[];
  requests?: readonly LeaveRequest[];
  records?: readonly LeaveRecord[];
  advanceGrossByYear?: (year: number) => number;
  editingSlotId?: string | null;
}): StaybehindSlotCheck {
  const confinement = hasConfinementOnDates(opts.punishments, opts.startDate, opts.endDate);
  const preview = previewStaybehindForPerson({
    personId: opts.personId,
    startDate: opts.startDate,
    endDate: opts.endDate,
    schedules: opts.schedules,
    leaveOn: personLeaveSourceLookup(opts),
    advanceGrossByYear: opts.advanceGrossByYear ?? (() => 0),
    excludeEntryId: opts.editingSlotId ?? null,
    confinement,
  });
  let blockedReason: string | null = null;
  if (preview.candidateDates.length === 0) {
    blockedReason = '⚠️ 所選區間內沒有週六、週日或國定假日，平日不排留守';
  } else if (preview.newDates.length === 0 && preview.conflicts.length === 0) {
    blockedReason = '⚠️ 區間內的假日已排過留守，不重複入帳';
  }
  return { preview, confinement, blockedReason };
}
