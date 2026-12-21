import { collection, doc, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import type {
  AccountRole, ApprovalMode, LeaveRecord, Personnel, Punishment, SwapRequest,
  WeeklyScheduleEntry,
} from '../types/models';
import { nowIsoTaipei } from '../utils/taipeiTime';
import { C } from './collections';
import { publicCalendarDocData } from './leaveApprovalService';
import type { RollcallLeaveSyncDoc } from './rollcallSyncContract';
import { applyPatchToSchedule, refinePatchWithAuthoritativeProfile, writeSwapSync } from './swapApplyHelpers';
import { weeklyScheduleDocData } from './weeklyScheduleService';
import { emitActivityNotice } from './activityNoticeService';

export function swapDocData(swap: SwapRequest, actorUid: string) {
  const { id: _ignore, ...rest } = swap;
  return {
    ...rest,
    requesterConfirmed: swap.requesterConfirmed !== false,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  };
}

/** 步驟 1：甲方發起換班／換假申請（進入 AWAITING_COUNTERPARTY 待乙方本人確認；原假表完全不變動） */
export async function createSwapRequest(
  db: Firestore,
  draft: Omit<
    SwapRequest,
    | 'id'
    | 'status'
    | 'counterpartyConfirmedByUid'
    | 'counterpartyConfirmedAt'
    | 'reviewedByHrUid'
    | 'approvedByUid'
    | 'approvalMode'
    | 'approvedAt'
    | 'rejectionReason'
    | 'revision'
  >,
  actorUid: string,
  customId?: string,
): Promise<string> {
  const ref = customId ? doc(db, C.swapRequests, customId) : doc(collection(db, C.swapRequests));
  const full: SwapRequest = {
    ...draft,
    id: ref.id,
    status: 'AWAITING_COUNTERPARTY',
    requesterConfirmed: true,
    counterpartyConfirmedByUid: null,
    counterpartyConfirmedAt: null,
    reviewedByHrUid: null,
    approvedByUid: null,
    approvalMode: null,
    approvedAt: null,
    rejectionReason: null,
    revision: 1,
  };
  const b = writeBatch(db);
  b.set(ref, swapDocData(full, actorUid));
  await b.commit();
  return ref.id;
}

/** 步驟 2：乙方同袍本人確認（仍在交易中，雙方都確認後由任一方送連長核定）或婉拒（DECLINED_BY_COUNTERPARTY） */
export async function respondToSwapRequest(
  db: Firestore,
  swap: SwapRequest,
  opts: {
    accept: boolean;
    reason?: string;
    actorUid: string;
    actorPersonId: string;
    nowIso?: string;
  },
): Promise<void> {
  if (swap.status !== 'AWAITING_COUNTERPARTY') {
    throw new Error('此換班／換假申請目前非「待對方確認」狀態');
  }
  if (opts.actorPersonId !== swap.targetPersonId) {
    throw new Error('僅被邀請換班／換假之乙方本人可執行確認同意或婉拒');
  }
  const nowIso = opts.nowIso ?? nowIsoTaipei();
  const next: SwapRequest = opts.accept
    ? {
        ...swap,
        status: 'AWAITING_COUNTERPARTY',
        counterpartyConfirmedByUid: opts.actorUid,
        counterpartyConfirmedAt: nowIso,
        rejectionReason: null,
        revision: swap.revision + 1,
      }
    : {
        ...swap,
        status: 'DECLINED_BY_COUNTERPARTY',
        rejectionReason: (opts.reason?.trim() || '對方同袍婉拒換班／換假'),
        revision: swap.revision + 1,
      };
  const b = writeBatch(db);
  b.set(doc(db, C.swapRequests, swap.id), swapDocData(next, opts.actorUid));
  await b.commit();
}

/** 甲方於核定前撤回換班／換假申請 */
export async function cancelSwapRequest(
  db: Firestore,
  swap: SwapRequest,
  actorUid: string,
): Promise<void> {
  if (swap.status === 'APPROVED') {
    throw new Error('已核定生效之換班／換假不可自行撤回');
  }
  const next: SwapRequest = {
    ...swap,
    status: 'CANCELLED',
    revision: swap.revision + 1,
  };
  const b = writeBatch(db);
  b.set(doc(db, C.swapRequests, swap.id), swapDocData(next, actorUid));
  await b.commit();
}

/** 步驟 3：雙方確認後由假參（或副管理者／管理者／連長）初審通過送連長複審，或一鍵剔退 */
export async function reviewSwapRequestHr(
  db: Firestore,
  swap: SwapRequest,
  opts: { pass: boolean; reason?: string; actorUid: string },
): Promise<void> {
  if (swap.status !== 'PENDING_HR' || !swap.counterpartyConfirmedByUid) {
    throw new Error('換班／換假須先經甲乙雙方確認同意後，始得進入假參初審');
  }
  if (!opts.pass && (opts.reason ?? '').trim().length < 2) {
    throw new Error('剔退換班／換假須填寫退件理由（至少 2 字）');
  }
  const next: SwapRequest = opts.pass
    ? {
        ...swap,
        status: 'PENDING_COMMANDER',
        reviewedByHrUid: opts.actorUid,
        rejectionReason: null,
        revision: swap.revision + 1,
      }
    : {
        ...swap,
        status: 'REJECTED_BY_HR',
        reviewedByHrUid: opts.actorUid,
        rejectionReason: opts.reason!.trim(),
        revision: swap.revision + 1,
      };
  const b = writeBatch(db);
  b.set(doc(db, C.swapRequests, swap.id), swapDocData(next, opts.actorUid));
  await b.commit();
  await emitActivityNotice(db, {
    personId: swap.requesterPersonId, personDisplayName: `${swap.requesterDisplayName}／${swap.targetDisplayName}`,
    category: 'CHANGE', title: opts.pass ? '換班／代班初審通過' : '換班／代班被剔退',
    detail: opts.pass ? '已送連長複審' : `理由：${opts.reason!.trim()}`, actorUid: opts.actorUid,
  });
}

/**
 * 步驟 4：連長（或開放代理之管理者）複審核定換班／換假 —— 核定才更新！
 * 同一個原子 Batch 同步更新：
 * 1. lw_swap_requests -> APPROVED
 * 2. 甲、乙雙方 lw_weekly_schedules（各自依核定居住地與管制狀態重算放收假鐘點）
 * 3. 甲、乙雙方 lw_public_calendar 公開遮罩行事曆
 * 4. 若原排表曾產生非例假扣假紀錄，標記取消以待新日期重新核銷
 * 5. 甲、乙雙方 rollcall_leave_sync 點名簿單向同步（附人工確認提示，不覆蓋點名簿人工紀錄）
 */
export async function approveSwapRequestFinal(
  db: Firestore,
  opts: {
    swap: SwapRequest;
    requesterSchedule: WeeklyScheduleEntry;
    targetSchedule: WeeklyScheduleEntry;
    requesterPerson: Personnel | null;
    targetPerson: Personnel | null;
    allPunishments: readonly Punishment[];
    existingRecords: readonly LeaveRecord[];
    syncMap: ReadonlyMap<string, RollcallLeaveSyncDoc>;
    actor: { uid: string; role: AccountRole };
    commanderDelegating: boolean;
    nowIso?: string;
  },
): Promise<void> {
  const { swap, actor } = opts;
  if (!swap.counterpartyConfirmedByUid) {
    throw new Error('換班／換假尚未經乙方同袍本人確認同意，不可核定');
  }
  if (swap.status !== 'PENDING_COMMANDER' || !(swap.reviewedByHrUid || swap.requesterConfirmed === true)) {
    throw new Error('換班／換假須先經雙方確認並送出後，始得由連長核定');
  }
  if (actor.role !== 'commander' && !(actor.role === 'manager' && opts.commanderDelegating)) {
    throw new Error('僅連長（或開放代理時之管理者）具備換班／換假最終核定權');
  }

  const approvalMode: ApprovalMode = actor.role === 'commander' ? 'COMMANDER' : 'DELEGATE_MANAGER';
  const nowIso = opts.nowIso ?? nowIsoTaipei();

  const reqPatch = refinePatchWithAuthoritativeProfile(swap.requesterAfterPatch, opts.requesterPerson, opts.allPunishments);
  const tgtPatch = refinePatchWithAuthoritativeProfile(swap.targetAfterPatch, opts.targetPerson, opts.allPunishments);

  const nextSwap: SwapRequest = {
    ...swap,
    requesterAfterPatch: reqPatch,
    targetAfterPatch: tgtPatch,
    status: 'APPROVED',
    approvedByUid: actor.uid,
    approvalMode,
    approvedAt: nowIso,
    rejectionReason: null,
    revision: swap.revision + 1,
  };

  const nextReqSched = applyPatchToSchedule(opts.requesterSchedule, reqPatch, actor.uid, approvalMode, nowIso);
  const nextTgtSched = applyPatchToSchedule(opts.targetSchedule, tgtPatch, actor.uid, approvalMode, nowIso);

  const b = writeBatch(db);
  b.set(doc(db, C.swapRequests, swap.id), swapDocData(nextSwap, actor.uid));
  b.set(doc(db, C.weeklySchedules, nextReqSched.id), weeklyScheduleDocData(nextReqSched, actor.uid));
  b.set(doc(db, C.weeklySchedules, nextTgtSched.id), weeklyScheduleDocData(nextTgtSched, actor.uid));
  b.set(doc(db, C.publicCalendar, nextReqSched.id), publicCalendarDocData(nextReqSched, nowIso, 'PUBLISHED', actor.uid));
  b.set(doc(db, C.publicCalendar, nextTgtSched.id), publicCalendarDocData(nextTgtSched, nowIso, 'PUBLISHED', actor.uid));

  // 若雙方原排表曾關聯舊非例假正式假單，先標記 CANCELLED 避免重複扣帳
  for (const r of opts.existingRecords) {
    if (
      r.status === 'APPROVED'
      && (r.sourceScheduleId === nextReqSched.id || r.sourceScheduleId === nextTgtSched.id)
    ) {
      b.update(doc(db, C.leaveRecords, r.id), {
        status: 'CANCELLED',
        revision: r.revision + 1,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    }
  }

  // 更新雙方點名簿單向同步
  writeSwapSync(b, db, nextReqSched, opts.requesterPerson, opts.syncMap, nowIso);
  writeSwapSync(b, db, nextTgtSched, opts.targetPerson, opts.syncMap, nowIso);

  await b.commit();
  await emitActivityNotice(db, {
    personId: swap.requesterPersonId, personDisplayName: `${swap.requesterDisplayName}／${swap.targetDisplayName}`,
    category: 'APPROVE', title: '換班／換假已核定',
    detail: `${swap.requesterDisplayName} ↔ ${swap.targetDisplayName}｜假表與點名同步已更新`, actorUid: actor.uid,
  });
}
