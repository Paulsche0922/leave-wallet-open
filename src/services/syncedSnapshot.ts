import {
  onSnapshot as rawOnSnapshot, type DocumentData, type DocumentReference, type DocumentSnapshot,
  type FirestoreError, type Query, type QuerySnapshot, type Unsubscribe,
} from 'firebase/firestore';

/**
 * 手機有快取（省讀取額度）後用的訂閱：只交出「伺服器確認過」的資料。
 * 快取裡的舊資料或只有一部分的資料不會送到畫面，背景自動扣假、同步名冊才不會拿舊資料做事。
 */
export function onSnapshot<T = DocumentData>(ref: Query<T>, next: (s: QuerySnapshot<T>) => void, error?: (e: FirestoreError) => void): Unsubscribe;
export function onSnapshot<T = DocumentData>(ref: DocumentReference<T>, next: (s: DocumentSnapshot<T>) => void, error?: (e: FirestoreError) => void): Unsubscribe;
export function onSnapshot(ref: unknown, next: (s: never) => void, error?: (e: FirestoreError) => void): Unsubscribe {
  let first = true;
  let dirty = false; // 沒交出去的快取快照裡有變動：下一次伺服器快照要補交
  return rawOnSnapshot(ref as Query, { includeMetadataChanges: true }, (s) => {
    const changed = typeof s.docChanges === 'function' ? s.docChanges().length > 0 : true;
    if (s.metadata.fromCache) { dirty = dirty || changed; return; }
    if (!first && !changed && !dirty) return;
    first = false; dirty = false;
    next(s as never);
  }, error);
}
