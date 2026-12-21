import { collection, doc, getDocsFromServer, query, runTransaction, where, type Firestore } from 'firebase/firestore';
import type { WeeklyScheduleEntry, LeaveRequest } from '../types/models';
import { fractionalSettlementId } from '../utils/leaveQuotaEngine';
import { buildActivityNoticeData, fmtMd, fmtRangeMd } from './activityNoticeService';
import { C } from './collections';

export type CleanupTarget = { kind: 'S'; s: WeeklyScheduleEntry } | { kind: 'R'; r: LeaveRequest };
const changed = '單據或關聯資料已變動，請重新開啟確認。';

function buildDeleteNotice(target: CleanupTarget, actorUid: string) {
  if (target.kind === 'R') {
    const r = target.r;
    const when = fmtRangeMd(r.startDate, r.endDate);
    const amount = r.days > 0 ? `${r.days} 日` : `${r.fractionalHours} 小時`;
    // 共用異動通知去敏：不揭露具體假別（如病假、生理假等），統一寫「請假單」
    return buildActivityNoticeData({
      personId: r.personId,
      personDisplayName: r.personDisplayName,
      category: 'DELETE',
      title: `請假單已被連長永久刪除 ${when}`,
      detail: `${amount}；此單已清除，若有疑問請洽連長或假參`,
      actorUid,
    });
  }
  const s = target.s;
  const isStay = s.mode === 'STAYBEHIND';
  const when = isStay
    ? (s.staybehindDates?.length ? s.staybehindDates.map(fmtMd).join('、') : `${fmtMd(s.weekStart)} 週`)
    : fmtRangeMd(s.leaveStartDate, s.leaveEndDate);
  const tag = s.batchLabel ? `（${s.batchLabel}）` : '';
  return buildActivityNoticeData({
    personId: s.personId,
    personDisplayName: s.personDisplayName,
    category: 'DELETE',
    title: `${isStay ? '留守單' : '排休單'}已被連長永久刪除 ${when}${tag}`,
    detail: '此單連同行事曆與點名同步已清除，若有疑問請洽連長或假參',
    actorUid,
  });
}

// Web SDK 交易只能讀取文件。先依來源查出候選，再於交易內重讀來源、扣假及投影。
export async function inspectTestOrder(db: Firestore, target: CleanupTarget, confirmed?: string, actorUid?: string) {
  const item = target.kind === 'S' ? target.s : target.r;
  const { id, personId } = item;
  const schedule = target.kind === 'S';
  const key = schedule ? 'sourceScheduleId' : 'sourceRequestId';
  const calId = schedule ? id : 'LR_' + id;
  const syncId = schedule ? 'WS_' + id : calId;
  const find = (name: string, field: string, value: string) =>
    getDocsFromServer(query(collection(db, name), where(field, '==', value)));
  const [records, schedules, ...swaps] = await Promise.all([
    find(C.leaveRecords, key, id), find(C.weeklySchedules, 'personId', personId),
    ...(schedule ? ['requesterScheduleId', 'targetScheduleId'].map(f => find(C.swapRequests, f, id)) : []),
  ]);
  if (schedule && (id.startsWith('CAL_SB_SW_') || swaps.some(q => q.docs.some(d =>
    !['DECLINED_BY_COUNTERPARTY', 'REJECTED_BY_HR', 'CANCELLED'].includes(d.data().status))))) {
    throw Error('這張排表涉及換班，不能單獨刪除。');
  }
  const recordIds = new Set(records.docs.map(d => d.id));
  for (const d of schedules.docs) {
    const other = d.data() as WeeklyScheduleEntry;
    if (schedule && Object.values(other.staybehindCancelledDates ?? {}).includes(id)) {
      throw Error('這筆留守已改動排休，請先退回假參重排，再從已處理清除退回的草稿。');
    }
    if (other.staybehindConflicts?.some(c => c.sourceKind === 'RECORD' ? recordIds.has(c.sourceId)
      : c.sourceKind === (schedule ? 'SCHEDULE' : 'REQUEST') && c.sourceId === id)) {
      throw Error('另有留守單引用此單，請先處理該筆留守（' + other.weekStart + ' 週）。');
    }
  }
  return runTransaction(db, async tx => {
    const [source, calendar, sync, ...linked] = await Promise.all([
      tx.get(doc(db, schedule ? C.weeklySchedules : C.leaveRequests, id)),
      tx.get(doc(db, C.publicCalendar, calId)), tx.get(doc(db, C.rollcallSync, syncId)),
      ...records.docs.map(d => tx.get(d.ref)),
    ]);
    const data = source.data();
    if (!data || data.personId !== personId || data.status !== item.status || data.revision !== item.revision
      || data.startAt !== item.startAt || data.endAt !== item.endAt
      || (calendar.exists() && calendar.data().personId !== personId)
      || (sync.exists() && sync.data().walletPersonId !== personId)
      || linked.some(d => d.data()?.[key] !== id || d.data()?.personId !== personId)) throw Error(changed);
    if (target.kind === 'R' && data.fractionalHours > 0) {
      const month = data.startDate.slice(0, 7);
      const pool = data.overrideToAdvance ? 'ADVANCE' : data.leaveType;
      if ((await tx.get(doc(db, C.fractionalSettlements, fractionalSettlementId(personId, month, pool)))).exists()) {
        throw Error('此月零碎假已結算，不能單獨刪除，以免影響其他假單的扣假。');
      }
    }
    const docs = [source, calendar, sync, ...linked].filter(d => d.exists());
    const token = JSON.stringify(docs.map(d => [d.ref.path, d.data()?.revision, d.data()?.updatedAt, d.data()?.state]));
    if (confirmed !== undefined) {
      if (token !== confirmed) throw Error(changed);
      docs.forEach(d => tx.delete(d.ref));
      // 草稿使用者從未看過，不發刪除通知；已送出／已核定／被退回的單據才通知本人
      const shouldNotify = Boolean(actorUid) && (target.kind === 'R' || data.status !== 'DRAFT');
      if (shouldNotify && actorUid) {
        tx.set(doc(collection(db, C.activityNotices)), buildDeleteNotice(target, actorUid));
      }
    }
    return { token, records: linked.length, calendar: calendar.exists(), sync: sync.exists() };
  });
}

export interface BulkDeleteResult { ok: number; failed: { id: string; name: string; reason: string }[] }

/** 連長整批永久刪除測試單：逐張核對關聯資料後刪除並通知本人；擋下的列出原因，不影響其他張 */
export async function deleteTestOrders(
  db: Firestore, targets: readonly CleanupTarget[], onProgress?: (done: number) => void, actorUid?: string,
): Promise<BulkDeleteResult> {
  const res: BulkDeleteResult = { ok: 0, failed: [] };
  let done = 0;
  for (const t of targets) {
    const item = t.kind === 'S' ? t.s : t.r;
    try {
      const preview = await inspectTestOrder(db, t);
      await inspectTestOrder(db, t, preview.token, actorUid);
      res.ok += 1;
    } catch (e) {
      res.failed.push({ id: item.id, name: item.personDisplayName, reason: (e as Error).message });
    }
    done += 1;
    onProgress?.(done);
  }
  return res;
}
