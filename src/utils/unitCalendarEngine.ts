import type {
  LeaveRecord, LeaveRequest, Personnel, Punishment, ResidenceZone,
  WeeklyScheduleEntry, WeeklyScheduleMode, YMD,
} from '../types/models';
import { resolveEffectiveProfile } from './effectiveProfileResolver';
import { intervalsOverlap } from './manningCalculator';
import { summarizePunishments } from './punishmentEngine';
import { computeResidenceWindow, resolveDepartIdentity } from './residenceTimeEngine';
import type { StaybehindPersonPreview } from './staybehindCreditEngine';
import { checkStaybehindSlot } from './staybehindSlotEngine';
import {
  classifyRegularHolidaysInRange, getRegularHolidayInfo,
  type NationalHolidayInfo, type RegularHolidayInfo,
} from './nationalHolidays';
import {
  addDaysYmd, formatShortIso, isValidYmd, startOfWeekMonday,
} from './taipeiTime';

/**
 * 全連共用放假行事曆排表、逐人離收假時段預覽、禁足與時段重疊防呆、公開遮罩投影與單日鐘點梯次分組引擎。
 */

export const BATCH_LABEL_PRESETS = ['區塊一', '區塊二', '區塊三', '第一梯', '第二梯'] as const;

export function calendarSlotId(mode: WeeklyScheduleMode, startDate: YMD, endDate: YMD, personId: string): string {
  const tag = mode === 'STAYBEHIND' ? 'SB' : 'LV';
  return `CAL_${tag}_${startDate.replaceAll('-', '')}_${endDate.replaceAll('-', '')}_${personId}`;
}

export interface RangeDayCalc {
  startDate: YMD;
  endDate: YMD;
  calendarDays: number;
  plusHalfDay: boolean;
  /** 放假多請半天（前一日提早放） */
  headHalfDay?: boolean;
  scheduledDays: number;
  /** 例假總日數（週六、週日與法定國定假日同日僅計 1 日，不扣慰假／補假等其他假別額度） */
  weekendDays: number;
  regularHolidayDays: number;
  regularHolidays: RegularHolidayInfo[];
  nationalHolidays: NationalHolidayInfo[];
  nonRegularDays: number;
  dates: YMD[];
}

/** 依「放幾天」與「起日」自動算出迄日、例假日數（週六、週日＋國定假日）與非例假日數 */
export function computeRangeFromStartAndDays(startDate: YMD, leaveDays: number): RangeDayCalc | null {
  if (!isValidYmd(startDate) || !Number.isFinite(leaveDays) || leaveDays < 0.5 || (leaveDays * 2) % 1 !== 0) return null;
  if (leaveDays === 0.5) {
    const regInfo = getRegularHolidayInfo(startDate);
    const regDays = regInfo ? 0.5 : 0;
    return {
      startDate, endDate: startDate, calendarDays: 1, plusHalfDay: false,
      scheduledDays: 0.5, weekendDays: regDays, regularHolidayDays: regDays,
      regularHolidays: regInfo ? [regInfo] : [],
      nationalHolidays: regInfo?.nationalHoliday ? [regInfo.nationalHoliday] : [],
      nonRegularDays: Math.max(0, 0.5 - regDays), dates: [startDate],
    };
  }
  const wholeDays = Math.floor(leaveDays);
  const plusHalfDay = Math.abs(leaveDays - wholeDays - 0.5) < 1e-6;
  const endDate = addDaysYmd(startDate, wholeDays - 1);
  return computeSelectedRangeDays(startDate, endDate, plusHalfDay);
}

/** 假參或使用者在月曆框選起訖日期（可加 0.5 日）：共用同一套例假判定，算出總日數、例假日數（週六、週日、國定假日同日僅計 1 次）與非例假日數 */
export function computeSelectedRangeDays(startDate: YMD, endDate: YMD, plusHalfDay: boolean, headHalfDay = false): RangeDayCalc | null {
  if (!isValidYmd(startDate) || !isValidYmd(endDate)) return null;
  const summary = classifyRegularHolidaysInRange(startDate, endDate);
  const calendarDays = summary.dates.length;
  if (calendarDays < 1) return null;
  const scheduledDays = calendarDays + (plusHalfDay ? 0.5 : 0) + (headHalfDay ? 0.5 : 0);
  const regularHolidayDays = summary.regularHolidayDays;
  const nonRegularDays = Math.max(0, Math.round((scheduledDays - regularHolidayDays) * 2) / 2);
  return {
    startDate: summary.startDate,
    endDate: summary.endDate,
    calendarDays,
    plusHalfDay,
    ...(headHalfDay ? { headHalfDay: true } : {}),
    scheduledDays,
    weekendDays: regularHolidayDays,
    regularHolidayDays,
    regularHolidays: summary.regularHolidays,
    nationalHolidays: summary.nationalHolidays,
    nonRegularDays,
    dates: summary.dates,
  };
}

export interface PersonSlotPreview {
  personId: string;
  personDisplayName: string;
  department: string;
  residenceZone: ResidenceZone;
  isApprovedProfile: boolean;
  startAt: string | null;
  endAt: string | null;
  earlyLeaveCutTo0800: boolean;
  tailHalfDayExtended: boolean;
  blockedByConfinement: boolean;
  blockedByOverlap: boolean;
  blockedReason: string | null;
  otherMonthSlotsHint: string | null;
  /** 排留守：本次實際改排之週末／國定假日、抵預假與新增補假試算 */
  staybehind?: StaybehindPersonPreview;
  staybehindConfinement?: boolean;
}

/** 檢查人員在所選日期 [startDate .. endDate] 是否落入禁足管制日（禁足日不可排假） */
export function hasConfinementOnDates(
  punishments: readonly Punishment[],
  startDate: YMD,
  endDate: YMD,
): boolean {
  for (const p of punishments) {
    if (p.status !== 'ACTIVE' || p.type !== 'CONFINEMENT') continue;
    const rem = Math.max(0, (p.days ?? 0) - p.executedDays);
    if (rem <= 0) continue;
    const confStart = p.startDate;
    const confEnd = addDaysYmd(p.startDate, Math.max(0, (p.days ?? rem) - 1));
    if (startDate <= confEnd && endDate >= confStart) return true;
  }
  return false;
}

/**
 * 針對單一人員即時預覽放假／收假鐘點，並檢核禁足阻擋、重疊時段阻擋與同月已排提示：
 * - 駐地縣市：前一日 16:00 放、翌日 07:30 收（志願役僅外散 15:00；義務役不管住哪裡一律 16:00）
 * - 鄰近縣市：前一日 15:00 放、翌日 09:00 收
 * - 其他縣市：前一日 12:00 放、翌日 12:00 收（尾端加 0.5 日順延至 18:00 收）
 * - 取消提早假：首日 08:00 放、原時段收
 */
export function previewPersonCalendarSlot(opts: {
  person: Personnel;
  punishments: readonly Punishment[];
  existingSchedules: readonly WeeklyScheduleEntry[];
  existingRecords?: readonly LeaveRecord[];
  existingRequests?: readonly LeaveRequest[];
  mode: WeeklyScheduleMode;
  range: RangeDayCalc;
  today: YMD;
  editingSlotId?: string | null;
  advanceGrossByYear?: (year: number) => number;
}): PersonSlotPreview {
  const eff = resolveEffectiveProfile(opts.person);
  const punSummary = summarizePunishments(opts.punishments, opts.today);
  const cancelEarly = punSummary.remainingCancelEarlyLeaveCount > 0;
  const ymPrefix = opts.range.startDate.slice(0, 7);
  const myActiveScheds = opts.existingSchedules.filter(
    (s) => s.personId === opts.person.personId
      && s.status !== 'REJECTED_BY_HR'
      && (!opts.editingSlotId || s.id !== opts.editingSlotId),
  );
  const myActiveReqs = (opts.existingRequests ?? []).filter(
    (rq) => rq.personId === opts.person.personId && rq.status !== 'REJECTED_BY_HR' && rq.status !== 'CANCELLED',
  );
  const otherInMonth = myActiveScheds.filter((s) =>
    (s.leaveStartDate && s.leaveStartDate.startsWith(ymPrefix))
    || (s.staybehindDates?.some((d) => d.startsWith(ymPrefix)))
    || s.weekStart.startsWith(ymPrefix),
  );
  const otherMonthSlotsHint = otherInMonth.length > 0
    ? `本月已排 ${otherInMonth.length} 筆（${otherInMonth.map((s) =>
        s.mode === 'LEAVE' ? `${s.batchLabel ? `${s.batchLabel} ` : ''}${s.leaveStartDate?.slice(5)}~${s.leaveEndDate?.slice(5)}` : '留守'
      ).join('、')}）`
    : null;

  if (opts.mode === 'STAYBEHIND') {
    const chk = checkStaybehindSlot({
      personId: opts.person.personId, startDate: opts.range.startDate, endDate: opts.range.endDate,
      punishments: opts.punishments, schedules: opts.existingSchedules, requests: opts.existingRequests,
      records: opts.existingRecords, advanceGrossByYear: opts.advanceGrossByYear, editingSlotId: opts.editingSlotId,
    });
    return {
      personId: opts.person.personId, personDisplayName: `${eff.rank} ${eff.name}`, department: eff.department,
      residenceZone: eff.residenceZone, isApprovedProfile: eff.isApproved, startAt: null, endAt: null,
      earlyLeaveCutTo0800: false, tailHalfDayExtended: false, blockedByConfinement: false,
      blockedByOverlap: Boolean(chk.blockedReason), blockedReason: chk.blockedReason, otherMonthSlotsHint,
      staybehind: chk.preview, staybehindConfinement: chk.confinement,
    };
  }

  const win = computeResidenceWindow({
    leaveStartDate: opts.range.startDate,
    leaveEndDate: opts.range.endDate,
    scheduledDays: opts.range.scheduledDays, headHalfDay: opts.range.headHalfDay,
    residenceZone: eff.residenceZone, departIdentity: resolveDepartIdentity(eff),
    cancelEarlyLeaveApplied: cancelEarly,
    restoredEarlyLeave: false,
  });

  const confined = hasConfinementOnDates(opts.punishments, opts.range.startDate, opts.range.endDate);
  if (confined) {
    return {
      personId: opts.person.personId,
      personDisplayName: `${eff.rank} ${eff.name}`,
      department: eff.department,
      residenceZone: eff.residenceZone,
      isApprovedProfile: eff.isApproved,
      startAt: win.startAt,
      endAt: win.endAt,
      earlyLeaveCutTo0800: win.earlyLeaveCutTo0800,
      tailHalfDayExtended: win.tailHalfDayExtended,
      blockedByConfinement: true,
      blockedByOverlap: false,
      blockedReason: '🔴 禁足管制日不可排假',
      otherMonthSlotsHint,
    };
  }

  // 嚴格檢查時間區間 [startAt, endAt) 重疊（包含已排週表／分梯、留守、待審請假申請與獨立假單）
  const overlapSched = myActiveScheds.find((s) => {
    if (s.mode === 'LEAVE' && s.startAt && s.endAt) {
      return intervalsOverlap(win.startAt, win.endAt, s.startAt, s.endAt);
    }
    if (s.mode === 'STAYBEHIND') {
      const sbDates = s.staybehindDates && s.staybehindDates.length > 0
        ? s.staybehindDates
        : [addDaysYmd(s.weekStart, 5), addDaysYmd(s.weekStart, 6)];
      return sbDates.some((d) => d >= opts.range.startDate && d <= opts.range.endDate);
    }
    return false;
  });
  const overlapReq = myActiveReqs.find((rq) => intervalsOverlap(win.startAt, win.endAt, rq.startAt, rq.endAt));
  const overlapRec = (opts.existingRecords ?? []).find(
    (r) => r.personId === opts.person.personId
      && (r.status === 'APPROVED' || r.status === 'PENDING')
      && (!opts.editingSlotId || r.sourceScheduleId !== opts.editingSlotId)
      && r.days > 0
      && intervalsOverlap(win.startAt, win.endAt, r.startAt, r.endAt),
  );

  const blockedByOverlap = Boolean(overlapSched || overlapReq || overlapRec);
  const blockedReason = overlapSched
    ? overlapSched.mode === 'LEAVE'
      ? `⚠️ 時段重疊不可重複排（已排 ${formatShortIso(overlapSched.startAt!)}～${formatShortIso(overlapSched.endAt!)}）`
      : `⚠️ 與已排定在營留守（${overlapSched.staybehindReason || '留守'}）日期衝突`
    : overlapReq
      ? `⚠️ 與請假申請（${formatShortIso(overlapReq.startAt)}～${formatShortIso(overlapReq.endAt)}）時段衝突`
      : overlapRec
        ? `⚠️ 與既有假單（${formatShortIso(overlapRec.startAt)}～${formatShortIso(overlapRec.endAt)}）時段重疊`
        : null;

  return {
    personId: opts.person.personId,
    personDisplayName: `${eff.rank} ${eff.name}`,
    department: eff.department,
    residenceZone: eff.residenceZone,
    isApprovedProfile: eff.isApproved,
    startAt: win.startAt,
    endAt: win.endAt,
    earlyLeaveCutTo0800: win.earlyLeaveCutTo0800,
    tailHalfDayExtended: win.tailHalfDayExtended,
    blockedByConfinement: false,
    blockedByOverlap,
    blockedReason,
    otherMonthSlotsHint,
  };
}

/** 建立月表分梯排假或批次假日留守之 WeeklyScheduleEntry（支援 DRAFT 草稿與 PENDING_COMMANDER 待連長核定） */
export function buildCalendarSlotEntry(opts: {
  person: Personnel;
  punishments: readonly Punishment[];
  existingSchedules: readonly WeeklyScheduleEntry[];
  existingRecords?: readonly LeaveRecord[];
  existingRequests?: readonly LeaveRequest[];
  mode: WeeklyScheduleMode;
  range: RangeDayCalc;
  regularHolidayDaysOverride?: number;
  batchLabel: string;
  staybehindReason: string;
  taskNote?: string;
  submitStatus: 'DRAFT' | 'PENDING_COMMANDER';
  actorUid: string;
  today: YMD;
  advanceGrossByYear?: (year: number) => number;
}): { entry: WeeklyScheduleEntry | null; error: string | null } {
  const pv = previewPersonCalendarSlot({
    person: opts.person,
    punishments: opts.punishments,
    existingSchedules: opts.existingSchedules,
    existingRecords: opts.existingRecords,
    existingRequests: opts.existingRequests,
    mode: opts.mode,
    range: opts.range,
    today: opts.today,
    advanceGrossByYear: opts.advanceGrossByYear,
  });

  if (pv.blockedByConfinement || pv.blockedByOverlap) {
    return { entry: null, error: `${pv.personDisplayName}：${pv.blockedReason}` };
  }
  if (opts.mode === 'LEAVE' && opts.range.headHalfDay && summarizePunishments(opts.punishments, opts.today).remainingCancelEarlyLeaveCount > 0) {
    return { entry: null, error: `${pv.personDisplayName}：取消提早假期間不能提早半天放假` };
  }
  if (opts.mode === 'STAYBEHIND' && !opts.staybehindReason.trim()) {
    return { entry: null, error: `${pv.personDisplayName}：批次編入留守須填寫留守原因` };
  }

  const eff = resolveEffectiveProfile(opts.person);
  const pun = summarizePunishments(opts.punishments, opts.today);
  const rawReason = opts.staybehindReason.trim();
  const stayReason = pv.staybehindConfinement && !rawReason.includes('禁足') ? `禁足管制（${rawReason}）` : rawReason;
  const id = calendarSlotId(opts.mode, opts.range.startDate, opts.range.endDate, opts.person.personId);
  const prev = opts.existingSchedules.find((s) => s.id === id);
  const weekMon = startOfWeekMonday(opts.range.startDate);
  const regDays = opts.mode === 'LEAVE'
    ? Math.min(opts.range.scheduledDays, opts.regularHolidayDaysOverride ?? opts.range.weekendDays)
    : 0;
  const nonRegDays = opts.mode === 'LEAVE'
    ? Math.max(0, Math.round((opts.range.scheduledDays - regDays) * 2) / 2)
    : 0;

  return {
    error: null,
    entry: {
      id, weekStart: weekMon, year: Number(opts.range.startDate.slice(0, 4)),
      personId: opts.person.personId, personDisplayName: pv.personDisplayName,
      department: eff.department, rankTier: eff.rankTier, mode: opts.mode,
      batchLabel: opts.batchLabel.trim() || (opts.mode === 'STAYBEHIND' ? '假日留守' : '區塊一'),
      leaveStartDate: opts.mode === 'LEAVE' ? opts.range.startDate : null,
      leaveEndDate: opts.mode === 'LEAVE' ? opts.range.endDate : null,
      ...(opts.mode === 'LEAVE' && opts.range.headHalfDay ? { headHalfDay: true } : {}),
      scheduledDays: opts.mode === 'LEAVE' ? opts.range.scheduledDays : 0,
      regularHolidayDays: regDays, nonRegularDays: nonRegDays,
      staybehindDays: opts.mode === 'STAYBEHIND' ? (pv.staybehind?.newDates.length ?? 0) : 0,
      staybehindDates: opts.mode === 'STAYBEHIND' ? (pv.staybehind?.newDates ?? []) : [],
      ...(opts.mode === 'STAYBEHIND' ? { staybehindConflicts: pv.staybehind?.conflicts ?? [], staybehindConflictDecisions: {} } : {}),
      staybehindReason: opts.mode === 'STAYBEHIND' ? stayReason : '',
      confinementApplied: opts.mode === 'STAYBEHIND' ? Boolean(pv.staybehindConfinement) : pun.unexecutedConfinementDays > 0,
      cancelEarlyLeaveApplied: opts.mode === 'LEAVE' ? pun.remainingCancelEarlyLeaveCount > 0 : false,
      restoreEarlyLeave: null, allocations: prev?.allocations ?? [],
      startAt: pv.startAt, endAt: pv.endAt, dutyDeputyId: prev?.dutyDeputyId ?? null,
      taskNote: (opts.taskNote ?? '').trim(), status: opts.submitStatus, rejectionReason: null,
      reviewedByHrUid: opts.submitStatus === 'PENDING_COMMANDER' ? opts.actorUid : null,
      approvedByUid: null, approvalMode: null, isCommanderDirectOverride: false,
      publishedAt: null, revision: (prev?.revision ?? 0) + 1,
    },
  };
}

export { toPublicCalendarEntry, groupDayClockBatches, type ClockBatchGroup } from './publicCalendarProjection';
