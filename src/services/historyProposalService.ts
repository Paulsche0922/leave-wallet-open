import { collection, doc, getDocFromServer, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { LEAVE_TYPES } from '../constants/leaveTypes';
import type { HistoryEntry } from '../types/models';
import { C } from './collections';
import { commitGroupsInChunks, type BatchReport, type WriteGroup } from './firestoreBatchWriter';
import { deleteHistory, importHistory } from './ledgerService';
import { emitActivityNotice } from './activityNoticeService';

/**
 * 補登已休假送審單（lw_history_proposals/{id}）：
 * 假參／管理者補登或修改「已休日數」不直接改存摺，而是送一張單給連長；連長核定時才寫入補登紀錄。
 * - sets：要新增／改成的補登紀錄（年度合計或日期明細）
 * - deletes：要刪除的補登紀錄 id
 */
export type HistoryProposalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export interface HistoryProposal {
  id: string;
  personId: string;
  personDisplayName: string;
  year: number;
  /** prevDays：送出時看到的原日數（null＝原本沒有），核定時存摺若已變動就擋下 */
  sets: (HistoryEntry & { prevDays?: number | null })[];
  deletes: string[];
  summaryText: string;
  note: string;
  status: HistoryProposalStatus;
  createdBy: string;
  reviewedBy: string | null;
  rejectReason: string | null;
}

/** 單張最多筆數（超過自動拆成多張） */
export const PROPOSAL_MAX_ITEMS = 100;

export function describeEntry(e: Pick<HistoryEntry, 'year' | 'leaveType' | 'kind' | 'days' | 'startDate' | 'endDate'> & { prevDays?: number | null }): string {
  const label = LEAVE_TYPES[e.leaveType]?.label ?? e.leaveType;
  const from = e.prevDays !== undefined && e.prevDays !== null ? `${e.prevDays} → ` : '';
  return e.kind === 'SUMMARY' ? `${e.year} 年${label} 已休 ${from}${e.days} 日` : `${label} ${e.startDate}～${e.endDate}（${e.days} 日）`;
}

function proposalDoc(p: Omit<HistoryProposal, 'id' | 'status' | 'reviewedBy' | 'rejectReason'>) {
  return {
    ...p,
    sets: p.sets.map((e) => ({ ...e, note: e.note ?? '', ...(e.prevDays !== undefined ? { prevDays: e.prevDays } : {}) })),
    summaryText: p.summaryText.slice(0, 500),
    note: p.note.slice(0, 200),
    status: 'PENDING', reviewedBy: null, rejectReason: null,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };
}

/** 送審（依人員分組，每張最多 PROPOSAL_MAX_ITEMS 筆，自動分批寫入；人數不設上限） */
export async function submitHistoryProposals(
  db: Firestore,
  input: { sets: readonly (HistoryEntry & { prevDays?: number | null })[]; deletes?: readonly { id: string; personId: string; text: string }[]; note: string; nameOf: (personId: string) => string },
  actorUid: string,
  onProgress?: (d: number, t: number) => void,
): Promise<BatchReport> {
  const byPerson = new Map<string, { sets: HistoryProposal['sets']; deletes: { id: string; text: string }[] }>();
  for (const e of input.sets) {
    const g = byPerson.get(e.personId) ?? { sets: [], deletes: [] };
    g.sets.push(e); byPerson.set(e.personId, g);
  }
  for (const d of input.deletes ?? []) {
    const g = byPerson.get(d.personId) ?? { sets: [], deletes: [] };
    g.deletes.push({ id: d.id, text: d.text }); byPerson.set(d.personId, g);
  }
  const groups: WriteGroup[] = [];
  for (const [personId, g] of byPerson) {
    const items = [...g.sets.map((s) => ({ s })), ...g.deletes.map((d) => ({ d }))];
    for (let i = 0; i < items.length; i += PROPOSAL_MAX_ITEMS) {
      const part = items.slice(i, i + PROPOSAL_MAX_ITEMS);
      const sets = part.flatMap((x) => ('s' in x ? [x.s] : []));
      const dels = part.flatMap((x) => ('d' in x ? [x.d] : []));
      const ref = doc(collection(db, C.historyProposals));
      const summaryText = [...sets.map(describeEntry), ...dels.map((d) => `刪除：${d.text}`)].join('、');
      groups.push({
        key: ref.id,
        ops: [{ type: 'set', ref, data: proposalDoc({
          personId, personDisplayName: input.nameOf(personId).slice(0, 40), year: sets[0]?.year ?? new Date().getFullYear(),
          sets, deletes: dels.map((d) => d.id), summaryText, note: input.note, createdBy: actorUid,
        }) }],
      });
    }
  }
  return commitGroupsInChunks(db, groups, { onProgress });
}

/** 連長核定：先寫入／刪除補登紀錄，再把送審單標為已核定 */
export async function approveHistoryProposal(db: Firestore, p: HistoryProposal, actorUid: string): Promise<void> {
  if (p.status !== 'PENDING') throw new Error('這張送審單已處理過');
  // 送出後存摺若已被改過（例如連長直接補登、另一張單先核定），就不覆蓋，請假參重送
  for (const e of p.sets) {
    if (e.prevDays === undefined) continue;
    const cur = await getDocFromServer(doc(db, C.history, e.id));
    const now = cur.exists() ? Number(cur.data().days) : null;
    if (now !== e.prevDays) throw new Error(`${p.personDisplayName}：${describeEntry({ ...e, prevDays: undefined })} 送出後存摺已變動（目前 ${now ?? 0} 日），請退回讓假參重新送`);
  }
  if (p.sets.length) {
    const r = await importHistory(db, p.sets, actorUid);
    if (r.failureCount) throw new Error(`寫入補登紀錄失敗：${r.failures[0].error}`);
  }
  for (const id of p.deletes) await deleteHistory(db, id);
  const b = writeBatch(db);
  b.update(doc(db, C.historyProposals, p.id), { status: 'APPROVED', reviewedBy: actorUid, updatedAt: serverTimestamp() });
  await b.commit();
  await emitActivityNotice(db, {
    personId: p.personId, personDisplayName: p.personDisplayName, category: 'APPROVE',
    title: `補登已休假已核定（${p.year} 年）`,
    detail: '已寫入個人存摺補登紀錄', actorUid,
  });
}

export async function rejectHistoryProposal(db: Firestore, p: HistoryProposal, actorUid: string, reason: string): Promise<void> {
  const why = reason.trim();
  if (why.length < 2) throw new Error('請填寫退回原因（至少 2 字）');
  const b = writeBatch(db);
  b.update(doc(db, C.historyProposals, p.id), { status: 'REJECTED', reviewedBy: actorUid, rejectReason: why.slice(0, 200), updatedAt: serverTimestamp() });
  await b.commit();
}

export async function cancelHistoryProposal(db: Firestore, p: HistoryProposal): Promise<void> {
  const b = writeBatch(db);
  b.update(doc(db, C.historyProposals, p.id), { status: 'CANCELLED', updatedAt: serverTimestamp() });
  await b.commit();
}
