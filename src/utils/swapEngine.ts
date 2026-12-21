import type {
  ManningRulesConfig, Personnel, PublicCalendarEntry, PublicRosterEntry,
  Punishment, SwapSchedulePatch, WeeklyScheduleEntry, YMD,
} from '../types/models';
import { resolveEffectiveProfile } from './effectiveProfileResolver';
import { computeResidenceWindow, resolveDepartIdentity } from './residenceTimeEngine';
import { addDaysYmd, daysBetween, formatShortIso, isWeekendYmd } from './taipeiTime';

/**
 * 同袍換班／換假檢核與雙方放收假鐘點重算引擎：
 * - 雙方皆為已核定公告（APPROVED / PUBLISHED）之排表項目（支援「休假 ⇄ 留守」換班或「甲梯休假 ⇄ 乙梯休假」換假）。
 * - 互換後各自依「本人已核定居住地」與「本人取消提早假管制狀態」自動重算離收假鐘點。
 * - 互換後不得撞各自禁足日、不得與各自其他排休時段重疊，並即時提示每日官／士／兵留守底線警示。
 * - 雙方確認後送假參初審、連長複審；核定前原排表、存摺與點名簿完全不變動。
 */
export interface ScheduleLikeSlot {
  id: string;
  weekStart: YMD;
  personId: string;
  personDisplayName: string;
  department: string;
  rankTier: PublicRosterEntry['rankTier'];
  mode: 'LEAVE' | 'STAYBEHIND';
  batchLabel: string;
  leaveStartDate: YMD | null;
  leaveEndDate: YMD | null;
  scheduledDays: number;
  staybehindDates: YMD[];
  staybehindReason?: string;
  startAt: string | null;
  endAt: string | null;
}

export function slotFromPublicCalendar(c: PublicCalendarEntry): ScheduleLikeSlot {
  return {
    id: c.entryId,
    weekStart: c.weekStart,
    personId: c.personId,
    personDisplayName: c.personDisplayName,
    department: c.department,
    rankTier: c.rankTier,
    mode: c.mode,
    batchLabel: c.batchLabel || (c.mode === 'STAYBEHIND' ? '在營留守' : '休假'),
    leaveStartDate: c.leaveStartDate,
    leaveEndDate: c.leaveEndDate,
    scheduledDays: c.scheduledDays,
    staybehindDates: c.staybehindDates ?? [],
    staybehindReason: '同袍換班留守',
    startAt: c.startAt,
    endAt: c.endAt,
  };
}

export function slotFromWeeklySchedule(s: WeeklyScheduleEntry): ScheduleLikeSlot {
  return {
    id: s.id,
    weekStart: s.weekStart,
    personId: s.personId,
    personDisplayName: s.personDisplayName,
    department: s.department,
    rankTier: s.rankTier,
    mode: s.mode,
    batchLabel: s.batchLabel ?? (s.mode === 'STAYBEHIND' ? '在營留守' : '休假'),
    leaveStartDate: s.leaveStartDate,
    leaveEndDate: s.leaveEndDate,
    scheduledDays: s.scheduledDays,
    staybehindDates: s.staybehindDates ?? [],
    staybehindReason: s.staybehindReason || '同袍換班留守',
    startAt: s.startAt,
    endAt: s.endAt,
  };
}

export function summarizeSlot(slot: ScheduleLikeSlot): string {
  if (slot.mode === 'STAYBEHIND') {
    const dates = slot.staybehindDates.length > 0 ? slot.staybehindDates.join('、') : `${slot.weekStart} 週`;
    return `在營留守（${dates}）`;
  }
  const clock = slot.startAt && slot.endAt
    ? `${formatShortIso(slot.startAt)} 放 ～ ${formatShortIso(slot.endAt)} 收`
    : `${slot.leaveStartDate} ～ ${slot.leaveEndDate}`;
  return `休假 ${slot.scheduledDays} 日（${clock}）`;
}

function countRegularDaysInRange(startDate: YMD, endDate: YMD, totalDays: number): { regular: number; nonRegular: number } {
  const span = daysBetween(startDate, endDate) + 1;
  let reg = 0;
  let rem = totalDays;
  for (let i = 0; i < span; i++) {
    const d = addDaysYmd(startDate, i);
    const slice = Math.min(1, rem);
    rem = Math.round((rem - slice) * 2) / 2;
    if (isWeekendYmd(d)) reg = Math.round((reg + slice) * 2) / 2;
  }
  return { regular: reg, nonRegular: Math.max(0, Math.round((totalDays - reg) * 2) / 2) };
}

export function hasConfinementOnRange(startDate: YMD, endDate: YMD, punishments: readonly Punishment[]): boolean {
  const span = daysBetween(startDate, endDate) + 1;
  for (let i = 0; i < span; i++) {
    const d = addDaysYmd(startDate, i);
    for (const p of punishments) {
      if (p.status !== 'ACTIVE' || p.type !== 'CONFINEMENT') continue;
      const rem = Math.max(0, (p.days ?? 0) - p.executedDays);
      if (rem > 0 && d >= p.startDate && d <= addDaysYmd(p.startDate, rem - 1)) return true;
    }
  }
  return false;
}

export function buildAdoptedPatch(
  ownScheduleId: string,
  incomingSlot: ScheduleLikeSlot,
  person: Personnel | null,
  fallbackZone: 'LOCAL_COUNTY' | 'NEARBY_COUNTY' | 'FAR_COUNTY',
  punishments: readonly Punishment[],
): SwapSchedulePatch {
  if (incomingSlot.mode === 'STAYBEHIND') {
    const stayDays = incomingSlot.staybehindDates.length > 0 ? incomingSlot.staybehindDates.length : 2;
    return {
      scheduleId: ownScheduleId,
      mode: 'STAYBEHIND',
      batchLabel: '在營留守（換班）',
      leaveStartDate: null,
      leaveEndDate: null,
      scheduledDays: 0,
      regularHolidayDays: 0,
      nonRegularDays: 0,
      staybehindDays: stayDays,
      staybehindDates: [...incomingSlot.staybehindDates],
      staybehindReason: incomingSlot.staybehindReason || '同袍換班留守',
      cancelEarlyLeaveApplied: false,
      startAt: null,
      endAt: null,
    };
  }

  const swapEff = person ? resolveEffectiveProfile(person) : null;
  const zone = swapEff ? swapEff.residenceZone : fallbackZone;
  const hasCancelEarly = punishments.some(
    (p) => p.status === 'ACTIVE' && p.type === 'CANCEL_EARLY_LEAVE' && (p.remainingCount ?? 0) >= 1,
  );
  const startD = incomingSlot.leaveStartDate!;
  const endD = incomingSlot.leaveEndDate!;
  const days = incomingSlot.scheduledDays;
  const cancelApplied = hasCancelEarly && days >= 1;
  const win = computeResidenceWindow({
    leaveStartDate: startD,
    leaveEndDate: endD,
    scheduledDays: days,
    residenceZone: zone,
    departIdentity: swapEff ? resolveDepartIdentity(swapEff) : null,
    cancelEarlyLeaveApplied: cancelApplied,
    restoredEarlyLeave: false,
  });
  const { regular, nonRegular } = countRegularDaysInRange(startD, endD, days);

  return {
    scheduleId: ownScheduleId,
    mode: 'LEAVE',
    batchLabel: `${incomingSlot.batchLabel || '休假'}（換假）`,
    leaveStartDate: startD,
    leaveEndDate: endD,
    scheduledDays: days,
    regularHolidayDays: regular,
    nonRegularDays: nonRegular,
    staybehindDays: 0,
    staybehindDates: [],
    staybehindReason: '',
    cancelEarlyLeaveApplied: cancelApplied,
    startAt: win.startAt,
    endAt: win.endAt,
  };
}

export interface BuildSwapDraftInput {
  requesterSlot: ScheduleLikeSlot;
  targetSlot: ScheduleLikeSlot;
  requesterPerson: Personnel | null;
  targetPerson: Personnel | null;
  requesterPunishments: readonly Punishment[];
  targetPunishments: readonly Punishment[];
  otherPublishedEntries: readonly PublicCalendarEntry[];
  publicRoster: readonly PublicRosterEntry[];
  manningRules?: ManningRulesConfig | null;
  reason: string;
}

export interface BuildSwapDraftResult {
  ok: boolean;
  errors: string[];
  manningWarning: string | null;
  requesterBeforeSummary: string;
  targetBeforeSummary: string;
  requesterAfterPatch: SwapSchedulePatch;
  targetAfterPatch: SwapSchedulePatch;
}

export function buildAndValidateSwapDraft(input: BuildSwapDraftInput): BuildSwapDraftResult {
  const errors: string[] = [];
  const { requesterSlot, targetSlot } = input;

  if (requesterSlot.personId === targetSlot.personId) {
    errors.push('換班／換假對象不可選擇本人');
  }
  if (input.reason.trim().length < 2) {
    errors.push('請填寫換班／換假事由（至少 2 字）');
  }
  if (requesterSlot.mode === 'STAYBEHIND' && targetSlot.mode === 'STAYBEHIND') {
    errors.push('雙方皆為在營留守，無須互換；請選擇「休假 ⇄ 留守」或「不同日期休假梯次」互換');
  }
  if (
    requesterSlot.mode === 'LEAVE'
    && targetSlot.mode === 'LEAVE'
    && requesterSlot.leaveStartDate === targetSlot.leaveStartDate
    && requesterSlot.leaveEndDate === targetSlot.leaveEndDate
  ) {
    errors.push('雙方休假起訖日期完全相同，無須換假');
  }

  const reqRoster = input.publicRoster.find((p) => p.personId === requesterSlot.personId && p.employmentStatus === 'ACTIVE');
  const tgtRoster = input.publicRoster.find((p) => p.personId === targetSlot.personId && p.employmentStatus === 'ACTIVE');
  if (!reqRoster || !tgtRoster) {
    errors.push('換班／換假雙方皆須為在職現員（ACTIVE）');
  }

  const requesterAfterPatch = buildAdoptedPatch(
    requesterSlot.id, targetSlot, input.requesterPerson, 'LOCAL_COUNTY', input.requesterPunishments,
  );
  const targetAfterPatch = buildAdoptedPatch(
    targetSlot.id, requesterSlot, input.targetPerson, 'LOCAL_COUNTY', input.targetPunishments,
  );

  // 禁足管制防呆
  if (requesterAfterPatch.mode === 'LEAVE' && requesterAfterPatch.leaveStartDate && requesterAfterPatch.leaveEndDate) {
    if (hasConfinementOnRange(requesterAfterPatch.leaveStartDate, requesterAfterPatch.leaveEndDate, input.requesterPunishments)) {
      errors.push(`${requesterSlot.personDisplayName} 於換入日期處於「🔴 禁足」管制期間，不可換入休假`);
    }
  }
  if (targetAfterPatch.mode === 'LEAVE' && targetAfterPatch.leaveStartDate && targetAfterPatch.leaveEndDate) {
    if (hasConfinementOnRange(targetAfterPatch.leaveStartDate, targetAfterPatch.leaveEndDate, input.targetPunishments)) {
      errors.push(`${targetSlot.personDisplayName} 於換入日期處於「🔴 禁足」管制期間，不可換入休假`);
    }
  }

  // 與雙方名下其他已公告排休重疊檢查
  const checkOverlap = (personId: string, name: string, excludeId: string, patch: SwapSchedulePatch) => {
    if (patch.mode !== 'LEAVE' || !patch.startAt || !patch.endAt) return;
    const hit = input.otherPublishedEntries.find(
      (c) => c.state === 'PUBLISHED' && c.personId === personId && c.entryId !== excludeId
        && c.mode === 'LEAVE' && c.startAt && c.endAt
        && Date.parse(patch.startAt!) < Date.parse(c.endAt) && Date.parse(c.startAt) < Date.parse(patch.endAt!),
    );
    if (hit) errors.push(`${name} 換入之時段與其名下另一筆已核定休假（${hit.leaveStartDate}～${hit.leaveEndDate}）重疊`);
  };
  checkOverlap(requesterSlot.personId, requesterSlot.personDisplayName, requesterSlot.id, requesterAfterPatch);
  checkOverlap(targetSlot.personId, targetSlot.personDisplayName, targetSlot.id, targetAfterPatch);

  let manningWarning: string | null = null;
  if (requesterSlot.rankTier !== targetSlot.rankTier && (requesterSlot.mode !== targetSlot.mode)) {
    manningWarning = `注意：雙方官士兵層級不同（${requesterSlot.personDisplayName} vs ${targetSlot.personDisplayName}），請假參與連長確認各級留守人數是否符合底線`;
  }

  return {
    ok: errors.length === 0,
    errors,
    manningWarning,
    requesterBeforeSummary: summarizeSlot(requesterSlot),
    targetBeforeSummary: summarizeSlot(targetSlot),
    requesterAfterPatch,
    targetAfterPatch,
  };
}
