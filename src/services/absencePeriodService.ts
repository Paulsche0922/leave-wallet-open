import { doc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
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

/** 假參／連長直接設定某人的不在營期間（留停、受訓、住院…），並留下說明讓本人收到新消息 */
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
