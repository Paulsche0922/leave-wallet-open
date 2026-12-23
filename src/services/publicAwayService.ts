import { deleteDoc, doc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { diffPublicAway, toPublicAway, type PublicAway } from '../utils/awayRoster';
import { C } from './collections';

/** 公開名冊對齊已核定的假單；逐筆寫，一筆被擋（例如畫面資料較舊）不影響其他筆 */
export async function syncPublicAway(db: Firestore, uid: string, want: readonly PublicAway[], have: readonly PublicAway[]): Promise<{ failed: number }> {
  const { upsert, remove } = diffPublicAway(want, have);
  const done = await Promise.allSettled([
    ...upsert.map((e) => setDoc(doc(db, C.publicAway, e.id), { ...toPublicAway(e), updatedBy: uid, updatedAt: serverTimestamp() })),
    ...remove.map((id) => deleteDoc(doc(db, C.publicAway, id))),
  ]);
  return { failed: done.filter((d) => d.status === 'rejected').length };
}
