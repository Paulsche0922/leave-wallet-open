import { assertLeaveDates } from '../utils/leaveDateGuard';
import { collection, doc, serverTimestamp, writeBatch, type DocumentReference, type DocumentData, type Firestore } from 'firebase/firestore';
import type {
  AccountRole, ApprovalMode, LeaveRecord, LeaveRequest, Personnel, PublicCalendarEntry, Punishment,
} from '../types/models';
import { daysBetween, nowIsoTaipei, startOfWeekMonday } from '../utils/taipeiTime';
import { C } from './collections';
import { resolveApprovalMode } from './leaveApprovalService';
import { emitActivityNotice, fmtRangeMd } from './activityNoticeService';
import { assertSyncDocSafe, decideSync, type RollcallLeaveSyncDoc } from './rollcallSyncContract';

export const leaveRequestSyncId = (reqId: string): string => `LR_${reqId}`;
export const leaveRequestPrimaryRecordId = (reqId: string): string => `LRR_${reqId}`;
export const leaveRequestOffsetRecordId = (reqId: string): string => `LRO_${reqId}`;

export function leaveRequestDocData(req: LeaveRequest, actorUid: string) {
  const { id: _ignore, ...rest } = req;
  return { ...rest, updatedBy: actorUid, updatedAt: serverTimestamp() };
}

export function toPublicCalendarFromRequest(req: LeaveRequest, publishedAtIso: string, state: 'PUBLISHED' | 'CANCELLED', actorUid: string) {
  const spanDays = Math.max(0.5, daysBetween(req.startDate, req.endDate) + 1);
  const pub: PublicCalendarEntry = {
    entryId: `LR_${req.id}`, weekStart: startOfWeekMonday(req.startDate), personId: req.personId,
    personDisplayName: req.personDisplayName, department: req.department, rankTier: req.rankTier,
    mode: 'LEAVE', batchLabel: '請假核定', leaveStartDate: req.startDate, leaveEndDate: req.endDate,
    scheduledDays: req.days > 0 ? Math.max(req.days, spanDays) : spanDays, startAt: req.startAt, endAt: req.endAt, staybehindDates: [],
    state, publishedAt: publishedAtIso, revision: req.revision,
  };
  return { ...pub, updatedBy: actorUid, updatedAt: serverTimestamp() };
}

export type NewLeaveRequestDraft = Omit<
  LeaveRequest,
  | 'id' | 'status' | 'rejectionReason' | 'reviewedByHrUid' | 'approvedByUid'
  | 'approvalMode' | 'approvedAt' | 'revision' | 'battalionMemoChecked'
  | 'battalionApprovalNote' | 'forwardedToBattalionByUid' | 'forwardedToBattalionAt' | 'overrideToAdvance'
>;

export async function submitLeaveRequest(
  db: Firestore,
  draft: NewLeaveRequestDraft,
  actorUid: string,
  customId?: string,
): Promise<string> {
  const ids = await submitLeaveRequestsBatch(db, [draft], actorUid, customId ? [customId] : undefined);
  return ids[0];
}

/** 單一假別或混用假別分段請假：同一批原子寫入各段請假申請（核准前不扣存摺、不推點名簿） */
export async function submitLeaveRequestsBatch(
  db: Firestore,
  drafts: readonly NewLeaveRequestDraft[],
  actorUid: string,
  customIds?: readonly string[],
): Promise<string[]> {
  if (drafts.length === 0) throw new Error('請至少填寫一筆請假區間');
  const b = writeBatch(db);
  const ids: string[] = [];
  drafts.forEach((draft, idx) => {
    if (draft.leaveType === 'NIGHT_PASS' || draft.leaveType === 'NIGHT_STAY') {
      throw new Error('外散／外宿免逐人申請或送審，請至「今日外散／外宿」查看今日可否實施');
    }
    assertLeaveDates(draft);
    const cid = customIds?.[idx];
    const ref = cid ? doc(db, C.leaveRequests, cid) : doc(collection(db, C.leaveRequests));
    const full: LeaveRequest = {
      ...draft, id: ref.id, battalionMemoChecked: false, battalionApprovalNote: null,
      forwardedToBattalionByUid: null, forwardedToBattalionAt: null, overrideToAdvance: false,
      status: 'PENDING_HR', rejectionReason: null, reviewedByHrUid: null,
      approvedByUid: null, approvalMode: null, approvedAt: null, revision: 1,
    };
    b.set(ref, leaveRequestDocData(full, actorUid));
    ids.push(ref.id);
  });
  await b.commit();
  return ids;
}

export async function cancelOwnLeaveRequest(db: Firestore, req: LeaveRequest, actorUid: string): Promise<void> {
  if (req.status === 'APPROVED') throw new Error('已核准之假單須由假參或連長執行退回／註銷，不可自行撤回');
  const next: LeaveRequest = { ...req, status: 'CANCELLED', revision: req.revision + 1 };
  const b = writeBatch(db);
  b.set(doc(db, C.leaveRequests, req.id), leaveRequestDocData(next, actorUid));
  await b.commit();
}

export async function passHrLeaveRequest(
  db: Firestore,
  req: LeaveRequest,
  opts: { actorUid: string; battalionMemoChecked: boolean },
): Promise<void> {
  assertLeaveDates(req);
  if (req.requiresBattalionApproval && !opts.battalionMemoChecked) {
    throw new Error('此案實際連續離營達 7.0 日以上，假參初審須先勾選「已建立營部簽呈檢核」始得送連長');
  }
  const next: LeaveRequest = {
    ...req, battalionMemoChecked: req.requiresBattalionApproval ? true : opts.battalionMemoChecked,
    status: 'PENDING_COMMANDER', reviewedByHrUid: opts.actorUid, rejectionReason: null, revision: req.revision + 1,
  };
  const b = writeBatch(db);
  b.set(doc(db, C.leaveRequests, req.id), leaveRequestDocData(next, opts.actorUid));
  await b.commit();
}

/** >= 7.0 日呈營長批示兩段鎖 — 第一段：「同意轉呈營長批示」（AWAITING_BATTALION，尚未准假不扣存摺不推點名簿） */
export async function forwardLeaveRequestToBattalion(
  db: Firestore,
  opts: { req: LeaveRequest; actor: { uid: string; role: AccountRole }; battalionMemoChecked?: boolean; nowIso?: string },
): Promise<void> {
  const { req, actor } = opts;
  assertLeaveDates(req);
  if (!req.requiresBattalionApproval) throw new Error('未達 7.0 日之假單由連長權責直接決行，無須轉呈營部');
  if (actor.role !== 'commander' && actor.role !== 'manager') {
    throw new Error('僅連長或管理者（轉呈預審）可將 7.0 日以上假單轉呈營長批示');
  }
  if (!req.battalionMemoChecked && opts.battalionMemoChecked !== true && actor.role !== 'commander') {
    throw new Error('轉呈營長前須確認已建立營部簽呈');
  }
  const nowIso = opts.nowIso ?? nowIsoTaipei();
  const next: LeaveRequest = {
    ...req, battalionMemoChecked: true, forwardedToBattalionByUid: actor.uid, forwardedToBattalionAt: nowIso,
    status: 'AWAITING_BATTALION', rejectionReason: null, revision: req.revision + 1,
  };
  const b = writeBatch(db);
  b.set(doc(db, C.leaveRequests, req.id), leaveRequestDocData(next, actor.uid));
  await b.commit();
}

export async function rejectLeaveRequest(
  db: Firestore,
  opts: {
    req: LeaveRequest; reason: string; actorUid: string; person: Personnel | null;
    existingRecords?: readonly LeaveRecord[]; existingSync?: RollcallLeaveSyncDoc | null; nowIso?: string;
  },
): Promise<void> {
  const reason = opts.reason.trim();
  if (reason.length < 2) throw new Error('請填寫退件理由（至少 2 字）');
  const nowIso = opts.nowIso ?? nowIsoTaipei();
  const wasApproved = opts.req.status === 'APPROVED';
  const next: LeaveRequest = {
    ...opts.req, status: 'REJECTED_BY_HR', rejectionReason: reason,
    approvedByUid: null, approvalMode: null, approvedAt: null, revision: opts.req.revision + 1,
  };
  const b = writeBatch(db);
  b.set(doc(db, C.leaveRequests, opts.req.id), leaveRequestDocData(next, opts.actorUid));

  if (wasApproved && (opts.req.days > 0 || opts.req.fractionalHours === 0)) {
    b.set(doc(db, C.publicCalendar, `LR_${opts.req.id}`), toPublicCalendarFromRequest(next, opts.req.approvedAt ?? nowIso, 'CANCELLED', opts.actorUid));
  }
  for (const r of (opts.existingRecords ?? []).filter((x) => x.sourceRequestId === opts.req.id && x.status === 'APPROVED')) {
    b.update(doc(db, C.leaveRecords, r.id), {
      status: 'REJECTED_BY_HR', revision: r.revision + 1, updatedBy: opts.actorUid, updatedAt: serverTimestamp(),
    });
  }
  if (opts.existingSync && opts.person?.rollcallPersonId) {
    const syncId = leaveRequestSyncId(opts.req.id);
    const dec = decideSync({
      id: syncId, personId: opts.req.personId, year: opts.req.year, leaveType: opts.req.leaveType,
      startAt: opts.req.startAt, endAt: opts.req.endAt, days: opts.req.days, status: 'REJECTED_BY_HR', revision: next.revision,
    }, opts.person.rollcallPersonId, opts.existingSync, nowIso);
    if (dec.action === 'UPSERT' && dec.doc) {
      assertSyncDocSafe(dec.doc as unknown as Record<string, unknown>);
      b.set(doc(db, C.rollcallSync, syncId), dec.doc);
    }
  }
  await b.commit();
  await emitActivityNotice(db, {
    personId: opts.req.personId, personDisplayName: opts.req.personDisplayName, category: 'CHANGE',
    title: `請假被剔退 ${fmtRangeMd(opts.req.startDate, opts.req.endDate)}`,
    detail: `理由：${reason}`, actorUid: opts.actorUid,
  });
}

export interface FinalApproveLeaveRequestOptions {
  req: LeaveRequest;
  actor: { uid: string; role: AccountRole };
  commanderDelegating: boolean;
  directOverride?: boolean;
  battalionApprovalNote?: string;
  overrideToAdvance?: boolean;
  person: Personnel | null;
  existingRecords: readonly LeaveRecord[];
  existingPunishments: readonly Punishment[];
  existingSync: RollcallLeaveSyncDoc | null;
  nowIso?: string;
}

export async function finalApproveLeaveRequest(
  db: Firestore,
  opts: FinalApproveLeaveRequestOptions,
): Promise<{ approvalMode: ApprovalMode; synced: boolean; syncDoc: RollcallLeaveSyncDoc | null }> {
  const b = writeBatch(db);
  const result = stageFinalApproval(db, b, opts);
  await b.commit();
  await emitActivityNotice(db, {
    personId: opts.req.personId, personDisplayName: opts.req.personDisplayName, category: 'APPROVE',
    title: `請假已核准 ${fmtRangeMd(opts.req.startDate, opts.req.endDate)}`,
    detail: result.approvalMode === 'COMMANDER_DIRECT_OVERRIDE' ? '連長直批核准' : result.approvalMode === 'DELEGATE_MANAGER' ? '管理者代理核准' : '連長複審核准',
    actorUid: opts.actor.uid,
  });
  return result;
}

export function stageFinalApproval(db: Firestore, b: { set(ref: DocumentReference, data: DocumentData): void; update(ref: DocumentReference, data: DocumentData): void }, opts: FinalApproveLeaveRequestOptions) {
  const { req, actor } = opts;
  assertLeaveDates(req);
  const nowIso = opts.nowIso ?? nowIsoTaipei();
  let approvalMode: ApprovalMode;
  let battalionNote = req.battalionApprovalNote;

  if (req.requiresBattalionApproval) {
    if (actor.role !== 'commander') {
      throw new Error('連續離營達 7.0 日以上案件，管理者僅能執行轉呈預審，最終「奉營長批示准假」僅限連長本人核定');
    }
    if (req.status !== 'AWAITING_BATTALION') {
      throw new Error('連續離營達 7.0 日以上案件受兩段鎖管制：須先執行第一段「同意轉呈營長批示」，奉核後再執行第二段准假');
    }
    const note = (opts.battalionApprovalNote ?? req.battalionApprovalNote ?? '').trim();
    if (note.length < 2) throw new Error('請填寫營長批示文號或核示摘要（至少 2 字）');
    battalionNote = note;
    approvalMode = 'COMMANDER';
  } else {
    const mapped = req.status === 'PENDING_COMMANDER' ? 'PENDING_COMMANDER' : 'PENDING_HR';
    approvalMode = resolveApprovalMode(actor.role, mapped, opts.commanderDelegating, opts.directOverride === true);
  }

  const overrideToAdv = actor.role === 'commander' && req.leaveType === 'PERSONAL' && opts.overrideToAdvance === true;
  const effectiveLeaveType = overrideToAdv ? 'ADVANCE' : req.leaveType;
  const wasApprovedWithCancelOffset = req.status === 'APPROVED' && req.punishmentOffset?.targetPunishmentType === 'CANCEL_EARLY_LEAVE';

  const approvedReq: LeaveRequest = {
    ...req, battalionApprovalNote: battalionNote, overrideToAdvance: overrideToAdv,
    status: 'APPROVED', approvedByUid: actor.uid, approvalMode, approvedAt: nowIso,
    rejectionReason: null, revision: req.revision + 1,
  };

  b.set(doc(db, C.leaveRequests, req.id), leaveRequestDocData(approvedReq, actor.uid));

  if (req.days > 0 || req.fractionalHours > 0) {
    const mainRecId = leaveRequestPrimaryRecordId(req.id);
    const prevMain = opts.existingRecords.find((r) => r.id === mainRecId);
    const recordYear = effectiveLeaveType === 'INDIGENOUS' && req.ritualNoticeYear ? req.ritualNoticeYear : req.year;
    b.set(doc(db, C.leaveRecords, mainRecId), {
      personId: req.personId, year: recordYear, leaveType: effectiveLeaveType,
      startAt: req.startAt, endAt: req.endAt, days: req.days, fractionalHours: req.fractionalHours,
      status: 'APPROVED', revision: (prevMain?.revision ?? 0) + 1, sourceRequestId: req.id,
      ritualNoticeYear: effectiveLeaveType === 'INDIGENOUS' ? recordYear : null,
      ritualRelation: req.ritualRelation, ritualTribe: req.ritualTribe, ritualName: req.ritualName,
      updatedBy: actor.uid, updatedAt: serverTimestamp(),
    });
  }

  if (req.punishmentOffset) {
    const offRecId = leaveRequestOffsetRecordId(req.id);
    const prevOff = opts.existingRecords.find((r) => r.id === offRecId);
    b.set(doc(db, C.leaveRecords, offRecId), {
      personId: req.personId, year: req.year, leaveType: req.punishmentOffset.deductLeaveType,
      startAt: `${req.startDate}T08:00:00+08:00`, endAt: `${req.startDate}T12:00:00+08:00`,
      days: 0.5, fractionalHours: 0, status: 'APPROVED', revision: (prevOff?.revision ?? 0) + 1,
      sourceRequestId: req.id, ritualNoticeYear: null, ritualRelation: null, ritualTribe: null, ritualName: null,
      updatedBy: actor.uid, updatedAt: serverTimestamp(),
    });
    if (req.punishmentOffset.targetPunishmentType === 'CANCEL_EARLY_LEAVE' && !wasApprovedWithCancelOffset) {
      const targetPun = opts.existingPunishments
        .filter((p) => p.personId === req.personId && p.type === 'CANCEL_EARLY_LEAVE' && p.status === 'ACTIVE' && (p.remainingCount ?? 0) >= 1)
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
      if (targetPun && targetPun.remainingCount !== null) {
        const rem = targetPun.remainingCount - 1;
        b.update(doc(db, C.punishments, targetPun.id), { remainingCount: rem, status: rem === 0 ? 'COMPLETED' : 'ACTIVE' });
      }
    }
  }

  if (req.days > 0 || req.fractionalHours === 0) {
    b.set(doc(db, C.publicCalendar, `LR_${req.id}`), toPublicCalendarFromRequest(approvedReq, nowIso, 'PUBLISHED', actor.uid));
  }

  let syncDoc: RollcallLeaveSyncDoc | null = null;
  if (opts.person && opts.person.employmentStatus === 'ACTIVE' && opts.person.rollcallPersonId) {
    const syncId = leaveRequestSyncId(req.id);
    const dec = decideSync({
      id: syncId, personId: req.personId, year: req.year, leaveType: effectiveLeaveType,
      startAt: req.startAt, endAt: req.endAt, days: req.days, status: 'APPROVED', revision: approvedReq.revision,
    }, opts.person.rollcallPersonId, opts.existingSync, nowIso, req.reason);
    if (dec.action === 'UPSERT' && dec.doc) {
      assertSyncDocSafe(dec.doc as unknown as Record<string, unknown>);
      b.set(doc(db, C.rollcallSync, syncId), dec.doc);
      syncDoc = dec.doc;
    }
  }

  return { approvalMode, synced: syncDoc !== null, syncDoc };
}
