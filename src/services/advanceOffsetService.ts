import { useSyncExternalStore } from 'react';
import { collection, doc, query, serverTimestamp, setDoc, updateDoc, where, type Firestore, type Query, type Timestamp } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db } from '../config/firebase';
import { C } from './collections';
import { emitActivityNotice } from './activityNoticeService';
import { offsetSummary, offsetTotal, type AdvanceOffset, type OffsetSourceType } from '../utils/advanceOffsetEngine';

/**
 * lw_advance_offsets：預假折抵單（用慰／補／榮還欠的預假）。
 * 本人（或假參代填）送出 PENDING → 連長（或代理複審管理者）核定 APPROVED 才進存摺；可退回或本人撤回。
 * 讀取：幹部看全連、一般人只看自己的（安全規則同樣限制）。
 */
function parse(id: string, d: Record<string, unknown>): AdvanceOffset {
  const st = String(d.status ?? 'PENDING');
  return {
    id, personId: String(d.personId ?? ''), personDisplayName: String(d.personDisplayName ?? ''), year: Number(d.year ?? 0),
    comfort: Number(d.comfort ?? 0), compensatory: Number(d.compensatory ?? 0), honor: Number(d.honor ?? 0),
    status: (['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(st) ? st : 'PENDING') as AdvanceOffset['status'],
    createdBy: String(d.createdBy ?? ''), decidedBy: (d.decidedBy as string | null) ?? null, rejectReason: (d.rejectReason as string | null) ?? null,
    createdAtMs: (d.createdAt as Timestamp | null)?.toMillis?.() ?? Date.now(),
  };
}

// ---- 共用一條訂閱；範圍由登入者決定（幹部＝全連，其他人＝本人） ----
let scope: { all: boolean; personId: string | null } = { all: false, personId: null };
let cache: AdvanceOffset[] = [];
let unsub: (() => void) | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
function open() {
  const col = collection(db, C.advanceOffsets);
  const q: Query | null = scope.all ? col : scope.personId ? query(col, where('personId', '==', scope.personId)) : null;
  if (!q) return;
  unsub = onSnapshot(q, (s) => {
    cache = s.docs.map((d) => parse(d.id, d.data())).sort((a, b) => b.createdAtMs - a.createdAtMs);
    notify();
  }, () => { cache = []; notify(); });
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  if (!unsub) open();
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && unsub) { unsub(); unsub = null; cache = []; }
  };
}
/** 在登入後的最外層呼叫（render 時同步設定，子元件訂閱前就生效） */
export function setAdvanceOffsetScope(all: boolean, personId: string | null) {
  if (scope.all === all && scope.personId === personId) return;
  scope = { all, personId };
  if (unsub) { unsub(); unsub = null; cache = []; if (listeners.size) open(); }
}
const EMPTY: AdvanceOffset[] = [];
export function useAdvanceOffsets(enabled = true): AdvanceOffset[] {
  return useSyncExternalStore(enabled ? subscribe : () => () => {}, () => (enabled ? cache : EMPTY));
}

export async function submitAdvanceOffset(fs: Firestore, opts: {
  personId: string; personDisplayName: string; year: number; pick: Record<OffsetSourceType, number>; actorUid: string;
}): Promise<void> {
  const id = `AO_${opts.personId}_${Date.now().toString(36)}`.slice(0, 120);
  await setDoc(doc(fs, C.advanceOffsets, id), {
    personId: opts.personId, personDisplayName: opts.personDisplayName.replace(/09\d{8}/g, '').slice(0, 40) || '人員', year: opts.year,
    comfort: opts.pick.COMFORT, compensatory: opts.pick.COMPENSATORY, honor: opts.pick.HONOR,
    status: 'PENDING', createdBy: opts.actorUid, decidedBy: null, rejectReason: null,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
}

export async function decideAdvanceOffset(fs: Firestore, o: AdvanceOffset, actorUid: string, decision: 'APPROVED' | 'REJECTED', why = ''): Promise<void> {
  const reason = why.replace(/09\d{8}/g, '').trim().slice(0, 100);
  if (decision === 'REJECTED' && reason.length < 2) throw new Error('退回要寫原因（至少 2 字）');
  await updateDoc(doc(fs, C.advanceOffsets, o.id), {
    status: decision, decidedBy: actorUid, ...(decision === 'REJECTED' ? { rejectReason: reason } : {}), updatedAt: serverTimestamp(),
  });
  await emitActivityNotice(fs, {
    personId: o.personId, personDisplayName: o.personDisplayName, category: decision === 'APPROVED' ? 'APPROVE' : 'CHANGE', actorUid,
    title: decision === 'APPROVED' ? `連長核定預假折抵 ${offsetTotal(o)} 日` : '預假折抵被退回',
    detail: decision === 'APPROVED' ? `${offsetSummary(o)}，已還掉預假 ${offsetTotal(o)} 日` : `原因：${reason}`,
  });
}

export async function cancelAdvanceOffset(fs: Firestore, o: AdvanceOffset): Promise<void> {
  await updateDoc(doc(fs, C.advanceOffsets, o.id), { status: 'CANCELLED', updatedAt: serverTimestamp() });
}
