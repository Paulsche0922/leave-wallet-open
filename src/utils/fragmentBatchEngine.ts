import type { LeaveRequest, LeaveType, Personnel, RankTier, YMD } from '../types/models';
import type { NewLeaveRequestDraft } from '../services/leaveRequestService';
import { validateAndBuildLeaveRequest, type ValidateLeaveRequestInput, type ValidatedLeaveDraft } from './leaveValidationEngine';
import { checkEventLeave, isEventLeave } from './eventLeaveEngine';
import { classifyLeaveHours } from './leaveQuotaEngine';
import { isRegularHolidayYmd } from './nationalHolidays';
import { addHoursToHm } from './overlapAndDeputyChecker';
import { resolveEffectiveProfile } from './effectiveProfileResolver';
import { expandDates } from './weeklyScheduleEngine';

/**
 * 零碎時數（按小時請假）：和整日請假一樣「一天一格」，每天各自選假別、幾點開始、請幾小時。
 * - 每個假別各自一個零碎池（不再照慰→補→榮→事→預順序）：未滿 4 小時進該假別零碎池，4～7.5 小時扣 0.5 日，8 小時扣 1 日。
 * - 該假別額度不夠時不用自己算：系統自動把不夠的時數改記「預假」（欠部隊的假，之後要還）；退伍欠假鎖預假時擋下。
 * - 婚假、喪假等事件假按小時請一樣要填結婚日／亡故日（喪假再選親屬關係）。
 */
export interface FragmentDayPlan {
  off?: boolean;
  leaveType: LeaveType;
  startTimeHm: string;
  hours: number;
  eventDate?: YMD;
  eventRelation?: string;
}

export interface FragmentDayResult {
  date: YMD;
  leaveType: LeaveType;
  hours: number;
  /** 額度不夠、自動改記預假的那一段：原本選的假別 */
  overflowFrom?: LeaveType;
  eventDate?: YMD;
  eventRelation?: string;
  draft: ValidatedLeaveDraft;
}

export interface FragmentBatchEval {
  weekdays: YMD[];
  /** 實際要送出的每一段（同一天額度不夠時會拆成「原假別＋預假」兩段） */
  days: FragmentDayResult[];
  ok: boolean;
  errors: string[];
  warnings: string[];
  totalHours: number;
}

export type FragmentBatchBase = Omit<ValidateLeaveRequestInput, 'startDate' | 'endDate' | 'durationMode' | 'leaveType' | 'requestedHours' | 'startTimeHm'>;

const md = (d: YMD) => d.slice(5).replace('-', '/');
const half = (n: number) => Math.round(n * 2) / 2;
const PENDING = ['PENDING_HR', 'PENDING_COMMANDER', 'AWAITING_BATTALION'];

function mergeByText(perDay: { date: YMD; msgs: string[] }[], totalDays: number): string[] {
  const map = new Map<string, YMD[]>();
  for (const { date, msgs } of perDay) for (const m of msgs) map.set(m, [...(map.get(m) ?? []), date]);
  return [...map].map(([m, ds]) => (totalDays <= 1 || ds.length === totalDays || m.startsWith(md(ds[0])) ? m : `${[...new Set(ds)].map(md).join('、')}：${m}`));
}

export function fragmentWeekdays(rangeStart: YMD, rangeEnd: YMD): YMD[] {
  if (!rangeStart || !rangeEnd || rangeEnd < rangeStart) return [];
  return expandDates(rangeStart, rangeEnd).filter((d) => !isRegularHolidayYmd(d));
}

/** 某假別目前已佔用：待審單日數＋零碎時數，加上本月已核准未月結的零頭時數 */
function usedOf(base: FragmentBatchBase, t: LeaveType, ym: string): { days: number; hours: number } {
  const pid = base.person.personId;
  let days = 0; let hours = 0;
  for (const r of base.allRequests) {
    if (r.personId !== pid || r.leaveType !== t || !PENDING.includes(r.status)) continue;
    days += r.days; hours += r.fractionalHours ?? 0;
  }
  const approved = base.allRecords.filter((r) => r.personId === pid && r.leaveType === t && r.status === 'APPROVED' && (r.fractionalHours ?? 0) > 0 && r.startAt.slice(0, 7) === ym)
    .reduce((a, r) => a + (r.fractionalHours ?? 0), 0);
  return { days, hours: hours + (approved % 4) }; // 滿 4 小時的部分存摺已先預扣
}

/** 這個假別最多還能請幾小時（null＝沒有固定額度，不限） */
function capacityHours(rem: number | null, used: { days: number; hours: number }, add: { days: number; hours: number }): (h: number) => boolean {
  return (h: number) => {
    if (rem === null) return true;
    const c = classifyLeaveHours(h);
    const d = used.days + add.days + c.days;
    const hrs = used.hours + add.hours + c.fractionalHours;
    return d + Math.ceil(hrs / 4 - 1e-9) * 0.5 <= rem + 1e-6;
  };
}

export function evaluateFragmentBatch(base: FragmentBatchBase, rangeStart: YMD, rangeEnd: YMD, plans: ReadonlyMap<YMD, FragmentDayPlan>): FragmentBatchEval {
  const weekdays = fragmentWeekdays(rangeStart, rangeEnd);
  const chosen = weekdays.filter((d) => plans.get(d) && !plans.get(d)!.off);
  const eff = resolveEffectiveProfile(base.person);
  const remOf = (t: LeaveType) => (t === 'ADVANCE' ? null : base.wallet?.rows.find((r) => r.leaveType === t)?.remaining ?? null);
  const added = new Map<LeaveType, { days: number; hours: number }>();
  const pseudo: LeaveRequest[] = [];
  const days: FragmentDayResult[] = [];
  const perDayErr: { date: YMD; msgs: string[] }[] = [];
  const perDayWarn: { date: YMD; msgs: string[] }[] = [];

  for (const date of chosen) {
    const p = plans.get(date)!;
    const t = p.leaveType;
    const add = added.get(t) ?? { days: 0, hours: 0 };
    const fits = capacityHours(remOf(t), usedOf(base, t, date.slice(0, 7)), add);
    let own = p.hours;
    if (!fits(own)) { own = 0; for (let h = half(p.hours - 0.5); h >= 0.5; h = half(h - 0.5)) if (fits(h)) { own = h; break; } }
    const pieces: { leaveType: LeaveType; hours: number; start: string; overflowFrom?: LeaveType }[] = [];
    if (own > 0) pieces.push({ leaveType: t, hours: own, start: p.startTimeHm });
    if (own < p.hours) {
      const start = own > 0 ? addHoursToHm(date, p.startTimeHm, own).endHm : p.startTimeHm;
      pieces.push({ leaveType: 'ADVANCE', hours: half(p.hours - own), start, overflowFrom: t });
    }
    const msgs: string[] = [];
    const warns: string[] = [];
    for (const pc of pieces) {
      const draft = validateAndBuildLeaveRequest({
        ...base, leaveType: pc.leaveType, durationMode: 'HOURS', requestedHours: pc.hours, startTimeHm: pc.start,
        startDate: date, endDate: date, allRequests: [...base.allRequests, ...pseudo],
      });
      if (isEventLeave(pc.leaveType)) {
        const ec = checkEventLeave({ leaveType: pc.leaveType, startDate: date, endDate: date, days: draft.days, eventDate: p.eventDate, eventRelation: p.eventRelation, serviceType: eff.serviceType });
        draft.errors.push(...ec.errors); warns.push(...ec.warnings);
      }
      msgs.push(...draft.errors); warns.push(...draft.warnings);
      if (pc.overflowFrom) warns.push(`${pc.hours} 小時超過剩餘額度，改記預假（欠部隊 ${pc.hours} 小時，之後要還）`);
      const c = classifyLeaveHours(pc.hours);
      const a = added.get(pc.leaveType) ?? { days: 0, hours: 0 };
      added.set(pc.leaveType, { days: a.days + c.days, hours: a.hours + c.fractionalHours });
      days.push({ date, leaveType: pc.leaveType, hours: pc.hours, overflowFrom: pc.overflowFrom, eventDate: p.eventDate, eventRelation: p.eventRelation, draft });
      if (draft.startAt && draft.endAt) {
        pseudo.push({
          id: `__batch_${date}_${pc.leaveType}`, personId: base.person.personId, leaveType: pc.leaveType, status: 'PENDING_HR',
          startAt: draft.startAt, endAt: draft.endAt, startDate: date, endDate: date, days: draft.days, fractionalHours: draft.fractionalHours,
        } as LeaveRequest);
      }
    }
    perDayErr.push({ date, msgs }); perDayWarn.push({ date, msgs: warns });
  }
  const errors = chosen.length === 0 ? ['請至少選 1 天要請的日子'] : mergeByText(perDayErr, chosen.length);
  return {
    weekdays, days, ok: errors.length === 0, errors, warnings: mergeByText(perDayWarn, chosen.length),
    totalHours: half(days.reduce((a, d) => a + d.hours, 0)),
  };
}

/** 批次每一段轉成一筆請假單草稿（同批一起送出） */
export function fragmentBatchToDrafts(batch: FragmentBatchEval, ctx: {
  person: Personnel; displayName: string; department: string; rankTier: RankTier;
  reason: string; deputyId: string | null; deputyName: string | null;
}): NewLeaveRequestDraft[] {
  return batch.days.map(({ date, draft, leaveType, eventDate, eventRelation }) => ({
    personId: ctx.person.personId, personDisplayName: ctx.displayName, department: ctx.department, rankTier: ctx.rankTier,
    year: Number(date.slice(0, 4)), leaveType, startDate: date, endDate: date, startAt: draft.startAt, endAt: draft.endAt,
    days: draft.days, fractionalHours: draft.fractionalHours, reason: ctx.reason, dutyDeputyId: ctx.deputyId, dutyDeputyDisplayName: ctx.deputyName,
    cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: draft.confinementUnexecutedWarning, punishmentOffset: null,
    trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null, ritualName: null, ritualNoticeYear: null,
    continuousAwayDays: draft.continuousAwayDays, requiresBattalionApproval: false,
    ...(isEventLeave(leaveType) ? { eventDate: eventDate ?? null, eventRelation: leaveType === 'BEREAVEMENT' ? (eventRelation ?? null) : null } : {}),
  }));
}

export function fragmentSubmittedText(drafts: readonly NewLeaveRequestDraft[]): string {
  const days = [...new Set(drafts.map((d) => d.startDate))];
  return `已呈報假參初審：零碎假 ${days.length} 天（${days.map(md).join('、')}）`;
}
