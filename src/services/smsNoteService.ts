import { collection, deleteDoc, doc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { useEffect, useState } from 'react';
import { db as appDb } from '../config/firebase';
import { C } from './collections';
import { stripPhone } from './activityNoticeService';

/**
 * 值星回報簡訊「簡訊事由」：連長（或代理管理者）核定臨時請假／續假時填寫，
 * 簡訊只顯示這段（例：家中有事），假單原事由（含病因）不外流。文件 ID ＝ LR_{假單ID}。
 */
export const SMS_NOTE_MAX = 30;
export const smsNoteId = (leaveRequestId: string) => `LR_${leaveRequestId}`;

export function cleanSmsNote(raw: string): string {
  return stripPhone(raw).replace(/\s+/g, ' ').trim().slice(0, SMS_NOTE_MAX);
}

export async function saveSmsNote(db: Firestore, opts: { leaveRequestId: string; personId: string; note: string; actorUid: string }) {
  const ref = doc(db, C.smsNotes, smsNoteId(opts.leaveRequestId));
  const note = cleanSmsNote(opts.note);
  if (!note) { await deleteDoc(ref); return; }
  await setDoc(ref, { personId: opts.personId, note, updatedBy: opts.actorUid, updatedAt: serverTimestamp() });
}

/** 簡訊事由對照（LR_ID → 事由）；幹部與當期值星可讀 */
export function useSmsNotes(enabled: boolean): ReadonlyMap<string, string> {
  const [map, setMap] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!enabled) { setMap(new Map()); return; }
    return onSnapshot(collection(appDb, C.smsNotes), (snap) => {
      const m = new Map<string, string>();
      snap.docs.forEach((d) => { const n = d.data().note; if (typeof n === 'string' && n) m.set(d.id, n); });
      setMap(m);
    }, () => setMap(new Map()));
  }, [enabled]);
  return map;
}
