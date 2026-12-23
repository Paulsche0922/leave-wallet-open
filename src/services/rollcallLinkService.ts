import { useEffect, useState } from 'react';
import { collection, doc, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db as appDb } from '../config/firebase';
import type { Personnel } from '../types/models';
import { C } from './collections';
import { rollcallLinkDoc } from './docBuilders';

/** 點名簿對應鏡像：personId → 點名簿人員 ID（null＝未對應）；loaded＝已讀完 */
export function useRollcallLinks(enabled: boolean) {
  const [s, setS] = useState<{ map: ReadonlyMap<string, string | null>; loaded: boolean }>({ map: new Map(), loaded: false });
  useEffect(() => {
    if (!enabled) { setS({ map: new Map(), loaded: false }); return; }
    return onSnapshot(collection(appDb, C.rollcallLinks),
      (snap) => setS({ map: new Map(snap.docs.map((d) => [d.id, (d.data().rollcallPersonId as string | null) ?? null])), loaded: true }),
      () => setS({ map: new Map(), loaded: true }));
  }, [enabled]);
  return s;
}

/**
 * 連長／假參開「點名簿對應」時自動把鏡像補齊到與人員主檔一致（匯入、自助開通時記下的點名簿 ID 也會同步過來）。
 * 每批 8 筆（規則每筆要回查主檔，批次查詢上限 20 次），只寫有差異的。
 */
export async function reconcileRollcallLinks(
  firestore: Firestore, personnel: readonly Personnel[], links: ReadonlyMap<string, string | null>, actorUid: string,
): Promise<number> {
  const todo = personnel.filter((p) => {
    const want = p.rollcallPersonId ?? null;
    return links.has(p.personId) ? links.get(p.personId) !== want : want !== null;
  });
  for (let i = 0; i < todo.length; i += 8) {
    const b = writeBatch(firestore);
    for (const p of todo.slice(i, i + 8)) b.set(doc(firestore, C.rollcallLinks, p.personId), rollcallLinkDoc(p.rollcallPersonId ?? null, actorUid));
    await b.commit();
  }
  return todo.length;
}

/** 值星官／值星班長、假參、連長確認／變更對應：一人一批（主檔＋鏡像同批寫入），回傳實際失敗原因 */
export async function dutyConfirmRollcallLinks(
  firestore: Firestore, pairs: readonly { personId: string; rollcallPersonId: string | null; label: string }[], actorUid: string,
): Promise<{ ok: string[]; failed: string[]; errors: string[] }> {
  const ok: string[] = []; const failed: string[] = []; const errors: string[] = [];
  for (const p of pairs) {
    try {
      const b = writeBatch(firestore);
      b.update(doc(firestore, C.personnel, p.personId), { rollcallPersonId: p.rollcallPersonId, updatedAt: serverTimestamp(), updatedBy: actorUid });
      b.set(doc(firestore, C.rollcallLinks, p.personId), rollcallLinkDoc(p.rollcallPersonId, actorUid));
      await b.commit();
      ok.push(p.label);
    } catch (e) {
      failed.push(p.label);
      const code = (e as { code?: string }).code;
      errors.push(`${p.label}（${code === 'permission-denied' ? '權限不足，請確認目前為值星／假參／連長' : (e as Error).message}）`);
    }
  }
  return { ok, failed, errors };
}
