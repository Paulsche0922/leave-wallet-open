import { doc, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import type {
  AccountRole, LeaveRecord, Personnel, PublicRosterEntry, Punishment, SwapRequest, WeeklyScheduleEntry,
} from '../types/models';
import { coverScheduleId, isCoverSwap } from '../utils/swapCoverEngine';
import { nowIsoTaipei, startOfWeekMonday } from '../utils/taipeiTime';
import { C } from './collections';
import { publicCalendarDocData } from './leaveApprovalService';
import type { RollcallLeaveSyncDoc } from './rollcallSyncContract';
import { applyPatchToSchedule, refinePatchWithAuthoritativeProfile, writeSwapSync } from './swapApplyHelpers';
import { swapDocData } from './swapService';
import { weeklyScheduleDocData } from './weeklyScheduleService';
import { emitActivityNotice } from './activityNoticeService';

/**
 * 連長核定「單向代班」：
 * 1. 申請人的留守單改為那幾天例假放假（不扣假）
 * 2. 代班同袍新增一張已核定留守單（CAL_SB_SW_{換班單 id}）
 * 3. 公開行事曆兩筆、點名簿單向同步（另一批寫入，避免超過規則運算上限）
 * 排留守屬假參／連長權限，代理管理者不能核定代班。
 */
export async function approveCoverSwapFinal(
  db: Firestore,
  opts: {
    swap: SwapRequest;
    requesterSchedule: WeeklyScheduleEntry;
    requesterPerson: Personnel | null;
    targetPerson: Personnel | null;
    targetRoster: PublicRosterEntry | null;
    allPunishments: readonly Punishment[];
    existingRecords: readonly LeaveRecord[];
    syncMap: ReadonlyMap<string, RollcallLeaveSyncDoc>;
    actor: { uid: string; role: AccountRole };
    nowIso?: string;
  },
): Promise<void> {
  const { swap, actor, requesterSchedule: rs } = opts;
  if (!isCoverSwap(swap)) throw new Error('這張不是代班單');
  if (swap.status !== 'PENDING_COMMANDER' || !swap.counterpartyConfirmedByUid || !(swap.reviewedByHrUid || swap.requesterConfirmed === true)) {
    throw new Error('代班須先經雙方確認並送出，才能由連長核定');
  }
  if (actor.role !== 'commander') throw new Error('代班會新增留守單，只有連長能核定（代理管理者沒有排留守權限）');
  const dates = [...swap.targetAfterPatch.staybehindDates].sort();
  const had = [...(rs.staybehindDates ?? [])].sort();
  if (rs.status !== 'APPROVED' || rs.mode !== 'STAYBEHIND' || (had.length > 0 && had.join() !== dates.join())) {
    throw new Error('申請人的留守單已經變動，請退回請他重新申請');
  }
  if (rs.confinementApplied) throw new Error('這張是禁足留守，必須本人留守，不能代班');
  if ((rs.staybehindConflicts ?? []).length > 0) {
    throw new Error('這張留守單有改到其他排休日，請假參直接調整排表，不走代班');
  }
  const tgt = opts.targetPerson;
  const roster = opts.targetRoster;
  if (!tgt && !roster) throw new Error('找不到代班同袍的名冊資料');

  const nowIso = opts.nowIso ?? nowIsoTaipei();
  const reqPatch = refinePatchWithAuthoritativeProfile(swap.requesterAfterPatch, opts.requesterPerson, opts.allPunishments);
  const nextSwap: SwapRequest = {
    ...swap, requesterAfterPatch: reqPatch, status: 'APPROVED', approvedByUid: actor.uid,
    approvalMode: 'COMMANDER', approvedAt: nowIso, rejectionReason: null, revision: swap.revision + 1,
  };
  const nextReq: WeeklyScheduleEntry = {
    ...applyPatchToSchedule(rs, reqPatch, actor.uid, 'COMMANDER', nowIso),
    staybehindConflicts: undefined, staybehindConflictDecisions: undefined,
  };
  const weekStart = startOfWeekMonday(dates[0]);
  const newStay: WeeklyScheduleEntry = {
    id: coverScheduleId(swap.id),
    weekStart,
    year: Number(dates[0].slice(0, 4)),
    personId: swap.targetPersonId,
    personDisplayName: swap.targetDisplayName,
    department: roster?.department ?? swap.targetDepartment,
    rankTier: roster?.rankTier ?? (tgt!.approvedProfile ?? tgt!.submittedProfile).rankTier,
    mode: 'STAYBEHIND',
    batchLabel: swap.targetAfterPatch.batchLabel,
    leaveStartDate: null,
    leaveEndDate: null,
    scheduledDays: 0,
    regularHolidayDays: 0,
    nonRegularDays: 0,
    staybehindDays: dates.length,
    staybehindDates: dates,
    staybehindConflicts: [],
    staybehindConflictDecisions: {},
    staybehindReason: swap.targetAfterPatch.staybehindReason,
    confinementApplied: false,
    cancelEarlyLeaveApplied: false,
    restoreEarlyLeave: null,
    allocations: [],
    startAt: null,
    endAt: null,
    dutyDeputyId: null,
    taskNote: `換班代留守（換班單 ${swap.id}）`.slice(0, 200),
    status: 'APPROVED',
    rejectionReason: null,
    reviewedByHrUid: swap.reviewedByHrUid,
    approvedByUid: actor.uid,
    approvalMode: 'COMMANDER',
    isCommanderDirectOverride: false,
    publishedAt: nowIso,
    revision: 1,
  };

  const b = writeBatch(db);
  b.set(doc(db, C.swapRequests, swap.id), swapDocData(nextSwap, actor.uid));
  b.set(doc(db, C.weeklySchedules, nextReq.id), weeklyScheduleDocData(nextReq, actor.uid));
  b.set(doc(db, C.weeklySchedules, newStay.id), weeklyScheduleDocData(newStay, actor.uid));
  b.set(doc(db, C.publicCalendar, nextReq.id), publicCalendarDocData(nextReq, nowIso, 'PUBLISHED', actor.uid));
  b.set(doc(db, C.publicCalendar, newStay.id), publicCalendarDocData(newStay, nowIso, 'PUBLISHED', actor.uid));
  await b.commit();

  const side = writeBatch(db);
  for (const r of opts.existingRecords) {
    if (r.status === 'APPROVED' && r.sourceScheduleId === rs.id) {
      side.update(doc(db, C.leaveRecords, r.id), { status: 'CANCELLED', revision: r.revision + 1, updatedBy: actor.uid, updatedAt: serverTimestamp() });
    }
  }
  writeSwapSync(side, db, nextReq, opts.requesterPerson, opts.syncMap, nowIso);
  try {
    await side.commit();
  } catch {
    throw new Error('代班已核定，但點名簿同步沒寫成功，請重新整理後通知假參');
  }
  await emitActivityNotice(db, {
    personId: swap.requesterPersonId, personDisplayName: `${swap.requesterDisplayName}／${swap.targetDisplayName}`,
    category: 'APPROVE', title: '代班已核定',
    detail: `${swap.targetDisplayName} 代 ${swap.requesterDisplayName} 留守｜假表已更新`, actorUid: actor.uid,
  });
}
