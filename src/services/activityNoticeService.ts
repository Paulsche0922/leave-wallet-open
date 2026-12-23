import { useEffect, useState } from 'react';
import { addDoc, collection, limit, orderBy, query, serverTimestamp, where, type Firestore, type Timestamp } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db } from '../config/firebase';
import { C } from './collections';

/**
 * 連隊異動通知（去敏摘要，通知本人、假參、值星、連長）：
 * - 四大類：人員異動（PERSONNEL）、刪除請假（DELETE）、變更請假（CHANGE）、核准請假（APPROVE）
 * - 嚴禁寫入手機號碼、病假病因、假別餘額或處分細節，確保當期值星可安全檢視。
 */
export type ActivityCategory = 'PERSONNEL' | 'DELETE' | 'CHANGE' | 'APPROVE';

export interface ActivityNotice {
  id: string;
  personId: string;
  personDisplayName: string;
  category: ActivityCategory;
  title: string;
  detail: string;
  createdBy: string;
  updatedBy: string;
  updatedAt?: Timestamp | null;
  atMs: number;
}

export interface ActivityNoticeInput {
  personId: string;
  personDisplayName: string;
  category: ActivityCategory;
  title: string;
  detail: string;
  actorUid: string;
}

export const ACTIVITY_CATEGORY_META: Record<ActivityCategory, { label: string; tone: 'violet' | 'red' | 'amber' | 'green'; icon: string }> = {
  PERSONNEL: { label: '人員異動', tone: 'violet', icon: '👤' },
  DELETE: { label: '刪除請假', tone: 'red', icon: '🗑️' },
  CHANGE: { label: '變更請假', tone: 'amber', icon: '✏️' },
  APPROVE: { label: '核准請假', tone: 'green', icon: '✅' },
};

const CATEGORIES = new Set<ActivityCategory>(['PERSONNEL', 'DELETE', 'CHANGE', 'APPROVE']);
export const stripPhone = (s: string) => s.replace(/09\d{8}/g, '[已遮蔽]');
export const fmtMd = (d: string | null | undefined) => (d ? d.slice(5).replace('-', '/') : '');
export const fmtRangeMd = (a?: string | null, b?: string | null) => (a && b && a !== b ? `${fmtMd(a)}～${fmtMd(b)}` : fmtMd(a ?? b));

export function buildActivityNoticeData(input: ActivityNoticeInput) {
  return {
    personId: (input.personId || 'UNIT').slice(0, 64),
    personDisplayName: (stripPhone(input.personDisplayName.trim()) || '人員').slice(0, 40),
    category: input.category,
    title: (stripPhone(input.title.trim()) || '異動通知').slice(0, 100),
    detail: stripPhone(input.detail.trim()).slice(0, 200),
    createdBy: input.actorUid,
    updatedBy: input.actorUid,
    updatedAt: serverTimestamp(),
  };
}

/** 業務寫入成功後送出通知（失敗只記警告，不反過來讓已完成的異動顯示失敗；永久刪除改在交易內原子寫入） */
export async function emitActivityNotice(firestore: Firestore, input: ActivityNoticeInput): Promise<void> {
  try {
    await addDoc(collection(firestore, C.activityNotices), buildActivityNoticeData(input));
  } catch (e) {
    console.warn('[activityNotice]', e);
  }
}

export const activitySeenKey = (uid: string) => `lw_seen_activity_${uid}`;
export const readActivitySeen = (uid: string) => Number(localStorage.getItem(activitySeenKey(uid))) || Date.now() - 7 * 86400000;
export function markActivitySeen(uid: string) {
  localStorage.setItem(activitySeenKey(uid), String(Date.now()));
  window.dispatchEvent(new Event('lw-activity-seen'));
}

export function filterUnreadActivity(list: readonly ActivityNotice[], uid: string, sinceMs: number): ActivityNotice[] {
  return list.filter((n) => n.atMs > sinceMs && n.createdBy !== uid);
}

/** 異動通知只列近 3 日（剛寫入、時間戳尚未回填的照列），避免訊息太長 */
export const NOTICE_WINDOW_DAYS = 3;
const withinNoticeWindow = (x: ActivityNotice, days = NOTICE_WINDOW_DAYS) => x.atMs === 0 || x.atMs >= Date.now() - days * 86400000;

function parse(id: string, d: Record<string, unknown>): ActivityNotice | null {
  if (!CATEGORIES.has(d.category as ActivityCategory) || typeof d.personId !== 'string') return null;
  const ts = d.updatedAt as { toMillis?: () => number } | null | undefined;
  return {
    id,
    personId: d.personId,
    personDisplayName: String(d.personDisplayName ?? ''),
    category: d.category as ActivityCategory,
    title: String(d.title ?? ''),
    detail: String(d.detail ?? ''),
    createdBy: String(d.createdBy ?? ''),
    updatedBy: String(d.updatedBy ?? ''),
    updatedAt: (d.updatedAt as Timestamp | null) ?? null,
    atMs: ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0,
  };
}

/** 連長、假參、管理者、副管理者、當期值星：訂閱全連最近 60 筆、近 3 日內的去敏異動通知（單欄位排序免複合索引） */
export function useAllActivityNotices(enabled: boolean): ActivityNotice[] {
  const [data, setData] = useState<ActivityNotice[]>([]);
  useEffect(() => {
    if (!enabled) { setData([]); return; }
    const q = query(collection(db, C.activityNotices), orderBy('updatedAt', 'desc'), limit(60));
    return onSnapshot(q, (snap) => {
      setData(snap.docs.map((d) => parse(d.id, d.data())).filter((x): x is ActivityNotice => x !== null && withinNoticeWindow(x)));
    }, () => setData([]));
  }, [enabled]);
  return data;
}

/** 使用者本人：只讀自己的異動通知 */
export function usePersonActivityNotices(personId: string | null, days = NOTICE_WINDOW_DAYS): ActivityNotice[] {
  const [data, setData] = useState<ActivityNotice[]>([]);
  useEffect(() => {
    if (!personId) { setData([]); return; }
    const q = query(collection(db, C.activityNotices), where('personId', '==', personId));
    return onSnapshot(q, (snap) => {
      setData(snap.docs.map((d) => parse(d.id, d.data())).filter((x): x is ActivityNotice => x !== null && withinNoticeWindow(x, days)));
    }, () => setData([]));
  }, [personId, days]);
  return data;
}
