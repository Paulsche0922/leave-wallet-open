import type {
  EarlyLeaveRestore, LeaveAllocation, LeaveType,
  Personnel, Punishment, RitualYearNotice, WeeklyScheduleEntry, WeeklyScheduleMode, YMD,
} from '../types/models';
import { LEAVE_TYPES } from '../constants/leaveTypes';
import { addDaysYmd, daysBetween, isValidYmd, startOfWeekMonday } from './taipeiTime';
import { computeResidenceWindow, resolveDepartIdentity } from './residenceTimeEngine';
import { resolveEffectiveProfile } from './effectiveProfileResolver';
import { summarizePunishments } from './punishmentEngine';
import type { WalletYear } from './walletEngine';
import {
  allocateScheduleToDays,
} from './dailyLeaveAllocator';
import { validateAndEnrichRitualAllocation } from './indigenousRitualEngine';
import { SAVINGS_FIRST, savingsOrderIssue } from './savingsOrderEngine';

export const STAYBEHIND_PRESETS = ['假日留守', '戰備留守', '警衛班', '值星勤務', '禁足管制', '留守還預假', '專案任務'] as const;

export const ALLOCATABLE_LEAVE_TYPES: LeaveType[] = [
  'COMFORT', 'COMPENSATORY', 'HONOR', 'ADVANCE', 'PERSONAL', 'FAMILY_CARE',
  'MENTAL_HEALTH', 'SICK', 'INDIGENOUS', 'OFFICIAL', 'MARRIAGE', 'BEREAVEMENT',
];

export const RESTORE_EARLY_TYPES: EarlyLeaveRestore['leaveType'][] = ['COMPENSATORY', 'COMFORT', 'HONOR', 'ADVANCE'];

export const weeklyScheduleId = (weekStart: YMD, personId: string): string => `${startOfWeekMonday(weekStart)}_${personId}`;

export interface ScheduleDraftInput {
  weekStart: YMD;
  person: Personnel;
  punishments: readonly Punishment[];
  mode: WeeklyScheduleMode;
  leaveStartDate: YMD | null;
  leaveEndDate: YMD | null;
  scheduledDays: number;
  regularHolidayDays: number;
  staybehindDays: number;
  staybehindReason: string;
  dutyDeputyId?: string | null;
  taskNote?: string;
  today: YMD;
}

export function buildWeeklyScheduleDraft(input: ScheduleDraftInput, existing?: WeeklyScheduleEntry | null): { entry: WeeklyScheduleEntry | null; errors: string[] } {
  const errors: string[] = [];
  if (!isValidYmd(input.weekStart)) return { entry: null, errors: ['週起始日格式錯誤'] };
  const weekMon = startOfWeekMonday(input.weekStart);
  const eff = resolveEffectiveProfile(input.person);
  const pun = summarizePunishments(input.punishments, input.today);
  const confinementApplied = pun.unexecutedConfinementDays > 0;
  const cancelEarly = pun.remainingCancelEarlyLeaveCount > 0;

  const baseEntry = {
    id: weeklyScheduleId(weekMon, input.person.personId),
    weekStart: weekMon,
    personId: input.person.personId,
    personDisplayName: `${eff.rank} ${eff.name}`,
    department: eff.department,
    rankTier: eff.rankTier,
    confinementApplied,
    restoreEarlyLeave: null,
    allocations: [],
    dutyDeputyId: input.dutyDeputyId ?? null,
    taskNote: (input.taskNote ?? '').trim(),
    rejectionReason: null,
    reviewedByHrUid: null,
    approvedByUid: null,
    approvalMode: null,
    isCommanderDirectOverride: false,
    revision: (existing?.revision ?? 0) + 1,
  };

  if (input.mode === 'STAYBEHIND') {
    if (input.staybehindDays < 0 || (input.staybehindDays * 2) % 1 !== 0) errors.push('留守天數須為 0.5 的倍數');
    if (!input.staybehindReason.trim()) errors.push('在營留守須標註留守原因');
    if (errors.length) return { entry: null, errors };
    const reason = input.staybehindReason.trim();
    return {
      errors: [],
      entry: {
        ...baseEntry,
        year: Number(weekMon.slice(0, 4)),
        mode: 'STAYBEHIND',
        leaveStartDate: null,
        leaveEndDate: null,
        scheduledDays: 0,
        regularHolidayDays: 0,
        nonRegularDays: 0,
        staybehindDays: input.staybehindDays,
        staybehindReason: confinementApplied && !reason.includes('禁足') ? `禁足管制（${reason}）` : reason,
        cancelEarlyLeaveApplied: false,
        startAt: null,
        endAt: null,
        status: 'PENDING_HR',
      },
    };
  }

  if (!input.leaveStartDate || !input.leaveEndDate || !isValidYmd(input.leaveStartDate) || !isValidYmd(input.leaveEndDate)) {
    return { entry: null, errors: ['排休須填寫合法休假起訖日期'] };
  }
  if (daysBetween(input.leaveStartDate, input.leaveEndDate) < 0) errors.push('休假迄日不可早於起日');
  if (input.scheduledDays <= 0 || (input.scheduledDays * 2) % 1 !== 0) errors.push('排休總天數須為 0.5 的正倍數');
  if (input.regularHolidayDays < 0 || (input.regularHolidayDays * 2) % 1 !== 0) errors.push('例假天數須為 0.5 的倍數');
  if (input.regularHolidayDays > input.scheduledDays) errors.push('例假天數不可大於排休總天數');
  if (confinementApplied && input.regularHolidayDays > 0) {
    errors.push('該員尚有未執行禁足，例假日須強制留守（不可排一般例假，急迫法定假須另報事由扣個人假）');
  }
  if (input.staybehindDays > 0 && !input.staybehindReason.trim()) errors.push('有假日留守天數時須標註留守原因');
  if (errors.length) return { entry: null, errors };

  const nonRegularDays = Math.round((input.scheduledDays - input.regularHolidayDays) * 2) / 2;
  const win = computeResidenceWindow({
    leaveStartDate: input.leaveStartDate,
    leaveEndDate: input.leaveEndDate,
    scheduledDays: input.scheduledDays,
    residenceZone: eff.residenceZone, departIdentity: resolveDepartIdentity(eff),
    cancelEarlyLeaveApplied: cancelEarly,
    restoredEarlyLeave: false,
  });

  return {
    errors: [],
    entry: {
      ...baseEntry,
      year: Number(input.leaveStartDate.slice(0, 4)),
      mode: 'LEAVE',
      leaveStartDate: input.leaveStartDate,
      leaveEndDate: input.leaveEndDate,
      scheduledDays: input.scheduledDays,
      regularHolidayDays: input.regularHolidayDays,
      nonRegularDays,
      staybehindDays: input.staybehindDays,
      staybehindReason: input.staybehindReason.trim(),
      cancelEarlyLeaveApplied: cancelEarly,
      startAt: win.startAt,
      endAt: win.endAt,
      status: nonRegularDays > 0 ? 'AWAITING_REPORT' : 'PENDING_HR',
    },
  };
}

export interface ReportValidationContext {
  entry: WeeklyScheduleEntry;
  person: Personnel;
  allocations: readonly LeaveAllocation[];
  restoreEarlyLeave: EarlyLeaveRestore | null;
  wallet: WalletYear | null;
  /** 支援跨年歲時祭儀假依「公告年度」查詢各該年度之存摺餘額 */
  walletForYear?: ((year: number) => WalletYear | null) | null;
  ritualNotices?: readonly RitualYearNotice[];
  lockAdvanceLeave: boolean;
}

const FORBIDDEN_DURING_CONFINEMENT: ReadonlySet<LeaveType> = new Set(['COMPENSATORY', 'COMFORT', 'HONOR', 'ADVANCE']);
const QUOTA_CHECKED_TYPES: ReadonlySet<LeaveType> = new Set(['COMFORT', 'COMPENSATORY', 'HONOR', 'PERSONAL', 'INDIGENOUS']);

/** 弟兄回報核銷假別與 0.5 日恢復提早假檢核（總帳守恆防洗假、額度防超支、退伍欠假鎖預假） */
export function validateAndApplyLeaveReport(ctx: ReportValidationContext): { updated: WeeklyScheduleEntry | null; errors: string[] } {
  const { entry, allocations, restoreEarlyLeave } = ctx;
  const errors: string[] = [];
  if (entry.mode !== 'LEAVE' || !entry.leaveStartDate || !entry.leaveEndDate) {
    return { updated: null, errors: ['本週為在營留守，無須回報休假假別'] };
  }

  let sum = 0;
  const demandByType = new Map<LeaveType, number>();
  for (const a of allocations) {
    if (!LEAVE_TYPES[a.leaveType]?.isDayLeave) errors.push(`${LEAVE_TYPES[a.leaveType]?.label ?? a.leaveType} 不可用於日數核銷`);
    if (!Number.isFinite(a.days) || a.days <= 0 || (a.days * 2) % 1 !== 0) errors.push('每筆核銷天數須為 0.5 的正倍數');
    if (entry.confinementApplied) {
      if (FORBIDDEN_DURING_CONFINEMENT.has(a.leaveType)) errors.push(`禁足期間嚴禁以${LEAVE_TYPES[a.leaveType].label}抵銷`);
      else if (a.reason.trim().length < 2) errors.push(`禁足期間急迫請${LEAVE_TYPES[a.leaveType].label}必填事由`);
    }
    if (a.leaveType === 'ADVANCE') {
      if (ctx.lockAdvanceLeave) errors.push('已觸發退伍還假警告，預假申請已鎖定');
    }
    sum += a.days;
    demandByType.set(a.leaveType, (demandByType.get(a.leaveType) ?? 0) + a.days);
  }
  // 慰假、補假、榮譽假免事由；其他假別（事假、預假、病假、公假、婚喪、歲時祭儀…）都要填事由
  const needReason = [...new Set(allocations.filter((a) => !SAVINGS_FIRST.includes(a.leaveType) && a.reason.trim().length < 2).map((a) => LEAVE_TYPES[a.leaveType]?.label ?? a.leaveType))];
  if (needReason.length) errors.push(`${needReason.join('、')}須填寫事由（慰假、補假、榮譽假免填）`);

  // 扣 0.5 日恢復提早假也比照：先用完慰假、補假、榮譽假才能動用預假
  const orderIssue = savingsOrderIssue(restoreEarlyLeave ? [...allocations, restoreEarlyLeave] : allocations, (t) => ctx.wallet?.rows.find((r) => r.leaveType === t)?.remaining ?? null);
  if (orderIssue) errors.push(orderIssue);
  if (Math.abs(sum - entry.nonRegularDays) > 1e-6) {
    errors.push(`核銷假別總天數（${sum} 日）須嚴格等於非例假天數（${entry.nonRegularDays} 日），防止洗假或漏報`);
  }

  if (restoreEarlyLeave) {
    if (!entry.cancelEarlyLeaveApplied) errors.push('本週未受取消提早假處罰，無須扣抵 0.5 日');
    if (entry.scheduledDays < 1) errors.push('整日假始可扣 0.5 日恢復提早假');
    if (restoreEarlyLeave.days !== 0.5) errors.push('恢復提早假固定扣 0.5 日，禁止零碎時數');
    if (!RESTORE_EARLY_TYPES.includes(restoreEarlyLeave.leaveType)) errors.push('恢復提早假僅限使用補假、慰假、榮譽假或預假');
    if (restoreEarlyLeave.leaveType === 'ADVANCE') {
      if (ctx.lockAdvanceLeave) errors.push('已觸發退伍還假警告，不可動用預假恢復提早假');
      if (restoreEarlyLeave.reason.trim().length < 2) errors.push('動用預假恢復提早假必填事由');
    }
    demandByType.set(restoreEarlyLeave.leaveType, (demandByType.get(restoreEarlyLeave.leaveType) ?? 0) + 0.5);
  }

  const eff = resolveEffectiveProfile(ctx.person);
  const walletLookup = (yr: number): WalletYear | null => {
    if (ctx.walletForYear) return ctx.walletForYear(yr);
    if (ctx.wallet && ctx.wallet.year === yr) return ctx.wallet;
    return ctx.wallet;
  };

  // 先試算逐日分配，以便針對歲時祭儀假精確核對其實際休假日期是否落在原民會公告祭儀期間內
  const provisionalDaily = allocateScheduleToDays({
    ...entry,
    allocations: [...allocations],
  });
  const indigenousDates = provisionalDaily.filter((d) => d.tag === 'INDIGENOUS').map((d) => d.date);

  const normalizedAllocations: LeaveAllocation[] = [];
  const ritualDemandByNoticeYear = new Map<number, number>();

  for (const a of allocations) {
    if (a.leaveType === 'INDIGENOUS') {
      const rit = validateAndEnrichRitualAllocation({
        effProfile: eff,
        allocation: a,
        allocatedDates: indigenousDates,
        leaveStartDate: entry.leaveStartDate,
        leaveEndDate: entry.leaveEndDate,
        storedNotices: ctx.ritualNotices ?? [],
        walletForYear: ctx.wallet || ctx.walletForYear ? walletLookup : null,
      });
      if (rit.errors.length || !rit.enriched || rit.noticeYear === null) {
        errors.push(...rit.errors);
        normalizedAllocations.push({ ...a, reason: a.reason.trim() });
      } else {
        normalizedAllocations.push(rit.enriched);
        ritualDemandByNoticeYear.set(rit.noticeYear, (ritualDemandByNoticeYear.get(rit.noticeYear) ?? 0) + a.days);
      }
    } else {
      normalizedAllocations.push({ leaveType: a.leaveType, days: a.days, reason: a.reason.trim() });
    }
  }

  // 同次申報若有多筆同公告年度之歲時祭儀假，合併檢查該公告年度 3 日上限
  if (ctx.wallet || ctx.walletForYear) {
    for (const [ny, totalNeed] of ritualDemandByNoticeYear.entries()) {
      const w = walletLookup(ny);
      const avail = w?.rows.find((r) => r.leaveType === 'INDIGENOUS')?.remaining;
      if (avail !== null && avail !== undefined && totalNeed > avail + 1e-6) {
        const dupMsg = `${ny} 公告年度歲時祭儀假合計申請 ${totalNeed} 日超過可用餘額 ${avail} 日`;
        if (!errors.some((e) => e.includes('歲時祭儀假剩餘額度不足'))) errors.push(dupMsg);
      }
    }
  }

  if (ctx.wallet || ctx.walletForYear) {
    for (const [lt, need] of demandByType.entries()) {
      if (lt === 'INDIGENOUS') continue; // 已於上方依公告年度精準檢核
      if (!eff.isApproved && ['COMFORT', 'COMPENSATORY', 'HONOR'].includes(lt) && need > 0) {
        errors.push(`基本資料尚未經連長核定，保底${LEAVE_TYPES[lt].label}可用額度為 0 日`);
        continue;
      }
      if (!QUOTA_CHECKED_TYPES.has(lt)) continue;
      const baseWallet = ctx.wallet ?? (ctx.walletForYear ? ctx.walletForYear(entry.year) : null);
      const row = baseWallet?.rows.find((r) => r.leaveType === lt);
      const avail = row?.remaining;
      // 額度不夠的日數存摺會自動改記預假；只有退伍欠假警告鎖住預假時才擋
      if (ctx.lockAdvanceLeave && avail !== null && avail !== undefined && need > avail + 1e-6) {
        errors.push(`${LEAVE_TYPES[lt].label}可用餘額不足（需 ${need} 日，目前可用 ${avail} 日）；已觸發退伍欠假警告，超過的不能改記預假`);
      }
    }
  }

  if (errors.length) return { updated: null, errors };
  const win = computeResidenceWindow({
    leaveStartDate: entry.leaveStartDate,
    leaveEndDate: entry.leaveEndDate,
    scheduledDays: entry.scheduledDays, headHalfDay: entry.headHalfDay,
    residenceZone: eff.residenceZone, departIdentity: resolveDepartIdentity(eff),
    cancelEarlyLeaveApplied: entry.cancelEarlyLeaveApplied,
    restoredEarlyLeave: restoreEarlyLeave !== null,
  });

  return {
    errors: [],
    updated: {
      ...entry,
      allocations: normalizedAllocations,
      restoreEarlyLeave: restoreEarlyLeave ? { leaveType: restoreEarlyLeave.leaveType, days: 0.5, reason: restoreEarlyLeave.reason.trim() } : null,
      startAt: win.startAt,
      endAt: win.endAt,
      status: 'PENDING_HR',
      rejectionReason: null,
      reviewedByHrUid: null,
      approvedByUid: null,
      approvalMode: null,
      isCommanderDirectOverride: false,
    },
  };
}

export { buildYearMonthlySummaries, type MonthCardSummary } from './yearMonthlySummary';

export function dateInRange(d: YMD, start: YMD | null, end: YMD | null): boolean {
  if (!start || !end) return false;
  return daysBetween(start, d) >= 0 && daysBetween(d, end) >= 0;
}

export function expandDates(start: YMD, end: YMD): YMD[] {
  const n = daysBetween(start, end);
  if (n < 0) return [];
  return Array.from({ length: n + 1 }, (_, i) => addDaysYmd(start, i));
}
