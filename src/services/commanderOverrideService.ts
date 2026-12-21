import { doc, serverTimestamp, writeBatch, type Firestore, type WriteBatch } from 'firebase/firestore';
import { C } from './collections';
import type { LeaveRecord, Personnel, WeeklyScheduleEntry, WeeklyScheduleStatus } from '../types/models';
import type { LeaveRequest, LeaveRequestStatus } from '../types/phase3Models';
import { assertSyncDocSafe, decideSync, type RollcallLeaveSyncDoc } from './rollcallSyncContract';
import { nowIsoTaipei } from '../utils/taipeiTime';
import { weeklyScheduleDocData } from './weeklyScheduleService';
import { publicCalendarDocData, scheduleSyncId } from './leaveApprovalService';
import { leaveRequestDocData, leaveRequestSyncId, toPublicCalendarFromRequest } from './leaveRequestService';
import { applyStaybehindCancellations } from './staybehindCancelService';
import { emitActivityNotice, fmtMd, fmtRangeMd } from './activityNoticeService';

const schedWhen = (e: WeeklyScheduleEntry) => (e.mode === 'STAYBEHIND'
  ? (e.staybehindDates?.length ? e.staybehindDates.map(fmtMd).join('、') : `${fmtMd(e.weekStart)} 週`)
  : fmtRangeMd(e.leaveStartDate, e.leaveEndDate));

/**
 * 連長最高權限（僅連長）：任何階段（含已核定）的排表／請假單都可以
 * - 整張作廢：假單收回、扣假退回存摺、行事曆與點名簿標示取消；作廢後不可再重送（要重排請另開新單）
 * - 退回上一動：已核定 → 待連長複審 → 待假參初審 → 待使用者回報（已核定者先收回扣假）
 */
export interface OverrideCtx {
  actorUid: string;
  person: Personnel | null;
  existingRecords: readonly LeaveRecord[];
  syncFor: (syncId: string) => RollcallLeaveSyncDoc | null;
  /** 同人其他排表（留守單作廢／退回時，恢復被它改為留守之排休日） */
  schedules: readonly WeeklyScheduleEntry[];
}

const SCHEDULE_PREV: Partial<Record<WeeklyScheduleStatus, { to: WeeklyScheduleStatus; label: string }>> = {
  APPROVED: { to: 'PENDING_COMMANDER', label: '待連長複審' },
  PENDING_COMMANDER: { to: 'PENDING_HR', label: '待假參初審' },
};
export function schedulePrevStep(e: WeeklyScheduleEntry): { to: WeeklyScheduleStatus; label: string } | null {
  if (e.voidedByCommander) return null;
  if (e.status === 'PENDING_HR') {
    return e.mode === 'LEAVE' && e.nonRegularDays > 0 ? { to: 'AWAITING_REPORT', label: '待使用者回報假別' } : { to: 'DRAFT', label: '退回假參草稿' };
  }
  return SCHEDULE_PREV[e.status] ?? null;
}

const REQUEST_PREV: Partial<Record<LeaveRequestStatus, { to: LeaveRequestStatus; label: string }>> = {
  APPROVED: { to: 'PENDING_COMMANDER', label: '待連長複審' },
  PENDING_COMMANDER: { to: 'PENDING_HR', label: '待假參初審' },
  AWAITING_BATTALION: { to: 'PENDING_HR', label: '待假參初審' },
};
export const requestPrevStep = (r: LeaveRequest) => REQUEST_PREV[r.status] ?? null;

function cancelSync(b: WriteBatch, db: Firestore, ctx: OverrideCtx, syncId: string, base: { personId: string; year: number; startAt: string; endAt: string; revision: number }) {
  const existing = ctx.syncFor(syncId);
  if (!existing || !ctx.person?.rollcallPersonId) return;
  const dec = decideSync({ id: syncId, leaveType: 'COMFORT', days: 0, status: 'CANCELLED', ...base }, ctx.person.rollcallPersonId, existing, nowIsoTaipei());
  if (dec.action === 'UPSERT' && dec.doc) {
    assertSyncDocSafe(dec.doc as unknown as Record<string, unknown>);
    b.set(doc(db, C.rollcallSync, syncId), dec.doc);
  }
}

/** 收回已核定排表的效果：正式假單作廢（扣假退回）、行事曆與點名簿取消 */
function withdrawSchedule(b: WriteBatch, side: WriteBatch, db: Firestore, ctx: OverrideCtx, before: WeeklyScheduleEntry, after: WeeklyScheduleEntry) {
  for (const r of ctx.existingRecords.filter((x) => x.sourceScheduleId === before.id && x.status === 'APPROVED')) {
    side.update(doc(db, C.leaveRecords, r.id), { status: 'CANCELLED', revision: r.revision + 1, updatedBy: ctx.actorUid, updatedAt: serverTimestamp() });
  }
  if (before.status === 'APPROVED' || before.publishedAt) {
    b.set(doc(db, C.publicCalendar, before.id), publicCalendarDocData(after, before.publishedAt ?? nowIsoTaipei(), 'CANCELLED', ctx.actorUid));
  }
  cancelSync(side, db, ctx, scheduleSyncId(before.id), {
    personId: before.personId, year: before.year, revision: after.revision,
    startAt: before.startAt ?? `${before.weekStart}T08:00:00+08:00`, endAt: before.endAt ?? `${before.weekStart}T18:00:00+08:00`,
  });
}

/** 留守單不再有效時，恢復被它「改為留守」的排休日（另一批寫入） */
async function restoreConvertedLeave(db: Firestore, ctx: OverrideCtx, stay: WeeklyScheduleEntry) {
  if (stay.mode !== 'STAYBEHIND' || !(stay.staybehindConflicts ?? []).length) return;
  const rb = writeBatch(db);
  const n = applyStaybehindCancellations(rb, db, {
    stay: { ...stay, staybehindConflictDecisions: {} }, sources: ctx.schedules, existingRecords: ctx.existingRecords,
    person: ctx.person, syncFor: ctx.syncFor, actorUid: ctx.actorUid, nowIso: nowIsoTaipei(),
  });
  if (n > 0) await rb.commit();
}

const needReason = (reason: string) => {
  const r = reason.trim();
  if (r.length < 2) throw new Error('請填寫原因（至少 2 字），使用者會看到');
  return r;
};

export async function voidSchedule(db: Firestore, ctx: OverrideCtx, entry: WeeklyScheduleEntry, reason: string): Promise<void> {
  const why = needReason(reason);
  const next: WeeklyScheduleEntry = {
    ...entry, status: 'REJECTED_BY_HR', voidedByCommander: true, rejectionReason: why,
    approvedByUid: null, approvalMode: null, isCommanderDirectOverride: false, revision: entry.revision + 1,
  };
  const b = writeBatch(db);
  const side = writeBatch(db); // 假單與點名簿另一批，避免超過規則運算上限
  b.set(doc(db, C.weeklySchedules, entry.id), weeklyScheduleDocData(next, ctx.actorUid));
  withdrawSchedule(b, side, db, ctx, entry, next);
  await b.commit();
  await side.commit();
  await restoreConvertedLeave(db, ctx, entry);
  await emitActivityNotice(db, {
    personId: entry.personId, personDisplayName: entry.personDisplayName, category: 'DELETE',
    title: `${entry.mode === 'STAYBEHIND' ? '留守單' : '排休單'}已被連長作廢 ${schedWhen(entry)}`,
    detail: `原因：${why}`, actorUid: ctx.actorUid,
  });
}

export async function revertSchedule(db: Firestore, ctx: OverrideCtx, entry: WeeklyScheduleEntry): Promise<string> {
  const step = schedulePrevStep(entry);
  if (!step) throw new Error('這張單已無上一步可退');
  const next: WeeklyScheduleEntry = {
    ...entry, status: step.to, approvedByUid: null, approvalMode: null, isCommanderDirectOverride: false,
    rejectionReason: null, revision: entry.revision + 1,
    ...(step.to === 'PENDING_HR' || step.to === 'AWAITING_REPORT' || step.to === 'DRAFT' ? { reviewedByHrUid: null } : {}),
  };
  const b = writeBatch(db);
  const side = writeBatch(db); // 假單與點名簿另一批，避免超過規則運算上限
  b.set(doc(db, C.weeklySchedules, entry.id), weeklyScheduleDocData(next, ctx.actorUid));
  if (entry.status === 'APPROVED') withdrawSchedule(b, side, db, ctx, entry, next);
  await b.commit();
  await side.commit();
  if (entry.status === 'APPROVED') await restoreConvertedLeave(db, ctx, entry);
  await emitActivityNotice(db, {
    personId: entry.personId, personDisplayName: entry.personDisplayName, category: 'CHANGE',
    title: `${entry.mode === 'STAYBEHIND' ? '留守單' : '排休單'}退回「${step.label}」 ${schedWhen(entry)}`,
    detail: entry.status === 'APPROVED' ? '原核定已收回，待重新處理' : '狀態已退回上一動', actorUid: ctx.actorUid,
  });
  return step.label;
}

/** 假參排錯：整張退回假參草稿（DRAFT，使用者暫時看不到），附退回原因；已核定者先收回扣假 */
export async function returnScheduleToHr(db: Firestore, ctx: OverrideCtx, entry: WeeklyScheduleEntry, reason: string): Promise<void> {
  const why = needReason(reason);
  if (entry.voidedByCommander) throw new Error('這張單已作廢，不能再退回');
  const next: WeeklyScheduleEntry = {
    ...entry, status: 'DRAFT', rejectionReason: why, approvedByUid: null, approvalMode: null,
    isCommanderDirectOverride: false, reviewedByHrUid: null, revision: entry.revision + 1,
  };
  const b = writeBatch(db);
  const side = writeBatch(db); // 假單與點名簿另一批，避免超過規則運算上限
  b.update(doc(db, C.weeklySchedules, entry.id), {
    status: next.status, rejectionReason: why, approvedByUid: null, approvalMode: null,
    isCommanderDirectOverride: false, reviewedByHrUid: null, revision: next.revision,
    updatedBy: ctx.actorUid, updatedAt: serverTimestamp(),
  });
  if (entry.status === 'APPROVED' || entry.publishedAt) withdrawSchedule(b, side, db, ctx, entry, next);
  await b.commit();
  await side.commit();
  if (entry.status === 'APPROVED') await restoreConvertedLeave(db, ctx, entry);
  await emitActivityNotice(db, {
    personId: entry.personId, personDisplayName: entry.personDisplayName, category: 'CHANGE',
    title: `${entry.mode === 'STAYBEHIND' ? '留守單' : '排休單'}退回假參重排 ${schedWhen(entry)}`,
    detail: `原因：${why}`, actorUid: ctx.actorUid,
  });
}

function withdrawRequest(b: WriteBatch, side: WriteBatch, db: Firestore, ctx: OverrideCtx, before: LeaveRequest, after: LeaveRequest) {
  for (const r of ctx.existingRecords.filter((x) => x.sourceRequestId === before.id && x.status === 'APPROVED')) {
    side.update(doc(db, C.leaveRecords, r.id), { status: 'CANCELLED', revision: r.revision + 1, updatedBy: ctx.actorUid, updatedAt: serverTimestamp() });
  }
  if (before.status === 'APPROVED' && (before.days > 0 || before.fractionalHours === 0)) {
    b.set(doc(db, C.publicCalendar, `LR_${before.id}`), toPublicCalendarFromRequest(after, before.approvedAt ?? nowIsoTaipei(), 'CANCELLED', ctx.actorUid));
  }
  cancelSync(side, db, ctx, leaveRequestSyncId(before.id), {
    personId: before.personId, year: before.year, startAt: before.startAt, endAt: before.endAt, revision: after.revision,
  });
}

export async function voidLeaveRequest(db: Firestore, ctx: OverrideCtx, req: LeaveRequest, reason: string): Promise<void> {
  const why = needReason(reason);
  const next: LeaveRequest = { ...req, status: 'CANCELLED', rejectionReason: why, approvedByUid: null, approvalMode: null, approvedAt: null, revision: req.revision + 1 };
  const b = writeBatch(db);
  const side = writeBatch(db); // 假單與點名簿另一批，避免超過規則運算上限
  b.set(doc(db, C.leaveRequests, req.id), leaveRequestDocData(next, ctx.actorUid));
  withdrawRequest(b, side, db, ctx, req, next);
  await b.commit();
  await side.commit();
  await emitActivityNotice(db, {
    personId: req.personId, personDisplayName: req.personDisplayName, category: 'DELETE',
    title: `請假單已被連長作廢 ${fmtRangeMd(req.startDate, req.endDate)}`,
    detail: `原因：${why}`, actorUid: ctx.actorUid,
  });
}

export async function revertLeaveRequest(db: Firestore, ctx: OverrideCtx, req: LeaveRequest): Promise<string> {
  const step = requestPrevStep(req);
  if (!step) throw new Error('這張單已無上一步可退');
  const next: LeaveRequest = {
    ...req, status: step.to, approvedByUid: null, approvalMode: null, approvedAt: null, rejectionReason: null,
    ...(step.to === 'PENDING_HR' ? { reviewedByHrUid: null, forwardedToBattalionByUid: null, forwardedToBattalionAt: null } : {}),
    revision: req.revision + 1,
  };
  const b = writeBatch(db);
  const side = writeBatch(db); // 假單與點名簿另一批，避免超過規則運算上限
  b.set(doc(db, C.leaveRequests, req.id), leaveRequestDocData(next, ctx.actorUid));
  if (req.status === 'APPROVED') withdrawRequest(b, side, db, ctx, req, next);
  await b.commit();
  await side.commit();
  await emitActivityNotice(db, {
    personId: req.personId, personDisplayName: req.personDisplayName, category: 'CHANGE',
    title: `請假單退回「${step.label}」 ${fmtRangeMd(req.startDate, req.endDate)}`,
    detail: req.status === 'APPROVED' ? '原核定已收回，待重新處理' : '狀態已退回上一動', actorUid: ctx.actorUid,
  });
  return step.label;
}
