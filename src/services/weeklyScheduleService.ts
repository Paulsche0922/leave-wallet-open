import { collection, doc, getDoc, serverTimestamp, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { useEffect, useState } from 'react';
import { db as appDb } from '../config/firebase';
import { C } from './collections';
import type { WeeklyScheduleEntry } from '../types/models';
import { assertScheduleNotRestOnly } from '../utils/leaveDateGuard';
import { commitGroupsInChunks, type BatchReport, type WriteGroup } from './firestoreBatchWriter';

export function weeklyScheduleDocData(e: WeeklyScheduleEntry, actorUid: string) {
  return {
    weekStart: e.weekStart,
    year: e.year,
    personId: e.personId,
    personDisplayName: e.personDisplayName,
    department: e.department,
    rankTier: e.rankTier,
    mode: e.mode,
    batchLabel: e.batchLabel ?? '',
    // 放假多請半天要存下來：之後重算離收假時間才不會誤判成「收假多請半天」
    ...(e.mode === 'LEAVE' && e.headHalfDay ? { headHalfDay: true } : {}),
    leaveStartDate: e.leaveStartDate,
    leaveEndDate: e.leaveEndDate,
    scheduledDays: e.scheduledDays,
    regularHolidayDays: e.regularHolidayDays,
    nonRegularDays: e.nonRegularDays,
    staybehindDays: e.staybehindDays,
    staybehindDates: e.staybehindDates ?? [],
    ...(e.mode === 'STAYBEHIND'
      ? { staybehindConflicts: e.staybehindConflicts ?? [], staybehindConflictDecisions: e.staybehindConflictDecisions ?? {} }
      : {}),
    staybehindReason: e.staybehindReason,
    confinementApplied: e.confinementApplied,
    cancelEarlyLeaveApplied: e.cancelEarlyLeaveApplied,
    restoreEarlyLeave: e.restoreEarlyLeave,
    allocations: e.allocations,
    ...(e.proxyFilledByUid && e.mode === 'LEAVE' ? { proxyFilledByUid: e.proxyFilledByUid } : {}),
    ...(e.mode === 'LEAVE' && e.staybehindCancelledDates && Object.keys(e.staybehindCancelledDates).length > 0
      ? { staybehindCancelledDates: e.staybehindCancelledDates } : {}),
    ...(e.voidedByCommander ? { voidedByCommander: true } : {}),
    startAt: e.startAt,
    endAt: e.endAt,
    dutyDeputyId: e.dutyDeputyId,
    taskNote: e.taskNote,
    status: e.status,
    rejectionReason: e.rejectionReason,
    reviewedByHrUid: e.reviewedByHrUid,
    approvedByUid: e.approvedByUid,
    approvalMode: e.approvalMode,
    isCommanderDirectOverride: e.isCommanderDirectOverride,
    publishedAt: e.publishedAt ?? null,
    revision: e.revision,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  };
}

async function schedulerName(db: Firestore, uid: string): Promise<string | null> {
  try {
    const acct = await getDoc(doc(db, C.accounts, uid));
    const pid = acct.data()?.personId;
    if (typeof pid !== 'string') return null;
    const r = await getDoc(doc(db, C.publicRoster, pid));
    const n = r.data()?.personDisplayName;
    return typeof n === 'string' && n ? n : null;
  } catch { return null; }
}

/** 假參／管理者／連長批次儲存週表或月表分梯排表（不設人數上限，自動分批寫入） */
export async function saveWeeklySchedulesBatch(
  db: Firestore,
  entries: readonly WeeklyScheduleEntry[],
  actorUid: string,
  onProgress?: (done: number, total: number) => void,
): Promise<BatchReport> {
  entries.forEach(assertScheduleNotRestOnly);
  // 排表人留名（追責任）：以帳號對應之公開名冊姓名為準；查不到則不蓋章
  const name = await schedulerName(db, actorUid);
  const groups: WriteGroup[] = entries.map((e) => ({
    key: e.id,
    ops: [
      { type: 'set', ref: doc(db, C.weeklySchedules, e.id), data: weeklyScheduleDocData(e, actorUid) },
      ...(name ? [{ type: 'set' as const, ref: doc(db, C.scheduleAuthors, e.id), data: { uid: actorUid, name, at: serverTimestamp() } }] : []),
    ],
  }));
  return commitGroupsInChunks(db, groups, { onProgress });
}

/**
 * 弟兄本人（或假參代填）送出假別核銷、職務代理人與 0.5 日恢復提早假回報。
 * 本人回報只更新 Rules 允許之回報欄位（防止竄改排定天數或洗假）。
 */
export async function submitWeeklyLeaveReport(
  db: Firestore,
  updatedEntry: WeeklyScheduleEntry,
  actorUid: string,
  isSelfOnly: boolean,
): Promise<void> {
  const ref = doc(db, C.weeklySchedules, updatedEntry.id);
  if (isSelfOnly) {
    await updateDoc(ref, {
      allocations: updatedEntry.allocations,
      restoreEarlyLeave: updatedEntry.restoreEarlyLeave,
      dutyDeputyId: updatedEntry.dutyDeputyId ?? null,
      startAt: updatedEntry.startAt,
      endAt: updatedEntry.endAt,
      status: 'PENDING_HR',
      rejectionReason: null,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
    return;
  }
  const b = writeBatch(db);
  b.set(ref, weeklyScheduleDocData(updatedEntry, actorUid));
  await b.commit();
}

/** 排表人姓名對照（週表 ID → 姓名）；幹部可讀 */
export function useScheduleAuthors(enabled: boolean): ReadonlyMap<string, string> {
  const [m, setM] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!enabled) { setM(new Map()); return; }
    return onSnapshot(collection(appDb, C.scheduleAuthors),
      (snap) => setM(new Map(snap.docs.map((d) => [d.id, String(d.data().name ?? '')]))),
      () => setM(new Map()));
  }, [enabled]);
  return m;
}
