import { addDoc, collection, deleteDoc, doc, runTransaction, serverTimestamp, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { useCollectionData } from '../hooks/useLedger';
import { emitActivityNotice } from './activityNoticeService';
import type { Personnel } from '../types/models';
import { resolvePersonAnnualComfortQuota } from '../utils/annualComfortQuotaResolver';
import { C } from './collections';
import type { AbsencePeriod, PersonSeniorityRecord } from '../types/comfortAndCalendarModels';
import { ABSENCE_KIND_LABELS } from '../utils/comfortLeaveEngine';

const md = (d: string) => d.replace(/-/g, '/');
export const describePeriod = (p: AbsencePeriod) => `${ABSENCE_KIND_LABELS[p.kind]} ${md(p.startDate)}～${md(p.endDate)}${p.note ? `（${p.note}）` : ''}`;

/** 影響哪幾年的慰勞假：慰假依「前一年」在營天數計算，所以是期間涵蓋年份的下一年 */
export function affectedComfortYears(p: Pick<AbsencePeriod, 'startDate' | 'endDate'>): number[] {
  const a = Number(p.startDate.slice(0, 4));
  const b = Number(p.endDate.slice(0, 4));
  return Array.from({ length: Math.max(0, b - a) + 1 }, (_, i) => a + i + 1);
}

export function validatePeriod(p: Pick<AbsencePeriod, 'startDate' | 'endDate'>): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(p.endDate)) return '請選擇起訖日期';
  if (p.endDate < p.startDate) return '迄日不可早於起日';
  return null;
}

/** 連長直接設定某人的不在營期間（留停、受訓、住院…），並留下說明讓本人收到新消息；假參請用 submitAbsenceRequest 呈核 */
export async function saveAbsencePeriods(db: Firestore, opts: {
  personId: string; record: PersonSeniorityRecord | null; absencePeriods: AbsencePeriod[]; note: string; actorUid: string;
}): Promise<void> {
  await setDoc(doc(db, C.absenceRecords, opts.personId), {
    personId: opts.personId,
    priorSegments: opts.record?.priorSegments ?? [],
    absencePeriods: opts.absencePeriods,
    lastChangeNote: opts.note.slice(0, 300),
    updatedBy: opts.actorUid,
    updatedAt: serverTimestamp(),
  });
}

/** lw_absence_requests：假參呈核新增或刪除一段不在營期間，連長核定才寫入 lw_absence_records */
export interface AbsenceRequest {
  id: string;
  personId: string;
  personDisplayName: string;
  action: 'ADD' | 'DELETE';
  period: AbsencePeriod;
  /** 呈核當下的慰勞假影響（核定卡片會用現況重算） */
  effect: string;
  status: 'PENDING' | 'APPROVED' | 'RETURNED';
  returnReason: string;
  proposedBy: string;
}
export const ABSENCE_ACTION_LABEL = { ADD: '新增', DELETE: '刪除' } as const;
export const useAbsenceRequests = (enabled: boolean) =>
  useCollectionData<AbsenceRequest>(C.absenceRequests, enabled, (id, d) => ({ id, ...d }) as unknown as AbsenceRequest).data;

/** 套用一筆異動：同一段（id 相同）以新的為準 */
export function applyAbsenceChange(periods: readonly AbsencePeriod[], r: Pick<AbsenceRequest, 'action' | 'period'>): AbsencePeriod[] {
  const rest = periods.filter((p) => p.id !== r.period.id);
  return (r.action === 'ADD' ? [...rest, r.period] : rest).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** 改動前後慰勞假天數比較（只列受影響年度；同一段改日期時，舊期間影響的年度也列） */
export function comfortEffect(person: Personnel | null, record: PersonSeniorityRecord | null, r: Pick<AbsenceRequest, 'action' | 'period'>): string {
  const before = record?.absencePeriods ?? [];
  const priorSegments = record?.priorSegments ?? [];
  const old = before.find((p) => p.id === r.period.id);
  const years = [...new Set([r.period, ...(old ? [old] : [])].flatMap(affectedComfortYears))].sort();
  const quota = (year: number, absencePeriods: AbsencePeriod[]) => resolvePersonAnnualComfortQuota({ year, person, seniorityRecord: { priorSegments, absencePeriods } }).quota ?? '—';
  const after = applyAbsenceChange(before, r);
  return years.map((y) => `${y} 年慰勞假 ${quota(y, before)} → ${quota(y, after)} 日`).join('、');
}

export async function submitAbsenceRequest(db: Firestore, uid: string, r: Pick<AbsenceRequest, 'personId' | 'personDisplayName' | 'action' | 'period' | 'effect'>): Promise<void> {
  const { id, kind, startDate, endDate, returnDate, note } = r.period;
  await addDoc(collection(db, C.absenceRequests), {
    personId: r.personId, personDisplayName: r.personDisplayName.slice(0, 40), action: r.action,
    period: { id, kind, startDate, endDate, returnDate: returnDate ?? null, note: note.slice(0, 100) },
    effect: r.effect.slice(0, 200), status: 'PENDING', returnReason: '', proposedBy: uid, decidedBy: null, updatedBy: uid, updatedAt: serverTimestamp(),
  });
}
/** 假參撤回待核定的呈核，或收掉已看過的退回 */
export const removeAbsenceRequest = (db: Firestore, id: string) => deleteDoc(doc(db, C.absenceRequests, id));

/** 連長核定：同一交易內寫入不在營期間並結案（以伺服器上最新的期間為準） */
export async function approveAbsenceRequest(db: Firestore, uid: string, r: AbsenceRequest, person: Personnel | null): Promise<void> {
  await runTransaction(db, async (tx) => {
    const reqRef = doc(db, C.absenceRequests, r.id);
    const recRef = doc(db, C.absenceRecords, r.personId);
    const [req, snap] = [await tx.get(reqRef), await tx.get(recRef)];
    if (req.data()?.status !== 'PENDING') throw new Error('這筆已經處理過，或假參已撤回');
    const rec = snap.exists() ? (snap.data() as PersonSeniorityRecord) : null;
    const effect = comfortEffect(person, rec, r);
    tx.set(recRef, {
      personId: r.personId, priorSegments: rec?.priorSegments ?? [], absencePeriods: applyAbsenceChange(rec?.absencePeriods ?? [], r),
      lastChangeNote: `連長核定${ABSENCE_ACTION_LABEL[r.action]}：${describePeriod(r.period)}；${effect}`.slice(0, 300),
      updatedBy: uid, updatedAt: serverTimestamp(),
    });
    tx.update(reqRef, { status: 'APPROVED', decidedBy: uid, updatedBy: uid, updatedAt: serverTimestamp() });
  });
  await decisionNotice(db, uid, r, '連長核定');
}
export async function returnAbsenceRequest(db: Firestore, uid: string, r: AbsenceRequest, reason: string): Promise<void> {
  await updateDoc(doc(db, C.absenceRequests, r.id), { status: 'RETURNED', returnReason: reason.trim().slice(0, 100), decidedBy: uid, updatedBy: uid, updatedAt: serverTimestamp() });
  await decisionNotice(db, uid, r, '連長退回');
}
// 值星也看得到異動通知：不寫種類，避免露出住院、育嬰等私事
const decisionNotice = (db: Firestore, uid: string, r: AbsenceRequest, verb: string) => emitActivityNotice(db, {
  personId: 'UNIT', personDisplayName: '全連', category: 'CHANGE', actorUid: uid,
  title: `${verb}不在營期間${ABSENCE_ACTION_LABEL[r.action]}`, detail: r.personDisplayName,
});
