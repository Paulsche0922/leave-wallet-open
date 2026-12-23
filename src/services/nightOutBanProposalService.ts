import { useEffect, useState } from 'react';
import { collection, doc, query, serverTimestamp, where, writeBatch, type Firestore, type Timestamp } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db } from '../config/firebase';
import type { YMD } from '../types/models';
import { buildPunishment } from '../utils/punishmentEngine';
import { isValidYmd } from '../utils/taipeiTime';
import { C } from './collections';

/**
 * 禁止外散宿「提出 → 連長核准」：
 * - 只有假參與當期值星官／值星班長可以提出；提出人帳號、人員代號與姓名一併留存（追責任）。
 * - 連長核准時同一批寫入正式處分（BAN_NIGHTOUT）並回填處分編號；退回須寫原因。
 */
export type BanProposerLabel = '假參' | '值星官' | '值星班長';
export type BanProposalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
export const BAN_PROPOSAL_DAYS = [1, 7, 30, 90, 180, 360] as const;

export interface NightOutBanProposal {
  id: string;
  personId: string;
  personDisplayName: string;
  department: string;
  days: number;
  startDate: YMD;
  reason: string;
  status: BanProposalStatus;
  proposerUid: string;
  proposerPersonId: string;
  proposerName: string;
  proposerRoleLabel: BanProposerLabel;
  createdAtMs: number | null;
  decidedBy: string | null;
  decisionNote: string;
  punishmentId: string | null;
}

export function resolveBanProposerLabel(role: string, activeDuty: 'duty_officer' | 'duty_nco' | null): BanProposerLabel | null {
  if (activeDuty === 'duty_officer') return '值星官';
  if (activeDuty === 'duty_nco') return '值星班長';
  if (role === 'hr') return '假參';
  return null;
}

const LABELS = new Set<BanProposerLabel>(['假參', '值星官', '值星班長']);
const STATUSES = new Set<BanProposalStatus>(['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']);

function parse(id: string, d: Record<string, unknown>): NightOutBanProposal | null {
  if (typeof d.personId !== 'string' || typeof d.startDate !== 'string' || !STATUSES.has(d.status as BanProposalStatus)) return null;
  return {
    id, personId: d.personId, personDisplayName: String(d.personDisplayName ?? ''), department: String(d.department ?? ''),
    days: Number(d.days ?? 1), startDate: d.startDate, reason: String(d.reason ?? ''), status: d.status as BanProposalStatus,
    proposerUid: String(d.proposerUid ?? ''), proposerPersonId: String(d.proposerPersonId ?? ''),
    proposerName: String(d.proposerName ?? ''),
    proposerRoleLabel: LABELS.has(d.proposerRoleLabel as BanProposerLabel) ? (d.proposerRoleLabel as BanProposerLabel) : '假參',
    createdAtMs: (d.createdAt as Timestamp | null)?.toMillis?.() ?? null,
    decidedBy: typeof d.decidedBy === 'string' ? d.decidedBy : null,
    decisionNote: String(d.decisionNote ?? ''),
    punishmentId: typeof d.punishmentId === 'string' ? d.punishmentId : null,
  };
}

/** 連長：全部待核准；假參／值星：只看自己提出的（含已處理） */
export function useNightOutBanProposals(scope: { kind: 'pending' } | { kind: 'mine'; uid: string } | null) {
  const [list, setList] = useState<NightOutBanProposal[]>([]);
  const [loading, setLoading] = useState(scope !== null);
  const key = scope ? (scope.kind === 'mine' ? `mine:${scope.uid}` : 'pending') : '';
  useEffect(() => {
    if (!scope) { setList([]); setLoading(false); return; }
    setLoading(true);
    const q = scope.kind === 'pending'
      ? query(collection(db, C.nightOutBanProposals), where('status', '==', 'PENDING'))
      : query(collection(db, C.nightOutBanProposals), where('proposerUid', '==', scope.uid));
    return onSnapshot(q, (snap) => {
      const out = snap.docs.map((x) => parse(x.id, x.data())).filter((x): x is NightOutBanProposal => x !== null);
      out.sort((a, b) => (b.createdAtMs ?? Infinity) - (a.createdAtMs ?? Infinity));
      setList(out); setLoading(false);
    }, () => { setList([]); setLoading(false); });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { list, loading };
}

const cleanReason = (s: string, min: number) => {
  const r = s.trim();
  if (r.length < min) throw new Error(min > 0 ? `請填寫事由（至少 ${min} 字）` : '');
  if (r.length > 120) throw new Error('事由最多 120 字');
  if (/09\d{8}/.test(r)) throw new Error('事由請勿輸入手機號碼');
  return r;
};

/** 假參／值星提出（一人一張，不限人數，每 400 筆分段寫入） */
export async function proposeNightOutBans(firestore: Firestore, opts: {
  people: readonly { personId: string; personDisplayName: string; department: string }[];
  days: number; startDate: YMD; reason: string;
  proposer: { uid: string; personId: string; name: string; label: BanProposerLabel | null };
}): Promise<number> {
  if (!opts.proposer.label) throw new Error('只有假參或當期值星官／值星班長可以提出禁止外散宿');
  if (!isValidYmd(opts.startDate)) throw new Error('日期格式錯誤');
  if (!Number.isInteger(opts.days) || opts.days < 1 || opts.days > 360) throw new Error('天數須為 1～360 日');
  if (opts.people.some((p) => p.personId === opts.proposer.personId)) throw new Error('不能對自己提出');
  const reason = cleanReason(opts.reason, 2);
  for (let i = 0; i < opts.people.length; i += 400) {
    const b = writeBatch(firestore);
    for (const p of opts.people.slice(i, i + 400)) {
      b.set(doc(collection(firestore, C.nightOutBanProposals)), {
        personId: p.personId, personDisplayName: p.personDisplayName.slice(0, 40), department: (p.department || '連部').slice(0, 20),
        days: opts.days, startDate: opts.startDate, reason, status: 'PENDING',
        proposerUid: opts.proposer.uid, proposerPersonId: opts.proposer.personId,
        proposerName: opts.proposer.name.slice(0, 40), proposerRoleLabel: opts.proposer.label,
        createdAt: serverTimestamp(), decidedBy: null, decidedAt: null, decisionNote: '', punishmentId: null,
      });
    }
    await b.commit();
  }
  return opts.people.length;
}

/** 提出人撤回尚未核准的申請 */
export async function withdrawNightOutBan(firestore: Firestore, p: NightOutBanProposal) {
  const b = writeBatch(firestore);
  b.update(doc(firestore, C.nightOutBanProposals, p.id), { status: 'WITHDRAWN' });
  await b.commit();
}

/** 連長核准：同一批寫入正式處分＋回填申請單（起始日已過則自核准日起算） */
export async function approveNightOutBans(firestore: Firestore, actorUid: string, list: readonly NightOutBanProposal[], today: YMD) {
  for (let i = 0; i < list.length; i += 200) {
    const b = writeBatch(firestore);
    for (const p of list.slice(i, i + 200)) {
      const ref = doc(collection(firestore, C.punishments));
      const start = p.startDate < today ? today : p.startDate;
      const reason = `${p.reason}（${p.proposerRoleLabel} ${p.proposerName} 提出）`.slice(0, 200);
      const { id: _omit, ...data } = buildPunishment(ref.id, { personId: p.personId, type: 'BAN_NIGHTOUT', startDate: start, days: p.days, count: null, reason });
      void _omit;
      b.set(ref, { ...data, issuedBy: actorUid, issuedAt: serverTimestamp(), liftedBy: null, liftedAt: null });
      b.update(doc(firestore, C.nightOutBanProposals, p.id), {
        status: 'APPROVED', decidedBy: actorUid, decidedAt: serverTimestamp(), decisionNote: '', punishmentId: ref.id,
      });
    }
    await b.commit();
  }
}

/** 連長退回（必填原因，提出人看得到） */
export async function rejectNightOutBans(firestore: Firestore, actorUid: string, list: readonly NightOutBanProposal[], note: string) {
  const n = cleanReason(note, 2);
  for (let i = 0; i < list.length; i += 400) {
    const b = writeBatch(firestore);
    for (const p of list.slice(i, i + 400)) {
      b.update(doc(firestore, C.nightOutBanProposals, p.id), { status: 'REJECTED', decidedBy: actorUid, decidedAt: serverTimestamp(), decisionNote: n });
    }
    await b.commit();
  }
}
