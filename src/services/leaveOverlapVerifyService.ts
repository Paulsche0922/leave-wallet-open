import { collection, getDocsFromServer, query, where, type Firestore } from 'firebase/firestore';
import type { LeaveRecord, LeaveRequest, LeaveType, WeeklyScheduleEntry, YMD } from '../types/models';
import { checkOwnTimeOverlap } from '../utils/overlapAndDeputyChecker';
import { C } from './collections';

const NON_DRAFT = ['AWAITING_REPORT', 'PENDING_HR', 'REJECTED_BY_HR', 'PENDING_COMMANDER', 'APPROVED'];

export interface OverlapDraft {
  leaveType: LeaveType;
  startAt: string;
  endAt: string;
  startDate: YMD;
  endDate: YMD;
  fractionalHours: number;
}

/**
 * 送出前重疊最後核對：不用畫面快取，直接向伺服器重抓此人的排表、請假單、已核准假單，
 * 每段都檢查時間重疊與「一天零碎假最多 3.5 小時」；同批各段彼此也互相檢查。
 * 避免畫面沒更新（例如另一支手機剛送出）時重複送出重疊的假。
 */
export async function assertNoOverlapFromServer(db: Firestore, personId: string, drafts: readonly OverlapDraft[], excludeRequestIds: readonly string[] = []): Promise<void> {
  const byPerson = (c: string) => getDocsFromServer(query(collection(db, c), where('personId', '==', personId)));
  const [reqs, recs, scheds] = await Promise.all([
    byPerson(C.leaveRequests), byPerson(C.leaveRecords),
    getDocsFromServer(query(collection(db, C.weeklySchedules), where('personId', '==', personId), where('status', 'in', NON_DRAFT))),
  ]);
  const requests = reqs.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest);
  const records = recs.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRecord);
  const schedules = scheds.docs.map((d) => ({ id: d.id, ...d.data() }) as WeeklyScheduleEntry);
  const ex = new Set(excludeRequestIds);
  const pseudo: LeaveRequest[] = [];
  for (const [i, d] of drafts.entries()) {
    const all = [...requests, ...pseudo];
    const errs = checkOwnTimeOverlap({
      personId, startAt: d.startAt, endAt: d.endAt, startDate: d.startDate, endDate: d.endDate,
      excludeRequestIds: ex, allSchedules: schedules, allRequests: all, allRecords: records,
    });
    if (errs.length) throw new Error(`送出前核對：${errs.join('；')}（資料已更新，請重新確認）`);
    pseudo.push({ ...d, id: `__draft_${i}`, personId, status: 'PENDING_HR', days: 0 } as unknown as LeaveRequest);
  }
}
