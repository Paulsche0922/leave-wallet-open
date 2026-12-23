import { useEffect, useState } from 'react';
import { collection, doc, query, where } from 'firebase/firestore';
import { onSnapshot } from '../services/syncedSnapshot';
import { db } from '../config/firebase';
import { C } from '../services/collections';
import type {
  FractionalSettlement, LeaveRequest, ReturnBalanceRefillRequest, SeparationDoc, SwapRequest,
} from '../types/models';
import { useCollectionData } from './useLedger';

/** 本人請假／外散宿申請清單（一般同袍僅查詢本人 personId，符合 Firestore Rules） */
export function usePersonLeaveRequests(personId: string | null) {
  const [data, setData] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(Boolean(personId));
  useEffect(() => {
    if (!personId) { setData([]); setLoading(false); return; }
    setLoading(true);
    const q = query(collection(db, C.leaveRequests), where('personId', '==', personId));
    return onSnapshot(
      q,
      (snap) => {
        setData(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
            .sort((a, b) => b.startAt.localeCompare(a.startAt)),
        );
        setLoading(false);
      },
      () => setLoading(false),
    );
  }, [personId]);
  return { data, loading };
}

/** 本人零碎假時池月結紀錄 */
export function usePersonFractionalSettlements(personId: string | null) {
  const [data, setData] = useState<FractionalSettlement[]>([]);
  useEffect(() => {
    if (!personId) { setData([]); return; }
    const q = query(collection(db, C.fractionalSettlements), where('personId', '==', personId));
    return onSnapshot(
      q,
      (snap) => setData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as FractionalSettlement)),
      () => setData([]),
    );
  }, [personId]);
  return data;
}

/** 本人相關之換班／換假申請（合併「我發起」與「邀請我確認」兩條索引查詢，絕不讀取無關第三人資料） */
export function usePersonSwapRequests(personId: string | null) {
  const [asReq, setAsReq] = useState<SwapRequest[]>([]);
  const [asTgt, setAsTgt] = useState<SwapRequest[]>([]);
  useEffect(() => {
    if (!personId) { setAsReq([]); setAsTgt([]); return; }
    const q1 = query(collection(db, C.swapRequests), where('requesterPersonId', '==', personId));
    const q2 = query(collection(db, C.swapRequests), where('targetPersonId', '==', personId));
    const u1 = onSnapshot(q1, (s) => setAsReq(s.docs.map((d) => ({ id: d.id, ...d.data() }) as SwapRequest)), () => setAsReq([]));
    const u2 = onSnapshot(q2, (s) => setAsTgt(s.docs.map((d) => ({ id: d.id, ...d.data() }) as SwapRequest)), () => setAsTgt([]));
    return () => { u1(); u2(); };
  }, [personId]);

  const map = new Map<string, SwapRequest>();
  for (const x of asReq) map.set(x.id, x);
  for (const x of asTgt) map.set(x.id, x);
  return [...map.values()].sort((a, b) => b.id.localeCompare(a.id));
}

/** 本人回鍋復歸攜入假數重填單 */
export function useOwnReturnRefill(personId: string | null) {
  const [docData, setDocData] = useState<ReturnBalanceRefillRequest | null>(null);
  useEffect(() => {
    if (!personId) { setDocData(null); return; }
    return onSnapshot(
      doc(db, C.returnRefills, personId),
      (snap) => setDocData(snap.exists() ? (snap.data() as ReturnBalanceRefillRequest) : null),
      () => setDocData(null),
    );
  }, [personId]);
  return docData;
}

/** 管理端全連訂閱（僅 isStaff === true 時啟用） */
export const useAllLeaveRequests = (enabled: boolean) =>
  useCollectionData<LeaveRequest>(C.leaveRequests, enabled, (id, d) => ({ id, ...d }) as LeaveRequest);

export const useAllFractionalSettlements = (enabled: boolean) =>
  useCollectionData<FractionalSettlement>(C.fractionalSettlements, enabled, (id, d) => ({ id, ...d }) as FractionalSettlement);

export const useAllSeparations = (enabled: boolean) =>
  useCollectionData<SeparationDoc>(C.separations, enabled, (id, d) => ({ ...(d as object), settlementId: id }) as SeparationDoc);

export const useAllReturnRefills = (enabled: boolean) =>
  useCollectionData<ReturnBalanceRefillRequest>(C.returnRefills, enabled, (_id, d) => d as unknown as ReturnBalanceRefillRequest);

export const useAllSwapRequests = (enabled: boolean) =>
  useCollectionData<SwapRequest>(C.swapRequests, enabled, (id, d) => ({ id, ...d }) as SwapRequest);
