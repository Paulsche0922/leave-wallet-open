import { collection, deleteDoc, doc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { C } from './collections';

/** 假參選人群組（常用名單）：存在資料庫，手機與電腦共用；只存人員代號 */
export interface PeopleGroup {
  id: string;
  name: string;
  personIds: string[];
}

export async function savePeopleGroup(db: Firestore, group: { id?: string; name: string; personIds: readonly string[] }, actorUid: string): Promise<string> {
  const name = group.name.trim().slice(0, 30);
  const ids = [...new Set(group.personIds)];
  if (!name) throw new Error('請輸入群組名稱');
  if (ids.length === 0) throw new Error('群組至少要有 1 人');
  const ref = group.id ? doc(db, C.peopleGroups, group.id) : doc(collection(db, C.peopleGroups));
  await setDoc(ref, { name, personIds: ids, updatedBy: actorUid, updatedAt: serverTimestamp() });
  return ref.id;
}

export async function deletePeopleGroup(db: Firestore, id: string): Promise<void> {
  await deleteDoc(doc(db, C.peopleGroups, id));
}
