import { REST_ONLY } from './leaveDateGuard';
import { genderLeaveIssue } from './genderLeaveRules';
import { LEAVE_TYPES } from '../constants/leaveTypes';
import type { NewLeaveRequestDraft } from '../services/leaveRequestService';
import type {
  LeaveRecord, LeaveRequest, LeaveType, OffsetDeductionLeaveType, Personnel,
  PublicCalendarEntry, PublicRosterEntry, Punishment, PunishmentHalfDayOffset,
  RitualRelation, RitualYearNotice, WeeklyScheduleEntry, YMD,
} from '../types/models';
import { computeAuthorityLimit } from './authorityLimitEngine';
import { resolveEffectiveProfile } from './effectiveProfileResolver';
import { validateAndEnrichRitualAllocation } from './indigenousRitualEngine';
import {
  getRegularHolidayInfo, isRegularHolidayYmd, type RegularHolidayKind,
} from './nationalHolidays';
import {
  checkDeputyBidirectionalConflict, checkOwnTimeOverlap, continuationNote, findContinuationStartAt, isDateInConfinement,
} from './overlapAndDeputyChecker';
import { checkEventLeave, isEventLeave } from './eventLeaveEngine';
import { computeResidenceWindow, RESIDENCE_TIME_SPECS, resolveDepartIdentity } from './residenceTimeEngine';
import { OVER_LOCKED, SAVINGS_FIRST, savingsOrderIssue, sharedPersonalOverdraft } from './savingsOrderEngine';
import { addDaysYmd, daysBetween, dowLabel, isValidYmd } from './taipeiTime';
import type { WalletYear } from './walletEngine'; import { dischargeRoomIssue, type DischargeRoom } from './separationAndDischargeEngine';

export interface LeaveSegmentDraft {
  id: string; startDate: YMD; endDate: YMD; days: number; leaveType: LeaveType;
  ritualRelation?: RitualRelation; ritualTribe?: string; ritualCeremonyId?: string;
  eventDate?: YMD; eventRelation?: string; // 婚喪產假：事件日期、喪假親屬關係
  unset?: boolean; // 請假格子還沒選假別的空白段（送出前必須選完；leaveType 只是佔位）
  headHalf?: boolean; // 僅第 1 段：放假那天多請 0.5 日（提早半天出營）
}

export interface DailyPlannedLeaveItem {
  date: YMD; dow: string; tag: 'REGULAR' | LeaveType; leaveType: LeaveType | null; leaveLabel: string;
  holidayName?: string | null; regularHolidayKind?: RegularHolidayKind | null;
  days: number; hours?: number; timeRangeText?: string | null; deductsQuota: boolean;
}

export interface LeaveBalanceProjection {
  key: string; year: number; leaveType: LeaveType; leaveLabel: string; currentAvailable: number | null;
  deductDays: number; projectedRemaining: number | null; isAdvanceDebt: boolean; fractionalHoursNote?: string | null;
}

export interface SegmentedLeaveEvaluation {
  ok: boolean; errors: string[]; warnings: string[]; rangeStart: YMD; rangeEnd: YMD;
  totalDays: number; regularHolidayDays: number; deductedDays: number; overallStartAt: string; overallEndAt: string;
  cancelEarlyLeaveApplied: boolean; continuousAwayDays: number; requiresBattalionApproval: boolean; continuationFrom?: string | null;
  dailyItems: DailyPlannedLeaveItem[]; balanceSummaries: LeaveBalanceProjection[]; requestDrafts: NewLeaveRequestDraft[];
}

const CONFINEMENT_FORBIDDEN = new Set<LeaveType>(['COMFORT', 'COMPENSATORY', 'HONOR', 'ADVANCE', 'NIGHT_PASS', 'NIGHT_STAY']);
const roundHalf = (n: number) => Math.round(n * 2) / 2;

/** 依月曆已框選起訖日期建立單一假別或「混用假別分段」預設區間（免重填日期；週六、週日與國定假日自動列為例假） */
export function buildInitialSegmentsForRange(rangeStart: YMD, rangeEnd: YMD, primaryType: LeaveType, splitMixed: boolean): LeaveSegmentDraft[] {
  if (!isValidYmd(rangeStart) || !isValidYmd(rangeEnd) || rangeEnd < rangeStart) return [];
  const totalSpan = daysBetween(rangeStart, rangeEnd) + 1;
  if (!splitMixed) return [{ id: 'seg-1', startDate: rangeStart, endDate: rangeEnd, days: totalSpan, leaveType: primaryType }];
  const secondType: LeaveType = primaryType === 'COMPENSATORY' ? 'COMFORT' : 'COMPENSATORY';
  if (totalSpan === 1) {
    return [
      { id: 'seg-1', startDate: rangeStart, endDate: rangeStart, days: 0.5, leaveType: primaryType },
      { id: 'seg-2', startDate: rangeStart, endDate: rangeStart, days: 0.5, leaveType: secondType },
    ];
  }
  const allDates = Array.from({ length: totalSpan }, (_, i) => addDaysYmd(rangeStart, i));
  const nonRegIndices = allDates.map((d, idx) => (!isRegularHolidayYmd(d) ? idx : -1)).filter((idx) => idx >= 0);
  const splitAfterIdx = nonRegIndices.length >= 2
    ? Math.max(0, nonRegIndices[Math.ceil(nonRegIndices.length / 2)] - 1)
    : Math.ceil(totalSpan / 2) - 1;
  const firstDays = splitAfterIdx + 1;
  const firstEnd = addDaysYmd(rangeStart, firstDays - 1);
  return [
    { id: 'seg-1', startDate: rangeStart, endDate: firstEnd, days: firstDays, leaveType: primaryType },
    { id: 'seg-2', startDate: addDaysYmd(firstEnd, 1), endDate: rangeEnd, days: totalSpan - firstDays, leaveType: secondType },
  ];
}

export function evaluateSegmentedLeavePlan(input: {
  person: Personnel;
  rangeStart: YMD;
  rangeEnd: YMD;
  segments: readonly LeaveSegmentDraft[];
  reason: string;
  dutyDeputyId: string | null;
  dutyDeputyDisplayName: string | null;
  punishmentOffset: { enabled: boolean; deductLeaveType: OffsetDeductionLeaveType; reason: string } | null;
  ritualNotices: readonly RitualYearNotice[];
  punishments: readonly Punishment[];
  walletForYear: (year: number) => WalletYear | null;
  lockAdvanceLeave: boolean; dischargeRoom?: DischargeRoom | null;
  allSchedules: readonly WeeklyScheduleEntry[];
  allRecords: readonly LeaveRecord[];
  allRequests: readonly LeaveRequest[];
  publicRoster: readonly PublicRosterEntry[];
  publicCalendar: readonly PublicCalendarEntry[];
}): SegmentedLeaveEvaluation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const eff = resolveEffectiveProfile(input.person);
  const { rangeStart, rangeEnd, segments } = input;

  if (input.person.employmentStatus !== 'ACTIVE') errors.push('此人員目前已離職／離退封存，不可送出新假單');
  if (input.person.mustRefillBalancesOnReturn) errors.push('調回本連復歸人員須先重填攜入假數並經連長核定後，始得申請休假');
  if (!isValidYmd(rangeStart) || !isValidYmd(rangeEnd) || rangeEnd < rangeStart) errors.push('請先於月曆框選有效的請假日期');
  if (segments.length === 0) errors.push('請至少指定一段假別');
  if (input.reason.trim().length < 2) errors.push('請填寫請假事由（至少 2 字，所有假別都要填）'); // 不論假別一律必填

  let totalDays = 0;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg.leaveType === 'NIGHT_PASS' || seg.leaveType === 'NIGHT_STAY' || seg.leaveType === 'TRAINING_END') {
      errors.push(`第 ${i + 1} 段假別不可選用 ${LEAVE_TYPES[seg.leaveType].label}`);
    }
    if (genderLeaveIssue(eff.gender, seg.leaveType)) errors.push(`第 ${i + 1} 段：${genderLeaveIssue(eff.gender, seg.leaveType)}`);
    if (!isValidYmd(seg.startDate) || !isValidYmd(seg.endDate) || seg.endDate < seg.startDate) {
      errors.push(`第 ${i + 1} 段起訖日期格式錯誤`);
      continue;
    }
    if (seg.startDate < rangeStart || seg.endDate > rangeEnd) {
      errors.push(`第 ${i + 1} 段日期（${seg.startDate}～${seg.endDate}）超出月曆已選範圍（${rangeStart}～${rangeEnd}）`);
    }
    if (!Number.isFinite(seg.days) || seg.days < 0.5 || (seg.days * 2) % 1 !== 0) {
      errors.push(`第 ${i + 1} 段日數須為 0.5 的正倍數`);
    } else {
      const span = daysBetween(seg.startDate, seg.endDate) + 1;
      const allowPlusHalf = (i === segments.length - 1 ? 0.5 : 0) + (i === 0 && seg.headHalf ? 0.5 : 0);
      if (seg.days < span - 0.5 || seg.days > span + allowPlusHalf) {
        errors.push(`第 ${i + 1} 段所選 ${span} 天，日數須介於 ${Math.max(0.5, span - 0.5)}～${span + allowPlusHalf} 日`);
      }
    }
    if (i === 0 && isValidYmd(rangeStart) && seg.startDate !== rangeStart) errors.push(`第 1 段起日須從已選起日（${rangeStart}）開始`);
    if (i === segments.length - 1 && isValidYmd(rangeEnd) && seg.endDate !== rangeEnd) errors.push(`最後一段迄日須對齊已選迄日（${rangeEnd}）`);
    if (i > 0) {
      const prev = segments[i - 1];
      const nextDay = isValidYmd(prev.endDate) ? addDaysYmd(prev.endDate, 1) : '';
      const sameDayHalfSplit = seg.startDate === prev.endDate && prev.days % 1 === 0.5 && seg.days % 1 === 0.5;
      if (seg.startDate !== nextDay && !sameDayHalfSplit) {
        errors.push(`第 ${i} 段與第 ${i + 1} 段日期必須連續不重疊、不漏日（前段迄 ${prev.endDate}，下段起 ${seg.startDate}）`);
      }
    }
    totalDays = roundHalf(totalDays + (Number.isFinite(seg.days) ? seg.days : 0));
  }

  const hasActiveCancelEarly = input.punishments.some((p) => p.status === 'ACTIVE' && p.type === 'CANCEL_EARLY_LEAVE' && (p.remainingCount ?? 0) >= 1);
  const contFrom = isValidYmd(rangeStart) && totalDays >= 0.5 ? findContinuationStartAt({ personId: input.person.personId, startDate: rangeStart, allSchedules: input.allSchedules, allRequests: input.allRequests, allRecords: input.allRecords }) : null;
  if (contFrom) warnings.push(continuationNote(contFrom));
  const cancelEarlyLeaveApplied = hasActiveCancelEarly && totalDays >= 1 && !contFrom; // 續假不重新出營，不套取消提早假
  const restoredEarly = cancelEarlyLeaveApplied && Boolean(input.punishmentOffset?.enabled);
  const headHalf = Boolean(segments[0]?.headHalf);
  if (headHalf && cancelEarlyLeaveApplied) errors.push('取消提早假期間不能「放假多請半天」，請改用扣 0.5 日恢復提早假');
  const overallWin = isValidYmd(rangeStart) && isValidYmd(rangeEnd) && rangeEnd >= rangeStart && totalDays >= 0.5
    ? computeResidenceWindow({
        leaveStartDate: rangeStart, leaveEndDate: rangeEnd, scheduledDays: totalDays,
        residenceZone: eff.residenceZone, departIdentity: resolveDepartIdentity(eff), cancelEarlyLeaveApplied, restoredEarlyLeave: restoredEarly, headHalfDay: headHalf,
      })
    : null;
  const overallStartAt = overallWin ? (contFrom ?? overallWin.startAt) : '';
  // 續假只請半天（例：週末假週一 07:30 收，續到中午）：收假照「收假多請半天」時間，當天收
  const overallEndAt = contFrom && totalDays === 0.5 && overallWin ? `${rangeStart}T${RESIDENCE_TIME_SPECS[eff.residenceZone].tailHalfDayReturnTime}:00+08:00` : overallWin?.endAt ?? '';

  const resolvedOffset: PunishmentHalfDayOffset | null = cancelEarlyLeaveApplied && input.punishmentOffset?.enabled
    ? { targetPunishmentType: 'CANCEL_EARLY_LEAVE', deductLeaveType: input.punishmentOffset.deductLeaveType, days: 0.5, reason: input.punishmentOffset.reason.trim() }
    : null;
  if (resolvedOffset && resolvedOffset.deductLeaveType === 'ADVANCE') {
    if (input.lockAdvanceLeave) errors.push('已觸發退伍欠假還假警告，不可動用預假扣 0.5 日恢復提早假');
    if (resolvedOffset.reason.length < 2) errors.push('動用「預假」扣 0.5 日恢復提早假強制必填事由');
  }

  const authLim = (totalDays > 0 && isValidYmd(rangeStart) && isValidYmd(rangeEnd) && rangeEnd >= rangeStart)
    ? computeAuthorityLimit({
        personId: input.person.personId, startDate: rangeStart, endDate: rangeEnd, requestedDays: totalDays,
        schedules: input.allSchedules, records: input.allRecords, requests: input.allRequests,
      })
    : { continuousAwayDays: totalDays, requiresBattalionApproval: false };
  if (authLim.requiresBattalionApproval) {
    warnings.push(`🔴 實際連續離營總計達 ${authLim.continuousAwayDays} 日（≥ 7.0 日超過連長 6.5 日決行上限）：假參須建營部簽呈，並經連長「同意轉呈 ➔ 奉營長批示准假」兩段鎖核定`);
  }

  if (overallStartAt && overallEndAt) {
    errors.push(...checkOwnTimeOverlap({
      personId: input.person.personId, startAt: overallStartAt, endAt: overallEndAt, startDate: rangeStart, endDate: rangeEnd,
      allSchedules: input.allSchedules, allRequests: input.allRequests, allRecords: input.allRecords,
    }));
    errors.push(...checkDeputyBidirectionalConflict({
      personId: input.person.personId, dutyDeputyId: input.dutyDeputyId, startAt: overallStartAt, endAt: overallEndAt,
      allSchedules: input.allSchedules, allRequests: input.allRequests, publicRoster: input.publicRoster, publicCalendar: input.publicCalendar,
    }));
  }

  const demandMap = new Map<string, { year: number; leaveType: LeaveType; days: number }>();
  const addDemand = (year: number, lt: LeaveType, d: number) => {
    if (d <= 0) return;
    const key = `${year}_${lt}`;
    demandMap.set(key, { year, leaveType: lt, days: roundHalf((demandMap.get(key)?.days ?? 0) + d) });
  };

  const dailyItems: DailyPlannedLeaveItem[] = [];
  const regularCountedByDate = new Map<YMD, number>();
  const requestDrafts: NewLeaveRequestDraft[] = [];
  let regularHolidayDays = 0;
  let deductedDays = 0;

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!isValidYmd(seg.startDate) || !isValidYmd(seg.endDate) || seg.endDate < seg.startDate) continue;
    const segStartAt = i === 0
      ? overallStartAt
      : (seg.startDate === segments[i - 1].endDate ? `${seg.startDate}T12:00:00+08:00` : `${seg.startDate}T00:00:00+08:00`);
    const segEndAt = i === segments.length - 1
      ? overallEndAt
      : (segments[i + 1].startDate === seg.endDate ? `${seg.endDate}T12:00:00+08:00` : `${segments[i + 1].startDate}T00:00:00+08:00`);

    const span = daysBetween(seg.startDate, seg.endDate) + 1;
    let hitsConf = false;
    let segDeductDays = 0;
    const segNonHolDates: YMD[] = [];
    // 同日上午／下午拆段：本段起日若是前段迄日（下午起）、迄日若是下段起日（上午止），該日只算 0.5 日
    const startsHalf = i > 0 && seg.startDate === segments[i - 1].endDate;
    const endsHalf = i < segments.length - 1 && segments[i + 1].startDate === seg.endDate;
    const portions: number[] = Array.from({ length: span }, (_, k) => ((k === 0 && startsHalf) || (k === span - 1 && endsHalf) ? 0.5 : 1) + (i === 0 && k === 0 && seg.headHalf ? 0.5 : 0));
    portions[span - 1] = Math.max(0.5, roundHalf(portions[span - 1] + seg.days - portions.reduce((a, b) => a + b, 0)));

    for (let dIdx = 0; dIdx < span; dIdx += 1) {
      const ymd = addDaysYmd(seg.startDate, dIdx);
      if (isDateInConfinement(ymd, input.punishments)) hitsConf = true;
      const dayPortion = portions[dIdx];
      const regInfo = getRegularHolidayInfo(ymd);
      if (regInfo) {
        // 週六、週日或國定假日自動標為「例假」，計入放假總天數，不扣慰假、補假等額度（同日僅計 1 次）
        const alreadyReg = regularCountedByDate.get(ymd) ?? 0;
        const regPortion = Math.min(Math.max(0, roundHalf(1 - alreadyReg)), dayPortion);
        if (regPortion > 0) {
          regularHolidayDays = roundHalf(regularHolidayDays + regPortion);
          regularCountedByDate.set(ymd, roundHalf(alreadyReg + regPortion));
          const existingReg = dailyItems.find((it) => it.date === ymd && it.tag === 'REGULAR');
          if (existingReg) {
            existingReg.days = roundHalf(existingReg.days + regPortion);
          } else {
            dailyItems.push({
              date: ymd, dow: dowLabel(ymd), tag: 'REGULAR', leaveType: null,
              leaveLabel: '例假', holidayName: regInfo.nationalHoliday?.name ?? null,
              regularHolidayKind: regInfo.kind, days: regPortion, deductsQuota: false,
            });
          }
        }
        const extraTail = roundHalf(dayPortion - regPortion);
        if (extraTail > 0) {
          segDeductDays = roundHalf(segDeductDays + extraTail);
          segNonHolDates.push(ymd);
          dailyItems.push({
            date: ymd, dow: dowLabel(ymd), tag: seg.leaveType, leaveType: seg.leaveType,
            leaveLabel: LEAVE_TYPES[seg.leaveType].label, holidayName: null, days: extraTail, deductsQuota: true,
          });
        }
      } else {
        segDeductDays = roundHalf(segDeductDays + dayPortion);
        segNonHolDates.push(ymd);
        dailyItems.push({
          date: ymd, dow: dowLabel(ymd), tag: seg.leaveType, leaveType: seg.leaveType,
          leaveLabel: LEAVE_TYPES[seg.leaveType].label, holidayName: null, days: dayPortion, deductsQuota: true,
        });
      }
    }
    deductedDays = roundHalf(deductedDays + segDeductDays);
    if (hitsConf) {
      if (CONFINEMENT_FORBIDDEN.has(seg.leaveType)) errors.push(`所選日期涵蓋「🔴 禁足」管制期，嚴禁申請${LEAVE_TYPES[seg.leaveType].label}`);
      else {
        if (input.reason.trim().length < 2) errors.push('禁足期間急迫申請法定假必須詳填請假事由');
        warnings.push('⚠️ 申請日期涵蓋禁足管制期：核准後照扣該法定假，且當日計為「禁足未執行」');
      }
    }

    let ritualMeta: { relation: RitualRelation; tribe: string; name: string; noticeYear: number } | null = null;
    if (segDeductDays > 0) {
      if (seg.leaveType === 'ADVANCE' && input.lockAdvanceLeave) errors.push('已觸發「🚨 退伍欠假還假警告」，系統已自動鎖死新增預假權限');

      if (seg.leaveType === 'INDIGENOUS') {
        const rv = validateAndEnrichRitualAllocation({
          effProfile: eff,
          allocation: {
            leaveType: 'INDIGENOUS', days: segDeductDays, reason: input.reason,
            ritualRelation: seg.ritualRelation ?? 'SELF', ritualTribe: seg.ritualTribe ?? (eff.indigenousTribe ?? ''), ritualCeremonyId: seg.ritualCeremonyId ?? '',
          },
          allocatedDates: segNonHolDates,
          leaveStartDate: segNonHolDates[0] ?? seg.startDate,
          leaveEndDate: segNonHolDates[segNonHolDates.length - 1] ?? seg.endDate,
          storedNotices: input.ritualNotices,
        });
        if (!rv.enriched || rv.errors.length > 0) errors.push(...rv.errors);
        else ritualMeta = { relation: rv.enriched.ritualRelation ?? (seg.ritualRelation ?? 'SELF'), tribe: rv.enriched.ritualTribe ?? '', name: rv.enriched.ritualName ?? '', noticeYear: rv.noticeYear ?? Number(seg.startDate.slice(0, 4)) };
      }
    }
    if (isEventLeave(seg.leaveType)) { const ec = checkEventLeave({ ...seg, days: segDeductDays, serviceType: eff.serviceType }); errors.push(...ec.errors); warnings.push(...ec.warnings); }
    // 只有例假日但選了放假／收假多請半天（扣 0.5 日）可以送；完全沒扣才擋
    if (!segDeductDays) { errors.push(segments.length === 1 ? REST_ONLY : '第 ' + (i + 1) + ' 段全為例假，請併入相鄰的平日假段。'); continue; }
    const segYear = Number(seg.startDate.slice(0, 4));
    const quotaYear = seg.leaveType === 'INDIGENOUS' && ritualMeta ? ritualMeta.noticeYear : segYear;
    if (segDeductDays > 0) addDemand(quotaYear, seg.leaveType, segDeductDays);

    requestDrafts.push({
      personId: input.person.personId, personDisplayName: `${eff.rank} ${eff.name}`, department: eff.department, rankTier: eff.rankTier,
      year: segYear, leaveType: seg.leaveType, startDate: seg.startDate, endDate: seg.endDate, startAt: segStartAt, endAt: segEndAt,
      days: segDeductDays, fractionalHours: 0, reason: input.reason.trim(),
      dutyDeputyId: input.dutyDeputyId, dutyDeputyDisplayName: input.dutyDeputyDisplayName,
      cancelEarlyLeaveApplied: requestDrafts.length === 0 ? cancelEarlyLeaveApplied : false,
      confinementUnexecutedWarning: hitsConf && !CONFINEMENT_FORBIDDEN.has(seg.leaveType),
      punishmentOffset: requestDrafts.length === 0 ? resolvedOffset : null, trainingEndDate: null, eatenHolidayDays: 0,
      ritualRelation: ritualMeta?.relation ?? null, ritualTribe: ritualMeta?.tribe ?? null, ritualName: ritualMeta?.name ?? null, ritualNoticeYear: ritualMeta?.noticeYear ?? null,
      continuousAwayDays: authLim.continuousAwayDays, requiresBattalionApproval: authLim.requiresBattalionApproval,
      ...(isEventLeave(seg.leaveType) ? { eventDate: seg.eventDate ?? null, eventRelation: seg.leaveType === 'BEREAVEMENT' ? (seg.eventRelation ?? null) : null } : {}),
    });
  }
  if (resolvedOffset && isValidYmd(rangeStart)) addDemand(Number(rangeStart.slice(0, 4)), resolvedOffset.deductLeaveType, 0.5);

  for (const y of new Set([...demandMap.values()].map((d) => d.year))) { const sh = sharedPersonalOverdraft(new Map([...demandMap.values()].filter((d) => d.year === y).map((d) => [d.leaveType, d.days])), (t) => input.walletForYear(y)?.rows.find((r) => r.leaveType === t)?.remaining ?? null); if (sh) (input.lockAdvanceLeave ? errors : warnings).push(input.lockAdvanceLeave ? `${sh.split('；')[0]}；${OVER_LOCKED}` : sh); }
  const balanceSummaries: LeaveBalanceProjection[] = []; let newDebt = 0; let ownUsed = 0;
  for (const [key, item] of demandMap.entries()) {
    const w = input.walletForYear(item.year);
    const row = w?.rows.find((r) => r.leaveType === item.leaveType);
    const isAdv = item.leaveType === 'ADVANCE';
    const cur = isAdv || SAVINGS_FIRST.includes(item.leaveType) ? (row?.remaining ?? 0) : (row?.remaining ?? null);
    const proj = cur === null ? null : roundHalf(isAdv ? cur + item.days : cur - item.days); const over0 = isAdv ? item.days : cur === null ? 0 : Math.max(0, item.days - Math.max(0, cur)); newDebt += over0; if (SAVINGS_FIRST.includes(item.leaveType)) ownUsed += item.days - over0;
    balanceSummaries.push({ key, year: item.year, leaveType: item.leaveType, leaveLabel: LEAVE_TYPES[item.leaveType].label, currentAvailable: cur, deductDays: item.days, projectedRemaining: proj, isAdvanceDebt: isAdv });
    if (!isAdv && row?.insufficientProfile) {
      errors.push(`${LEAVE_TYPES[item.leaveType].label}基本資料未齊，暫無法計算可用額度`);
    } else if (!isAdv && cur !== null && item.days > cur + 1e-6) { const over = roundHalf(item.days - Math.max(0, cur)); const msg = `${LEAVE_TYPES[item.leaveType].label}剩餘額度不足（本次合計扣 ${item.days} 日，目前可用 ${Math.max(0, cur)} 日）`;
      if (input.lockAdvanceLeave) errors.push(`${msg}；${OVER_LOCKED}`); else warnings.push(`${msg}：超過的 ${over} 日自動改記預假（欠部隊，之後要還）`);
    }
  }

  const dischargeIssue = dischargeRoomIssue(input.dischargeRoom, { advanceDays: roundHalf(newDebt), savingsDays: roundHalf(ownUsed) }); if (dischargeIssue) errors.push(dischargeIssue);
  // 先用完慰假、補假、榮譽假，才能用預假或事假（以本次各段合計判斷；處罰扣 0.5 日恢復提早假也比照）
  const offsetYear = resolvedOffset && isValidYmd(rangeStart) ? Number(rangeStart.slice(0, 4)) : null;
  for (const y of new Set([...requestDrafts.map((d) => d.year), ...(offsetYear ? [offsetYear] : [])])) {
    const w = input.walletForYear(y);
    const allocs: { leaveType: LeaveType; days: number }[] = requestDrafts.filter((d) => d.year === y);
    if (resolvedOffset && offsetYear === y) allocs.push({ leaveType: resolvedOffset.deductLeaveType, days: 0.5 });
    const issue = savingsOrderIssue(allocs, (t) => w?.rows.find((r) => r.leaveType === t)?.remaining ?? null);
    if (issue) errors.push(issue);
  }

  return {
    ok: errors.length === 0 && requestDrafts.length > 0 && Boolean(overallStartAt && overallEndAt),
    errors: [...new Set(errors)], warnings: [...new Set(warnings)], rangeStart, rangeEnd, totalDays,
    regularHolidayDays, deductedDays, overallStartAt, overallEndAt,
    cancelEarlyLeaveApplied, continuousAwayDays: authLim.continuousAwayDays, requiresBattalionApproval: authLim.requiresBattalionApproval, continuationFrom: contFrom,
    dailyItems, balanceSummaries, requestDrafts,
  };
}
