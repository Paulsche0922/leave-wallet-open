import { doc, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { C } from './collections';
import type {
  AccountRole, ApprovalMode, LeaveRecord, Personnel, Punishment, WeeklyScheduleEntry,
} from '../types/models';
import {
  assertSyncDocSafe, decideSync, type RollcallLeaveSyncDoc,
} from './rollcallSyncContract';
import { nowIsoTaipei } from '../utils/taipeiTime';
import { toPublicCalendarEntry } from '../utils/unitCalendarEngine';
import { applyConflictDecisions } from '../utils/staybehindCreditEngine';
import type { StaybehindConflictDecision } from '../types/models';
import { weeklyScheduleDocData } from './weeklyScheduleService';
import { assertScheduleNotRestOnly } from '../utils/leaveDateGuard';
import { writeScheduleLeaveRecords } from './scheduleRecordWriter';
import { applyStaybehindCancellations } from './staybehindCancelService';
import { emitActivityNotice, fmtMd, fmtRangeMd } from './activityNoticeService';

const schedWhen = (e: WeeklyScheduleEntry) => (e.mode === 'STAYBEHIND'
  ? (e.staybehindDates?.length ? e.staybehindDates.map(fmtMd).join('、') : `${fmtMd(e.weekStart)} 週`)
  : fmtRangeMd(e.leaveStartDate, e.leaveEndDate));

export const scheduleSyncId = (scheduleId: string): string => `WS_${scheduleId}`;

export function publicCalendarDocData(
  entry: WeeklyScheduleEntry,
  publishedAtIso: string,
  state: 'PUBLISHED' | 'CANCELLED',
  actorUid: string,
) {
  return {
    ...toPublicCalendarEntry(entry, publishedAtIso, state),
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  };
}

/** 假參／副管理者／管理者／連長初審通過 → 送連長（或代理管理者）複審 */
export async function passInitialReview(
  db: Firestore,
  entry: WeeklyScheduleEntry,
  actorUid: string,
): Promise<void> {
  assertScheduleNotRestOnly(entry);
  const isCalendarSlot = entry.id.startsWith('CAL_');
  if (!isCalendarSlot && entry.nonRegularDays > 0 && entry.allocations.length === 0) {
    throw new Error('尚有非例假天數未回報核銷假別，無法通過初審');
  }
  const b = writeBatch(db);
  const next: WeeklyScheduleEntry = {
    ...entry,
    status: 'PENDING_COMMANDER',
    reviewedByHrUid: actorUid,
    rejectionReason: null,
  };
  b.set(doc(db, C.weeklySchedules, entry.id), weeklyScheduleDocData(next, actorUid));
  await b.commit();
}

/**
 * 假參／副管理者／管理者／連長一鍵剔退（退回補正，必填理由）。
 * 若該單先前曾核准並推送至點名簿同步集合，同步將正式假單取消並更新 rollcall_leave_sync 為 CANCELLED（附人工確認提示）。
 */
export async function rejectWeeklySchedule(
  db: Firestore,
  opts: {
    entry: WeeklyScheduleEntry;
    reason: string;
    actorUid: string;
    person: Personnel | null;
    existingRecords?: readonly LeaveRecord[];
    existingSync?: RollcallLeaveSyncDoc | null;
    nowIso?: string;
  },
): Promise<void> {
  const reason = opts.reason.trim();
  if (reason.length < 2) throw new Error('請填寫退件理由（至少 2 字）');
  const b = writeBatch(db);
  const next: WeeklyScheduleEntry = {
    ...opts.entry,
    status: 'REJECTED_BY_HR',
    rejectionReason: reason,
    approvedByUid: null,
    approvalMode: null,
    isCommanderDirectOverride: false,
    revision: opts.entry.revision + 1,
  };
  b.set(doc(db, C.weeklySchedules, opts.entry.id), weeklyScheduleDocData(next, opts.actorUid));

  const nowIso = opts.nowIso ?? nowIsoTaipei();
  if (opts.entry.status === 'APPROVED' || opts.entry.publishedAt) {
    b.set(
      doc(db, C.publicCalendar, opts.entry.id),
      publicCalendarDocData(next, opts.entry.publishedAt ?? nowIso, 'CANCELLED', opts.actorUid),
    );
  }

  const bSide = writeBatch(db); // 假單與點名簿另一批，避免超過規則運算上限
  const linked = (opts.existingRecords ?? []).filter((r) => r.sourceScheduleId === opts.entry.id && r.status === 'APPROVED');
  for (const r of linked) {
    bSide.update(doc(db, C.leaveRecords, r.id), {
      status: 'REJECTED_BY_HR',
      revision: r.revision + 1,
      updatedBy: opts.actorUid,
      updatedAt: serverTimestamp(),
    });
  }

  if (opts.existingSync && opts.person?.rollcallPersonId) {
    const syncId = scheduleSyncId(opts.entry.id);
    const decision = decideSync(
      {
        id: syncId,
        personId: opts.entry.personId,
        year: opts.entry.year,
        leaveType: 'COMFORT',
        startAt: opts.entry.startAt ?? opts.existingSync.startAt,
        endAt: opts.entry.endAt ?? opts.existingSync.endAt,
        days: opts.entry.scheduledDays,
        status: 'REJECTED_BY_HR',
        revision: next.revision,
      },
      opts.person.rollcallPersonId,
      opts.existingSync,
      opts.nowIso ?? nowIsoTaipei(),
    );
    if (decision.action === 'UPSERT' && decision.doc) {
      assertSyncDocSafe(decision.doc as unknown as Record<string, unknown>);
      bSide.set(doc(db, C.rollcallSync, syncId), decision.doc);
    }
  }

  await b.commit();
  await bSide.commit();
  await emitActivityNotice(db, {
    personId: opts.entry.personId, personDisplayName: opts.entry.personDisplayName, category: 'CHANGE',
    title: `${opts.entry.mode === 'STAYBEHIND' ? '留守' : '排休'}被剔退 ${schedWhen(opts.entry)}`,
    detail: `理由：${reason}`, actorUid: opts.actorUid,
  });
}

export interface FinalApproveOptions {
  entry: WeeklyScheduleEntry;
  actor: { uid: string; role: AccountRole };
  commanderDelegating: boolean;
  /** 連長越級直批（免待假參初審） */
  directOverride?: boolean;
  person: Personnel | null;
  existingRecords: readonly LeaveRecord[];
  existingPunishments: readonly Punishment[];
  existingSync: RollcallLeaveSyncDoc | null;
  nowIso?: string;
  /** 排留守遇排休衝突時，連長逐筆決定（key = 日期）：保留休假或改為留守 */
  staybehindDecisions?: Readonly<Record<string, StaybehindConflictDecision>>;
  /** 改為留守時需更新之原排休（同人之排週表），與其點名簿同步文件 */
  sourceSchedules?: readonly WeeklyScheduleEntry[];
  syncFor?: (syncId: string) => RollcallLeaveSyncDoc | null;
}

export function resolveApprovalMode(
  actorRole: AccountRole,
  entryStatus: WeeklyScheduleEntry['status'],
  commanderDelegating: boolean,
  directOverride: boolean,
): ApprovalMode {
  if (actorRole === 'commander') {
    if (directOverride || entryStatus !== 'PENDING_COMMANDER') return 'COMMANDER_DIRECT_OVERRIDE';
    return 'COMMANDER';
  }
  if (actorRole === 'manager') {
    if (!commanderDelegating) throw new Error('連長目前未開放代理複審權限');
    if (directOverride || entryStatus !== 'PENDING_COMMANDER') {
      throw new Error('管理者代理複審須先經假參／副管理者完成初審（越級直批僅限連長）');
    }
    return 'DELEGATE_MANAGER';
  }
  throw new Error('您沒有最終複審准假權限');
}

/**
 * 最終複審核准（連長決行 ／ ⚡連長越級直批 ／ 管理者代理複審）：
 * 1. 更新週表為 APPROVED
 * 2. 產生或更新正式假單 lw_leave_records（即時連動個人存摺餘額）
 * 3. 若有核准扣 0.5 日恢復提早假，折抵 1 次執行中之 CANCEL_EARLY_LEAVE 處罰
 * 4. 針對 ACTIVE 在職且已對應點名簿 ID 之人員，依契約寫入 rollcall_leave_sync（只傳必要白名單欄位，不覆蓋人工點名或歷史）
 */
export async function finalApproveWeeklySchedule(
  db: Firestore,
  opts: FinalApproveOptions,
): Promise<{ approvalMode: ApprovalMode; synced: boolean; syncDoc: RollcallLeaveSyncDoc | null }> {
  const { actor } = opts;
  const hasStayConflicts = opts.entry.mode === 'STAYBEHIND' && (opts.entry.staybehindConflicts?.length ?? 0) > 0;
  if (hasStayConflicts && actor.role !== 'commander') {
    throw new Error('此留守含排休與留守衝突，僅連長可逐筆決定「保留休假」或「改為留守」後核定');
  }
  // 已核定過者沿用原決定（重複核准不改帳、不重複入帳）
  const entry = hasStayConflicts
    ? applyConflictDecisions(opts.entry, opts.staybehindDecisions ?? opts.entry.staybehindConflictDecisions ?? {})
    : opts.entry;
  assertScheduleNotRestOnly(entry);
  const isCalendarSlot = entry.id.startsWith('CAL_');
  if (!isCalendarSlot && entry.nonRegularDays > 0 && entry.allocations.length === 0) {
    throw new Error('此排休含非例假天數，須先填報核銷假別後始得核准');
  }
  const approvalMode = resolveApprovalMode(actor.role, entry.status, opts.commanderDelegating, opts.directOverride === true);
  const isOverride = approvalMode === 'COMMANDER_DIRECT_OVERRIDE';
  const wasAlreadyApprovedWithRestore = entry.status === 'APPROVED' && entry.restoreEarlyLeave !== null;
  const nowIso = opts.nowIso ?? nowIsoTaipei();

  const b = writeBatch(db);
  const approvedEntry: WeeklyScheduleEntry = {
    ...entry,
    status: 'APPROVED',
    approvedByUid: actor.uid,
    approvalMode,
    isCommanderDirectOverride: isOverride,
    publishedAt: entry.publishedAt ?? nowIso,
    rejectionReason: null,
    revision: entry.revision + 1,
  };
  b.set(doc(db, C.weeklySchedules, entry.id), weeklyScheduleDocData(approvedEntry, actor.uid));
  b.set(doc(db, C.publicCalendar, entry.id), publicCalendarDocData(approvedEntry, approvedEntry.publishedAt!, 'PUBLISHED', actor.uid));

  // 規則每次請求（整批）最多檢查 1000 個運算式：週表＋行事曆、正式假單、處罰折抵＋點名簿分三批依序寫入
  const bRec = writeBatch(db);
  const bSide = writeBatch(db);
  writeScheduleLeaveRecords(bRec, db, approvedEntry, opts.existingRecords, actor.uid);
  // 扣 0.5 日恢復提早假核准後，同步折抵 1 次取消提早假處罰
  if (entry.mode === 'LEAVE' && entry.restoreEarlyLeave && !wasAlreadyApprovedWithRestore) {
    const targetPun = opts.existingPunishments
      .filter((p) => p.personId === entry.personId && p.type === 'CANCEL_EARLY_LEAVE' && p.status === 'ACTIVE' && (p.remainingCount ?? 0) >= 1)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
    if (targetPun && targetPun.remainingCount !== null) {
      const rem = targetPun.remainingCount - 1;
      bSide.update(doc(db, C.punishments, targetPun.id), {
        remainingCount: rem,
        status: rem === 0 ? 'COMPLETED' : 'ACTIVE',
      });
    }
  }

  // 點名簿單向同步（僅針對 ACTIVE 現員且具點名簿 ID 者）
  let syncDoc: RollcallLeaveSyncDoc | null = null;
  const syncId = scheduleSyncId(entry.id);
  const canSyncPerson = opts.person && opts.person.employmentStatus === 'ACTIVE' && opts.person.rollcallPersonId;
  if (canSyncPerson) {
    const syntheticRecord: LeaveRecord = entry.mode === 'LEAVE' && entry.startAt && entry.endAt
      ? {
          id: syncId,
          personId: entry.personId,
          year: entry.year,
          leaveType: 'COMFORT', // decideSync 會統一映射為 LEAVE，絕不揭露實際假別
          startAt: entry.startAt,
          endAt: entry.endAt,
          days: entry.scheduledDays,
          status: 'APPROVED',
          revision: approvedEntry.revision,
        }
      : {
          id: syncId,
          personId: entry.personId,
          year: entry.year,
          leaveType: 'COMFORT',
          startAt: opts.existingSync?.startAt ?? `${entry.weekStart}T08:00:00+08:00`,
          endAt: opts.existingSync?.endAt ?? `${entry.weekStart}T18:00:00+08:00`,
          days: 0,
          status: 'CANCELLED',
          revision: approvedEntry.revision,
        };

    const decision = decideSync(syntheticRecord, opts.person!.rollcallPersonId, opts.existingSync, nowIso);
    if (decision.action === 'UPSERT' && decision.doc) {
      assertSyncDocSafe(decision.doc as unknown as Record<string, unknown>);
      bSide.set(doc(db, C.rollcallSync, syncId), decision.doc);
      syncDoc = decision.doc;
    }
  }

  await b.commit();
  await bRec.commit();
  await bSide.commit();
  // 改為留守之排休日：原排休記下取消日期並退回扣假（另一批寫入，避免單次請求超過規則運算上限；失敗可由連長在存摺一鍵補退回）
  if (hasStayConflicts) {
    const b2 = writeBatch(db);
    const n = applyStaybehindCancellations(b2, db, {
      stay: approvedEntry, sources: opts.sourceSchedules ?? [], existingRecords: opts.existingRecords,
      person: opts.person, syncFor: opts.syncFor ?? (() => null), actorUid: actor.uid, nowIso,
    });
    if (n > 0) await b2.commit();
  }
  await emitActivityNotice(db, {
    personId: approvedEntry.personId, personDisplayName: approvedEntry.personDisplayName, category: 'APPROVE',
    title: `${approvedEntry.mode === 'STAYBEHIND' ? '留守' : '排休'}已核定 ${schedWhen(approvedEntry)}`,
    detail: isOverride ? '連長越級直批核定公告' : approvalMode === 'DELEGATE_MANAGER' ? '管理者代理核定公告' : '連長複審核定公告',
    actorUid: actor.uid,
  });
  return { approvalMode, synced: syncDoc !== null, syncDoc };
}
