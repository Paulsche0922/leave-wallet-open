import { onlyRestDays, REST_ONLY } from './leaveDateGuard';
import { genderLeaveIssue } from './genderLeaveRules';
import { LEAVE_TYPES } from '../constants/leaveTypes';
import type {
  LeaveRecord, LeaveRequest, LeaveType, OffsetDeductionLeaveType, Personnel,
  PublicCalendarEntry, PublicRosterEntry, Punishment, PunishmentHalfDayOffset,
  RitualRelation, RitualYearNotice, WeeklyScheduleEntry, YMD,
} from '../types/models';
import { computeAuthorityLimit } from './authorityLimitEngine';
import { resolveEffectiveProfile } from './effectiveProfileResolver';
import { validateAndEnrichRitualAllocation } from './indigenousRitualEngine';
import { classifyLeaveHours } from './leaveQuotaEngine';
import {
  addHoursToHm, checkDeputyBidirectionalConflict, checkOwnTimeOverlap,
  continuationNote, findContinuationStartAt, isDateInConfinement,
} from './overlapAndDeputyChecker';
import { computeResidenceWindow, resolveDepartIdentity } from './residenceTimeEngine';
import { addDaysYmd, daysBetween, isValidYmd } from './taipeiTime';
import { OVER_LOCKED, SAVINGS_FIRST, savingsOrderIssue } from './savingsOrderEngine';
import { computeTrainingEndLeave } from './trainingLeaveEngine';
import type { WalletYear } from './walletEngine';

export type LeaveDurationMode = 'DAYS' | 'HOURS' | 'TRAINING_END';

export interface ValidateLeaveRequestInput {
  person: Personnel;
  leaveType: LeaveType;
  durationMode: LeaveDurationMode;
  startDate: YMD;
  endDate: YMD;
  requestedDays: number;
  requestedHours: number;
  startTimeHm?: string;
  trainingEndDate?: YMD | null;
  reason: string;
  dutyDeputyId: string | null;
  punishmentOffset: {
    enabled: boolean;
    deductLeaveType: OffsetDeductionLeaveType;
    reason: string;
  } | null;
  ritualSelection?: {
    relation: RitualRelation;
    tribe: string;
    ceremonyId: string;
  } | null;
  ritualNotices?: readonly RitualYearNotice[];
  punishments: readonly Punishment[];
  wallet: WalletYear | null;
  lockAdvanceLeave: boolean;
  allSchedules: readonly WeeklyScheduleEntry[];
  allRecords: readonly LeaveRecord[];
  allRequests: readonly LeaveRequest[];
  publicRoster: readonly PublicRosterEntry[];
  publicCalendar?: readonly PublicCalendarEntry[];
  excludeRequestId?: string;
}

export interface ValidatedLeaveDraft {
  ok: boolean;
  errors: string[];
  warnings: string[];
  startDate: YMD;
  endDate: YMD;
  startAt: string;
  endAt: string;
  days: number;
  fractionalHours: number;
  cancelEarlyLeaveApplied: boolean;
  confinementUnexecutedWarning: boolean;
  punishmentOffset: PunishmentHalfDayOffset | null;
  trainingEndDate: YMD | null;
  eatenHolidayDays: number;
  continuousAwayDays: number;
  requiresBattalionApproval: boolean;
  ritualMeta: {
    relation: RitualRelation;
    tribe: string;
    name: string;
    noticeYear: number;
  } | null;
}

const CONFINEMENT_FORBIDDEN_TYPES = new Set<LeaveType>([
  'COMFORT', 'COMPENSATORY', 'HONOR', 'ADVANCE', 'NIGHT_PASS', 'NIGHT_STAY',
]);

export function validateAndBuildLeaveRequest(input: ValidateLeaveRequestInput): ValidatedLeaveDraft {
  const errors: string[] = [];
  const warnings: string[] = [];
  const eff = resolveEffectiveProfile(input.person);
  const genderIssue = genderLeaveIssue(eff.gender, input.leaveType);
  if (genderIssue) errors.push(genderIssue);

  if (input.person.employmentStatus !== 'ACTIVE') {
    errors.push('此人員目前已離職／離退封存，不可送出新假單');
  }
  if (input.person.mustRefillBalancesOnReturn) {
    errors.push('調回本連復歸人員須先重填攜入假數並經連長核定後，始得申請休假');
  }

  const isNightOut = input.leaveType === 'NIGHT_PASS' || input.leaveType === 'NIGHT_STAY';
  const hasActiveCancelEarly = input.punishments.some(
    (p) => p.status === 'ACTIVE' && p.type === 'CANCEL_EARLY_LEAVE' && (p.remainingCount ?? 0) >= 1,
  );

  let startDate = input.startDate;
  let endDate = input.endDate;
  let startAt = '';
  let endAt = '';
  let days = 0;
  let fractionalHours = 0;
  let trainingEndDate: YMD | null = null;
  let eatenHolidayDays = 0;
  let cancelEarlyLeaveApplied = false;
  let resolvedOffset: PunishmentHalfDayOffset | null = null;
  const rowOf = (lt: LeaveType) => input.wallet?.rows.find((r) => r.leaveType === lt);
  const remOf = (lt: LeaveType) => rowOf(lt)?.remaining ?? null;

  // 1. 決定起訖時段與日數／零碎時數（外散／外宿已改為依身分別預設實施，不再受理個人送單申請）
  if (isNightOut) {
    errors.push('外散／外宿免逐人送單申請，請至「今日外散／外宿」查看今日可否實施');
  } else if (input.leaveType === 'TRAINING_END' || input.durationMode === 'TRAINING_END') {
    const tr = computeTrainingEndLeave({
      trainingEndDate: input.trainingEndDate ?? '',
      grantedDays: input.requestedDays,
      residenceZone: eff.residenceZone,
      departIdentity: resolveDepartIdentity(eff),
      cancelEarlyLeaveApplied: hasActiveCancelEarly && input.requestedDays >= 1,
      restoredEarlyLeave: Boolean(input.punishmentOffset?.enabled),
    });
    if (!tr.ok || !tr.window) {
      errors.push(...tr.errors);
    } else {
      // 防偷假：結訓假天數一定要等於月曆圈選的天數（起日＝結訓隔日、迄日＝圈選最後一天）
      if (isValidYmd(input.endDate) && (tr.leaveStartDate !== input.startDate || tr.leaveEndDate !== input.endDate)) {
        errors.push(`結訓假天數要跟月曆圈選的日期一樣（圈選 ${input.startDate}～${input.endDate}）；請重新圈選日期`);
      }
      trainingEndDate = input.trainingEndDate!;
      startDate = tr.leaveStartDate;
      endDate = tr.leaveEndDate;
      days = tr.grantedDays;
      eatenHolidayDays = tr.eatenHolidayDays;
      startAt = tr.window.startAt;
      endAt = tr.window.endAt;
      cancelEarlyLeaveApplied = hasActiveCancelEarly && days >= 1;
      if (eatenHolidayDays > 0) warnings.push(tr.summaryText);
    }
  } else if (input.durationMode === 'HOURS') {
    if (!isValidYmd(startDate)) {
      errors.push('請選擇請假日期');
    } else {
      endDate = startDate;
      // 喪假按小時請：僅志願役（義務役須以日為單位）
      if (input.leaveType === 'BEREAVEMENT' && eff.serviceType === 'CONSCRIPT') errors.push('喪假按小時請只限志願役；義務役請改用整日請假');
      const br = classifyLeaveHours(input.requestedHours);
      if (!br.ok) errors.push(br.error!);
      else {
        days = br.days;
        fractionalHours = br.fractionalHours;
        const hm = /^\d{2}:\d{2}$/.test(input.startTimeHm ?? '') ? input.startTimeHm! : '08:00';
        const { endYmd, endHm } = addHoursToHm(startDate, hm, input.requestedHours);
        startAt = `${startDate}T${hm}:00+08:00`;
        endAt = `${endYmd}T${endHm}:00+08:00`;
      }
    }
  } else if (!isValidYmd(startDate) || !isValidYmd(endDate)) {
    errors.push('請填寫有效的請假起訖日期');
  } else if (endDate < startDate) {
    errors.push('請假迄日不可早於起日');
  } else if (!Number.isFinite(input.requestedDays) || input.requestedDays < 0.5 || (input.requestedDays * 2) % 1 !== 0) {
    errors.push('請假日數須為 0.5 的正倍數');
  } else {
    const span = daysBetween(startDate, endDate) + 1;
    if (input.requestedDays < span - 0.5 || input.requestedDays > span + 0.5) {
      errors.push(`所選日期共 ${span} 天，請假日數須為 ${Math.max(0.5, span - 0.5)}～${span + 0.5} 日之間`);
    } else {
      days = input.requestedDays;
      const contFrom = days >= 1 ? findContinuationStartAt({ personId: input.person.personId, startDate, allSchedules: input.allSchedules, allRequests: input.allRequests, allRecords: input.allRecords }) : null;
      if (contFrom) warnings.push(continuationNote(contFrom));
      cancelEarlyLeaveApplied = hasActiveCancelEarly && days >= 1 && !contFrom; // 續假不重新出營
      const win = computeResidenceWindow({
        leaveStartDate: startDate,
        leaveEndDate: endDate,
        scheduledDays: days,
        residenceZone: eff.residenceZone, departIdentity: resolveDepartIdentity(eff),
        cancelEarlyLeaveApplied,
        restoredEarlyLeave: cancelEarlyLeaveApplied && Boolean(input.punishmentOffset?.enabled),
      });
      startAt = contFrom ?? win.startAt;
      endAt = win.endAt;
    }
  }

  if (!isNightOut && cancelEarlyLeaveApplied && input.punishmentOffset?.enabled) {
    resolvedOffset = {
      targetPunishmentType: 'CANCEL_EARLY_LEAVE',
      deductLeaveType: input.punishmentOffset.deductLeaveType,
      days: 0.5,
      reason: input.punishmentOffset.reason.trim(),
    };
  }

  if (!isNightOut && onlyRestDays(startDate, endDate)) errors.push(REST_ONLY);

  // 2. 禁足管制檢核
  let hitsConfinement = false;
  if (isValidYmd(startDate) && isValidYmd(endDate) && endDate >= startDate) {
    const span = daysBetween(startDate, endDate) + 1;
    for (let i = 0; i < span; i++) {
      if (isDateInConfinement(addDaysYmd(startDate, i), input.punishments)) { hitsConfinement = true; break; }
    }
  }
  let confinementUnexecutedWarning = false;
  if (hitsConfinement) {
    if (CONFINEMENT_FORBIDDEN_TYPES.has(input.leaveType)) {
      errors.push(`該時段處於「🔴 禁足」管制期間，嚴禁申請${LEAVE_TYPES[input.leaveType].label}或拿自己的假抵銷禁足`);
    } else {
      confinementUnexecutedWarning = true;
      if (input.reason.trim().length < 2) errors.push('禁足期間急迫申請法定假必須詳填請假事由');
      warnings.push('⚠️ 申請日期涵蓋禁足管制期：核准後照扣該法定假，且當日計為「禁足未執行」（不折抵禁足天數）');
    }
  }

  // 3. 預假必填事由、退伍欠假鎖預假、事假順位鎖與額度檢核
  if (input.leaveType === 'ADVANCE') {
    if (input.lockAdvanceLeave) errors.push('已觸發「🚨 退伍欠假還假警告」，系統已自動鎖死新增預假權限');
    if (input.reason.trim().length < 2) errors.push('申請預假（欠部隊假）強制必填具體事由');
  }
  // 使用者自己送的請假單：不論假別，一律必填事由（外散宿除外）
  if (!isNightOut && input.leaveType !== 'ADVANCE' && input.reason.trim().length < 2) errors.push('請填寫請假事由（至少 2 字，所有假別都要填）');

  // 先用完慰假、補假、榮譽假，才能用預假或事假（按小時請假不限順序：各假別各自一池，額度不夠的時數由批次自動改記預假）
  if (input.wallet && input.durationMode !== 'HOURS') {
    // 處罰扣 0.5 日（恢復提早假／換取外散宿）也比照：先用完慰假、補假、榮譽假才能動用預假
    const offsetAlloc = resolvedOffset ? [{ leaveType: resolvedOffset.deductLeaveType, days: 0.5 }] : [];
    const issue = savingsOrderIssue([{ leaveType: input.leaveType, days }, ...offsetAlloc], (t) => remOf(t));
    if (issue) errors.push(issue);
  }

  if (resolvedOffset) {
    if (resolvedOffset.deductLeaveType === 'ADVANCE') {
      if (input.lockAdvanceLeave) errors.push('已觸發退伍欠假還假警告，不可動用預假扣 0.5 日恢復提早假或換取外散宿');
      if (resolvedOffset.reason.length < 2) errors.push('動用「預假」扣 0.5 日恢復福利強制必填事由');
    } else {
      const extraSame = (!isNightOut && input.leaveType === resolvedOffset.deductLeaveType) ? days : 0;
      const offsetRow = rowOf(resolvedOffset.deductLeaveType);
      const rem = remOf(resolvedOffset.deductLeaveType);
      if (offsetRow?.insufficientProfile) {
        errors.push(`${LEAVE_TYPES[resolvedOffset.deductLeaveType].label}基本資料未齊，暫無法計算可用額度`);
      } else if (rem !== null && rem < 0.5 + extraSame) {
        errors.push(`${LEAVE_TYPES[resolvedOffset.deductLeaveType].label}剩餘額度不足以扣除處罰恢復福利之 0.5 日（剩餘 ${rem} 日）`);
      }
    }
  }

  if (!isNightOut && days > 0 && input.wallet && input.leaveType !== 'ADVANCE') {
    const targetRow = rowOf(input.leaveType);
    const rem = remOf(input.leaveType) ?? (SAVINGS_FIRST.includes(input.leaveType) ? 0 : null); // 慰/補/榮沒有期初＝0 日
    if (targetRow?.insufficientProfile) errors.push(`${LEAVE_TYPES[input.leaveType].label}基本資料未齊，暫無法計算可用額度`);
    else if (rem !== null && days > rem) {
      const msg = `${LEAVE_TYPES[input.leaveType].label}剩餘額度不足（欲申請 ${days} 日，目前剩餘 ${Math.max(0, rem)} 日）`;
      if (input.lockAdvanceLeave) errors.push(`${msg}；${OVER_LOCKED}`); else warnings.push(`${msg}：超過的 ${Math.round((days - Math.max(0, rem)) * 2) / 2} 日自動改記預假（欠部隊，之後要還）`);
    }
  }

  // 4. 歲時祭儀假驗證
  let ritualMeta: ValidatedLeaveDraft['ritualMeta'] = null;
  if (input.leaveType === 'INDIGENOUS') {
    if (!input.ritualSelection) {
      errors.push('申請歲時祭儀假須選擇適用親屬別（本人／父母／配偶）、族別與原民會公告祭儀');
    } else if (isValidYmd(startDate) && isValidYmd(endDate)) {
      const rv = validateAndEnrichRitualAllocation({
        effProfile: eff,
        allocation: {
          leaveType: 'INDIGENOUS',
          days: Math.max(0.5, days),
          reason: input.reason,
          ritualRelation: input.ritualSelection.relation,
          ritualTribe: input.ritualSelection.tribe,
          ritualCeremonyId: input.ritualSelection.ceremonyId,
        },
        allocatedDates: [startDate, endDate],
        leaveStartDate: startDate,
        leaveEndDate: endDate,
        storedNotices: input.ritualNotices ?? [],
      });
      if (!rv.enriched || rv.errors.length > 0) {
        errors.push(...rv.errors);
      } else {
        ritualMeta = {
          relation: rv.enriched.ritualRelation ?? input.ritualSelection.relation,
          tribe: rv.enriched.ritualTribe ?? input.ritualSelection.tribe,
          name: rv.enriched.ritualName ?? '',
          noticeYear: rv.noticeYear ?? Number(startDate.slice(0, 4)),
        };
      }
    }
  }

  // 5. 時間重疊（含排表休假、請假、留守）與職務代理人雙向防撞期
  errors.push(...checkOwnTimeOverlap({
    personId: input.person.personId, startAt, endAt, startDate, endDate, excludeRequestId: input.excludeRequestId,
    allSchedules: input.allSchedules, allRequests: input.allRequests, allRecords: input.allRecords,
  }));
  if (!isNightOut) {
    errors.push(...checkDeputyBidirectionalConflict({
      personId: input.person.personId, dutyDeputyId: input.dutyDeputyId, startAt, endAt,
      excludeRequestId: input.excludeRequestId, allSchedules: input.allSchedules, allRequests: input.allRequests,
      publicRoster: input.publicRoster, publicCalendar: input.publicCalendar ?? [],
    }));
  }

  // 6. 連續離營天數與 >= 7.0 日營長批示兩段鎖
  // 零碎時數當天回營，不串連續離營
  const authLim = (!isNightOut && days > 0 && input.durationMode !== 'HOURS' && isValidYmd(startDate) && isValidYmd(endDate))
    ? computeAuthorityLimit({
        personId: input.person.personId, startDate, endDate, requestedDays: days,
        excludeRequestId: input.excludeRequestId, schedules: input.allSchedules,
        records: input.allRecords, requests: input.allRequests,
      })
    : { continuousAwayDays: days, requiresBattalionApproval: false };

  if (authLim.requiresBattalionApproval) {
    warnings.push(`🔴 實際連續離營總計達 ${authLim.continuousAwayDays} 日（≥ 7.0 日超過連長 6.5 日決行上限）：假參須建營部簽呈，並經連長「同意轉呈 ➔ 奉營長批示准假」兩段鎖核定`);
  }

  return {
    ok: errors.length === 0, errors, warnings, startDate, endDate, startAt, endAt, days, fractionalHours,
    cancelEarlyLeaveApplied, confinementUnexecutedWarning, punishmentOffset: resolvedOffset,
    trainingEndDate, eatenHolidayDays, continuousAwayDays: authLim.continuousAwayDays,
    requiresBattalionApproval: authLim.requiresBattalionApproval, ritualMeta,
  };
}
