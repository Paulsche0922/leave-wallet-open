import { useEffect, useState } from 'react';
import { collection, doc, getDoc, onSnapshot, query, serverTimestamp, setDoc, where, type Firestore } from 'firebase/firestore';
import { db } from '../config/firebase';
import type { YMD } from '../types/models';
import type { DutyNightOutSetterLabel } from '../utils/nightOutEligibilityEngine';
import { isValidYmd } from '../utils/taipeiTime';
import { C } from './collections';

/**
 * 每日外散宿名單核定（lw_nightout_day_approvals/{date}）：
 * 值星官／值星班長／假參設定好當日勤務禁止 → 「呈報連長」(PENDING) → 連長（或代理管理者）核定 (APPROVED) 後，
 * 其他人當晚才可外散／外宿。核定後再異動只標記 changedAfterApproval，不收回已放行的人。
 */
export interface NightOutDayApproval {
  date: YMD;
  status: 'PENDING' | 'APPROVED';
  submittedByLabel: DutyNightOutSetterLabel | '';
  submittedByName: string;
  approvedByName: string;
  banCount: number;
  changedAfterApproval: boolean;
}

export const needsNightOutDayReview = (a: NightOutDayApproval | null | undefined): boolean =>
  Boolean(a && (a.status === 'PENDING' || a.changedAfterApproval));

function parse(raw: Record<string, unknown> | undefined, date: YMD): NightOutDayApproval | null {
  if (!raw || (raw.status !== 'PENDING' && raw.status !== 'APPROVED')) return null;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    date, status: raw.status,
    submittedByLabel: str(raw.submittedByLabel) as NightOutDayApproval['submittedByLabel'],
    submittedByName: str(raw.submittedByName), approvedByName: str(raw.approvedByName),
    banCount: typeof raw.banCount === 'number' ? raw.banCount : 0,
    changedAfterApproval: raw.changedAfterApproval === true,
  };
}

export function useNightOutDayApproval(date: YMD, enabled: boolean): { approval: NightOutDayApproval | null; loading: boolean } {
  const [state, setState] = useState<{ approval: NightOutDayApproval | null; loading: boolean }>({ approval: null, loading: enabled });
  useEffect(() => {
    if (!enabled || !isValidYmd(date)) { setState({ approval: null, loading: false }); return; }
    setState((s) => ({ ...s, loading: true }));
    return onSnapshot(doc(db, C.nightOutDayApprovals, date),
      (snap) => setState({ approval: parse(snap.data(), date), loading: false }),
      () => setState({ approval: null, loading: false }));
  }, [date, enabled]);
  return state;
}

/** 訂閱今日起所有已呈報或異動待確認的日期（單欄位查詢，免複合索引） */
export function useUpcomingNightOutDayApprovals(fromDate: YMD, enabled: boolean): { list: NightOutDayApproval[]; loading: boolean } {
  const [state, setState] = useState<{ list: NightOutDayApproval[]; loading: boolean }>({ list: [], loading: enabled });
  useEffect(() => {
    if (!enabled || !isValidYmd(fromDate)) { setState({ list: [], loading: false }); return; }
    setState((s) => ({ ...s, loading: true }));
    const q = query(collection(db, C.nightOutDayApprovals), where('date', '>=', fromDate));
    return onSnapshot(q,
      (snap) => {
        const list = snap.docs.map((d) => parse(d.data(), d.id)).filter((x): x is NightOutDayApproval => x !== null)
          .sort((a, b) => a.date.localeCompare(b.date));
        setState({ list, loading: false });
      },
      () => setState({ list: [], loading: false }));
  }, [fromDate, enabled]);
  return state;
}

/** 值星／假參：呈報連長核定今晚外散宿名單（已核定者改標「核定後有異動」） */
export async function submitNightOutDay(firestore: Firestore, opts: {
  date: YMD; current: NightOutDayApproval | null; setterLabel: DutyNightOutSetterLabel | null;
  setterName: string; banCount: number; actorUid: string;
}): Promise<void> {
  if (!opts.setterLabel) throw new Error('僅值星官／值星班長／假參可呈報');
  const approved = opts.current?.status === 'APPROVED';
  await setDoc(doc(firestore, C.nightOutDayApprovals, opts.date), {
    date: opts.date, status: approved ? 'APPROVED' : 'PENDING',
    submittedByLabel: opts.setterLabel, submittedByName: opts.setterName,
    approvedByName: approved ? opts.current!.approvedByName : '',
    banCount: opts.banCount, changedAfterApproval: approved,
    updatedBy: opts.actorUid, updatedAt: serverTimestamp(),
  });
}

/** 連長（或代理管理者）：核定今晚外散宿名單 */
export async function approveNightOutDay(firestore: Firestore, opts: {
  date: YMD; current: NightOutDayApproval | null; approverName: string; banCount: number; actorUid: string;
  /** 沒有現成姓名時，以公開名冊為準（規則會比對） */ approverPersonId?: string;
}): Promise<void> {
  let approverName = opts.approverName;
  if (!approverName && opts.approverPersonId) {
    const r = await getDoc(doc(firestore, C.publicRoster, opts.approverPersonId));
    approverName = String(r.data()?.personDisplayName ?? '');
  }
  if (!approverName) throw new Error('找不到你的名冊姓名，無法核定');
  await setDoc(doc(firestore, C.nightOutDayApprovals, opts.date), {
    date: opts.date, status: 'APPROVED',
    submittedByLabel: opts.current?.submittedByLabel ?? '', submittedByName: opts.current?.submittedByName ?? '',
    approvedByName: approverName, banCount: opts.banCount, changedAfterApproval: false,
    updatedBy: opts.actorUid, updatedAt: serverTimestamp(),
  });
}
