import { useEffect, useState } from 'react';
import { collection, doc, query, serverTimestamp, setDoc, where, type Firestore } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db as defaultDb } from '../config/firebase';
import type { DutyReturnCheckoff, YMD } from '../types/models';
import { nowIsoTaipei } from '../utils/taipeiTime';
import { C } from './collections';

/**
 * 值星官／值星班長收假現場清點打勾服務（lw_duty_checkoffs/{date}_{personId}）：
 * - 僅記錄當日各收假梯次人員現場是否已返營清點，與點名簿正式點名完全隔離（不覆蓋點名簿 reports/history）。
 * - 權限由 firestore.rules 嚴格限制為 isStaff() || isOnDuty()；一般非值星同袍讀寫一律 403 拒絕。
 */
export function dutyCheckoffDocId(date: YMD, personId: string): string {
  return `${date}_${personId}`;
}

export async function toggleDutyReturnCheckoff(
  db: Firestore,
  opts: {
    date: YMD;
    personId: string;
    personDisplayName: string;
    department: string;
    returnClock: string;
    checked: boolean;
    actorUid: string;
    nowIso?: string;
  },
): Promise<void> {
  const id = dutyCheckoffDocId(opts.date, opts.personId);
  const checkedAt = opts.checked ? (opts.nowIso ?? nowIsoTaipei()) : null;
  await setDoc(doc(db, C.dutyCheckoffs, id), {
    date: opts.date,
    personId: opts.personId,
    personDisplayName: opts.personDisplayName,
    department: opts.department,
    returnClock: opts.returnClock,
    checked: opts.checked,
    checkedAt,
    updatedBy: opts.actorUid,
    updatedAt: serverTimestamp(),
  });
}

export function useDutyCheckoffsForDate(date: YMD, enabled: boolean): ReadonlyMap<string, DutyReturnCheckoff> {
  const [map, setMap] = useState<ReadonlyMap<string, DutyReturnCheckoff>>(() => new Map());
  useEffect(() => {
    if (!enabled || !date) {
      setMap(new Map());
      return;
    }
    const q = query(collection(defaultDb, C.dutyCheckoffs), where('date', '==', date));
    return onSnapshot(
      q,
      (snap) => {
        const next = new Map<string, DutyReturnCheckoff>();
        for (const d of snap.docs) {
          next.set(d.id, { id: d.id, ...d.data() } as DutyReturnCheckoff);
        }
        setMap(next);
      },
      () => setMap(new Map()),
    );
  }, [date, enabled]);
  return map;
}
