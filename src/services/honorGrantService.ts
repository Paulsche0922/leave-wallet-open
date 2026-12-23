import { useSyncExternalStore } from 'react';
import { collection, doc, getDoc, getDocsFromServer, query, serverTimestamp, where, writeBatch, type Firestore, type Timestamp } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db } from '../config/firebase';
import { C } from './collections';
import { emitActivityNotice } from './activityNoticeService';

/**
 * 連長核給榮譽假（額度池增加要透明）：
 * - 每筆核給寫一張公開的核給單（lw_honor_grants，全連登入者都看得到：誰、幾日、為什麼），
 *   同時把此人當年度的榮譽假池（lw_honor_pools，存摺與安全規則都用它算可用額度）加上同樣日數。
 * - 只有連長能核給或撤銷，事由必填；核給後全連開 App 會看到鼓勵畫面。
 */
export const HONOR_REASON_PRESETS = [
  { key: 'RECRUIT', icon: '🎖️', label: '招募有功' },
  { key: 'PROJECT', icon: '📋', label: '專案有功' },
  { key: 'INSPECTION', icon: '🔍', label: '督導績優' },
  { key: 'TRAINING', icon: '🎯', label: '演訓測驗優異' },
  { key: 'CONTEST', icon: '🏆', label: '競賽獲獎' },
  { key: 'BRAVE', icon: '🦸', label: '見義勇為' },
  { key: 'SERVICE', icon: '🤝', label: '服務熱忱' },
  { key: 'OTHER', icon: '✨', label: '其他獎勵' },
] as const;
export type HonorReasonKey = (typeof HONOR_REASON_PRESETS)[number]['key'];
export const HONOR_DAY_PRESETS = [0.5, 1, 2, 3] as const;
export const honorPreset = (k: string) => HONOR_REASON_PRESETS.find((p) => p.key === k) ?? HONOR_REASON_PRESETS[HONOR_REASON_PRESETS.length - 1];

export interface HonorGrant {
  id: string;
  personId: string;
  personDisplayName: string;
  department: string;
  year: number;
  days: number;
  category: HonorReasonKey;
  reason: string;
  status: 'ACTIVE' | 'REVOKED';
  grantedByName: string;
  revokeReason?: string;
  createdAtMs: number;
}

export const honorPoolId = (personId: string, year: number) => `${personId}_${year}`;
const cleanText = (s: string, max: number) => s.replace(/09\d{8}/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

function parseGrant(id: string, d: Record<string, unknown>): HonorGrant {
  return {
    id, personId: String(d.personId ?? ''), personDisplayName: String(d.personDisplayName ?? ''), department: String(d.department ?? ''),
    year: Number(d.year ?? 0), days: Number(d.days ?? 0), category: (d.category as HonorReasonKey) ?? 'OTHER', reason: String(d.reason ?? ''),
    status: d.status === 'REVOKED' ? 'REVOKED' : 'ACTIVE', grantedByName: String(d.grantedByName ?? '連長'),
    ...(d.revokeReason ? { revokeReason: String(d.revokeReason) } : {}),
    createdAtMs: (d.createdAt as Timestamp | null)?.toMillis?.() ?? Date.now(),
  };
}

/** 存摺用：某人某年度已生效的核給日數合計 */
export function honorGrantedDays(grants: readonly Pick<HonorGrant, 'personId' | 'year' | 'days' | 'status'>[], personId: string, year: number): number {
  return grants.filter((g) => g.personId === personId && g.year === year && g.status === 'ACTIVE')
    .reduce((n, g) => Math.round((n + g.days) * 2) / 2, 0);
}

export async function grantHonorLeave(firestore: Firestore, opts: {
  people: readonly { personId: string; personDisplayName: string; department: string }[];
  year: number; days: number; category: HonorReasonKey; reason: string; actor: { uid: string; name: string };
}): Promise<number> {
  const reason = cleanText(opts.reason, 60);
  if (!HONOR_DAY_PRESETS.includes(opts.days as never) && !(opts.days >= 0.5 && opts.days <= 10 && opts.days * 2 === Math.floor(opts.days * 2))) throw new Error('榮譽假日數需為 0.5～10 日，以 0.5 日為單位');
  if (reason.length < 2) throw new Error('請填寫獎勵事由（至少 2 字），全連都會看到');
  if (opts.people.length === 0) throw new Error('請先點選要核給的人');
  const stamp = Date.now().toString(36);
  // 每人 2 筆寫入（核給單＋假池），每批 400 筆以內
  for (let i = 0; i < opts.people.length; i += 200) {
    const chunk = opts.people.slice(i, i + 200);
    const pools = await Promise.all(chunk.map((p) => getDoc(doc(firestore, C.honorPools, honorPoolId(p.personId, opts.year)))));
    const b = writeBatch(firestore);
    chunk.forEach((p, k) => {
      const gid = `HG_${stamp}_${p.personId}`.slice(0, 120);
      const before = pools[k].exists() ? Number(pools[k].data()!.grantedDays ?? 0) : 0;
      b.set(doc(firestore, C.honorGrants, gid), {
        personId: p.personId, personDisplayName: cleanText(p.personDisplayName, 40) || '人員', department: cleanText(p.department, 20) || '未分組',
        year: opts.year, days: opts.days, category: opts.category, reason, status: 'ACTIVE',
        grantedBy: opts.actor.uid, grantedByName: cleanText(opts.actor.name, 40) || '連長',
        createdAt: serverTimestamp(), updatedBy: opts.actor.uid, updatedAt: serverTimestamp(),
      });
      b.set(doc(firestore, C.honorPools, honorPoolId(p.personId, opts.year)), {
        personId: p.personId, year: opts.year, grantedDays: Math.round((before + opts.days) * 2) / 2, lastGrantId: gid,
        updatedBy: opts.actor.uid, updatedAt: serverTimestamp(),
      });
    });
    await b.commit();
  }
  const label = honorPreset(opts.category).label;
  for (const p of opts.people) {
    await emitActivityNotice(firestore, {
      personId: p.personId, personDisplayName: p.personDisplayName, category: 'APPROVE',
      title: `🏅 連長核給榮譽假 ${opts.days} 日（${label}）`, detail: `${reason}｜${opts.year} 年度榮譽假額度增加 ${opts.days} 日`, actorUid: opts.actor.uid,
    });
  }
  return opts.people.length;
}

export async function revokeHonorGrant(firestore: Firestore, g: HonorGrant, revokeReason: string, actorUid: string): Promise<void> {
  const why = cleanText(revokeReason, 60);
  if (why.length < 2) throw new Error('請填寫撤銷原因');
  const poolRef = doc(firestore, C.honorPools, honorPoolId(g.personId, g.year));
  const pool = await getDoc(poolRef);
  const before = pool.exists() ? Number(pool.data()!.grantedDays ?? 0) : 0;
  if (before < g.days) throw new Error('此人的榮譽假池不足以撤銷這筆（資料不一致），請洽系統管理');
  const b = writeBatch(firestore);
  b.update(doc(firestore, C.honorGrants, g.id), { status: 'REVOKED', revokeReason: why, updatedBy: actorUid, updatedAt: serverTimestamp() });
  b.set(poolRef, { personId: g.personId, year: g.year, grantedDays: Math.round((before - g.days) * 2) / 2, lastGrantId: g.id, updatedBy: actorUid, updatedAt: serverTimestamp() });
  await b.commit();
  await emitActivityNotice(firestore, {
    personId: g.personId, personDisplayName: g.personDisplayName, category: 'CHANGE',
    title: `連長撤銷榮譽假 ${g.days} 日`, detail: `原因：${why}`, actorUid,
  });
}

/** 存摺最後核對用：直接向伺服器抓此人的核給單 */
export async function fetchHonorGrantsFromServer(firestore: Firestore, personId: string): Promise<HonorGrant[]> {
  const s = await getDocsFromServer(query(collection(firestore, C.honorGrants), where('personId', '==', personId)));
  return s.docs.map((d) => parseGrant(d.id, d.data()));
}

// ---- 全連共用一條訂閱（核給單公開；存摺、鼓勵畫面、連長頁共用） ----
let cache: HonorGrant[] = [];
let unsub: (() => void) | null = null;
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  if (!unsub) {
    unsub = onSnapshot(collection(db, C.honorGrants), (s) => {
      cache = s.docs.map((d) => parseGrant(d.id, d.data())).sort((a, b) => b.createdAtMs - a.createdAtMs);
      listeners.forEach((l) => l());
    }, () => { cache = []; listeners.forEach((l) => l()); });
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && unsub) { unsub(); unsub = null; cache = []; }
  };
}
const EMPTY: HonorGrant[] = [];
/** 全部榮譽假核給單（含已撤銷；新到舊） */
export function useHonorGrants(enabled = true): HonorGrant[] {
  const data = useSyncExternalStore(enabled ? subscribe : () => () => {}, () => (enabled ? cache : EMPTY));
  return data;
}
