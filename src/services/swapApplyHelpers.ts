import { doc, type Firestore, type WriteBatch } from 'firebase/firestore';
import type { ApprovalMode, LeaveRecord, Personnel, Punishment, SwapSchedulePatch, WeeklyScheduleEntry } from '../types/models';
import { resolveEffectiveProfile } from '../utils/effectiveProfileResolver';
import { computeResidenceWindow, resolveDepartIdentity } from '../utils/residenceTimeEngine';
import { C } from './collections';
import { scheduleSyncId } from './leaveApprovalService';
import { assertSyncDocSafe, decideSync, type RollcallLeaveSyncDoc } from './rollcallSyncContract';

/** 換班／換假／代班核定共用：依本人核定居住地重算鐘點、套用排表內容、寫點名簿單向同步 */
export function refinePatchWithAuthoritativeProfile(
  patch: SwapSchedulePatch,
  person: Personnel | null,
  punishments: readonly Punishment[],
): SwapSchedulePatch {
  if (patch.mode === 'STAYBEHIND' || !patch.leaveStartDate || !patch.leaveEndDate || !person) {
    return patch;
  }
  const eff = resolveEffectiveProfile(person);
  const hasCancelEarly = punishments.some(
    (p) => p.personId === person.personId && p.status === 'ACTIVE' && p.type === 'CANCEL_EARLY_LEAVE' && (p.remainingCount ?? 0) >= 1,
  );
  const cancelApplied = hasCancelEarly && patch.scheduledDays >= 1;
  const win = computeResidenceWindow({
    leaveStartDate: patch.leaveStartDate,
    leaveEndDate: patch.leaveEndDate,
    scheduledDays: patch.scheduledDays,
    residenceZone: eff.residenceZone, departIdentity: resolveDepartIdentity(eff),
    cancelEarlyLeaveApplied: cancelApplied,
    restoredEarlyLeave: false,
  });
  return {
    ...patch,
    cancelEarlyLeaveApplied: cancelApplied,
    startAt: win.startAt,
    endAt: win.endAt,
  };
}

export function applyPatchToSchedule(
  base: WeeklyScheduleEntry,
  patch: SwapSchedulePatch,
  actorUid: string,
  approvalMode: ApprovalMode,
  nowIso: string,
): WeeklyScheduleEntry {
  return {
    ...base,
    year: patch.leaveStartDate ? Number(patch.leaveStartDate.slice(0, 4)) : base.year,
    mode: patch.mode,
    batchLabel: patch.batchLabel,
    leaveStartDate: patch.leaveStartDate,
    leaveEndDate: patch.leaveEndDate,
    scheduledDays: patch.scheduledDays,
    regularHolidayDays: patch.regularHolidayDays,
    nonRegularDays: patch.nonRegularDays,
    staybehindDays: patch.staybehindDays,
    staybehindDates: patch.staybehindDates,
    staybehindReason: patch.staybehindReason,
    confinementApplied: false,
    cancelEarlyLeaveApplied: patch.cancelEarlyLeaveApplied,
    restoreEarlyLeave: null,
    allocations: [],
    startAt: patch.startAt,
    endAt: patch.endAt,
    status: 'APPROVED',
    rejectionReason: null,
    approvedByUid: actorUid,
    approvalMode,
    isCommanderDirectOverride: false,
    publishedAt: nowIso,
    revision: base.revision + 1,
  };
}

export function writeSwapSync(
  b: WriteBatch,
  db: Firestore,
  sched: WeeklyScheduleEntry,
  person: Personnel | null,
  syncMap: ReadonlyMap<string, RollcallLeaveSyncDoc>,
  nowIso: string,
): void {
  if (!person || person.employmentStatus !== 'ACTIVE' || !person.rollcallPersonId) return;
  const syncId = scheduleSyncId(sched.id);
  const prevSync = syncMap.get(syncId) ?? null;
  const synthetic: LeaveRecord = sched.mode === 'LEAVE' && sched.startAt && sched.endAt
    ? {
        id: syncId,
        personId: sched.personId,
        year: sched.year,
        leaveType: 'COMFORT',
        startAt: sched.startAt,
        endAt: sched.endAt,
        days: sched.scheduledDays,
        status: 'APPROVED',
        revision: sched.revision,
      }
    : {
        id: syncId,
        personId: sched.personId,
        year: sched.year,
        leaveType: 'COMFORT',
        startAt: prevSync?.startAt ?? `${sched.weekStart}T08:00:00+08:00`,
        endAt: prevSync?.endAt ?? `${sched.weekStart}T18:00:00+08:00`,
        days: 0,
        status: 'CANCELLED',
        revision: sched.revision,
      };
  const dec = decideSync(synthetic, person.rollcallPersonId, prevSync, nowIso);
  if (dec.action === 'UPSERT' && dec.doc) {
    const docWithNotice: RollcallLeaveSyncDoc = dec.doc.state === 'ACTIVE' && !prevSync
      ? dec.doc
      : { ...dec.doc, notice: '換班／換假經雙方確認及連長核定更新，請人工確認點名（已完成的點名不受影響）' };
    assertSyncDocSafe(docWithNotice as unknown as Record<string, unknown>);
    b.set(doc(db, C.rollcallSync, syncId), docWithNotice);
  }
}
