import { useSyncExternalStore } from 'react';
import { collection, deleteDoc, doc, serverTimestamp, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db } from '../config/firebase';
import { emitActivityNotice, fmtMd } from './activityNoticeService';
import { C } from './collections';
import { setEarlyReleaseRegistry, type EarlyRelease } from '../utils/earlyReleaseEngine';
import type { YMD } from '../types/models';

/** lw_early_release/{日期}：全連提早放假（假參／管理者提議 → 連長核定；連長可直接核定） */
let cache: EarlyRelease[] = [];
let unsub: (() => void) | null = null;
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  if (!unsub) {
    unsub = onSnapshot(collection(db, C.earlyRelease), (s) => {
      cache = s.docs.map((d) => d.data() as EarlyRelease).sort((a, b) => a.date.localeCompare(b.date));
      setEarlyReleaseRegistry(cache);
      listeners.forEach((l) => l());
    }, () => { cache = []; setEarlyReleaseRegistry([]); listeners.forEach((l) => l()); });
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && unsub) { unsub(); unsub = null; cache = []; setEarlyReleaseRegistry([]); }
  };
}
const EMPTY: EarlyRelease[] = [];
export function useEarlyReleases(enabled = true): EarlyRelease[] {
  const data = useSyncExternalStore(enabled ? subscribe : () => () => {}, () => (enabled ? cache : EMPTY));
  return data;
}

const clean = (s: string) => s.replace(/09\d{8}/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** 提議或直接核定（canApprove＝連長或代理複審管理者） */
export async function saveEarlyRelease(fs: Firestore, uid: string, opts: { date: YMD; departTime: string; note: string; canApprove: boolean }) {
  await setDoc(doc(fs, C.earlyRelease, opts.date), {
    date: opts.date, departTime: opts.departTime, note: clean(opts.note),
    status: opts.canApprove ? 'APPROVED' : 'PENDING', proposedBy: uid, approvedBy: opts.canApprove ? uid : null,
    updatedBy: uid, updatedAt: serverTimestamp(),
  });
}
/** 核定提議（可順便改時間），或修改已核定的時間 */
export async function decideEarlyRelease(fs: Firestore, uid: string, r: EarlyRelease, departTime: string) {
  await updateDoc(doc(fs, C.earlyRelease, r.date), { status: 'APPROVED', approvedBy: uid, departTime, updatedBy: uid, updatedAt: serverTimestamp() });
  await notice(fs, uid, r.date, r.status === 'PENDING' ? '連長核定全連提早放假' : '連長修改全連提早放假時間', r.departTime === departTime ? `${departTime} 放假，不扣假` : `${r.departTime} 改成 ${departTime} 放假，不扣假`);
}
/** 核定人退回提議，或刪除已核定的那一天 */
export async function dropEarlyRelease(fs: Firestore, uid: string, r: EarlyRelease) {
  await removeEarlyRelease(fs, r.date);
  await notice(fs, uid, r.date, r.status === 'PENDING' ? '連長退回全連提早放假提議' : '連長刪除全連提早放假', '維持原本的放假時間');
}
const notice = (fs: Firestore, uid: string, date: YMD, title: string, detail: string) => emitActivityNotice(fs, {
  personId: 'UNIT', personDisplayName: '全連', category: 'CHANGE', title: `${title}（${fmtMd(date)}）`, detail, actorUid: uid,
});
export async function removeEarlyRelease(fs: Firestore, date: YMD) {
  await deleteDoc(doc(fs, C.earlyRelease, date));
}
