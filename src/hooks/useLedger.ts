import { useEffect, useState } from 'react';
import type { HistoryProposal } from '../services/historyProposalService';
import type { FractionalSettlement } from '../types/phase3Models';
import { collection, query, where, type Timestamp } from 'firebase/firestore';
import { onSnapshot } from '../services/syncedSnapshot';
import { db } from '../config/firebase';
import { C } from '../services/collections';
import type { Account, Activation, CarryoverProposal, HistoryEntry, LeaveRecord, OpeningBalance, Personnel, Punishment, WeeklyScheduleEntry } from '../types/models';
import type { RollcallLeaveSyncDoc } from '../services/rollcallSyncContract';
import type { PeopleGroup } from '../services/peopleGroupService';
import type { PasswordResetRecord } from '../services/passwordResetService';

/** 個人帳：一律以 personId 篩選查詢（Rules 只允許本人或幹部讀取） */
export interface PersonLedger {
  loading: boolean;
  error: string | null;
  history: HistoryEntry[];
  records: LeaveRecord[];
  openings: OpeningBalance[];
  carryovers: CarryoverProposal[];
  punishments: Punishment[];
  schedules: WeeklyScheduleEntry[];
}

const NON_DRAFT_SCHEDULE_STATUSES = [
  'AWAITING_REPORT', 'PENDING_HR', 'REJECTED_BY_HR', 'PENDING_COMMANDER', 'APPROVED',
];

const EMPTY: PersonLedger = { loading: true, error: null, history: [], records: [], openings: [], carryovers: [], punishments: [], schedules: [] };

interface PersonLedgerState extends PersonLedger {
  forId: string | null;
}

export function usePersonLedger(personId: string | null): PersonLedger {
  const [s, setS] = useState<PersonLedgerState>({ ...EMPTY, forId: null });
  useEffect(() => {
    if (!personId) { setS({ ...EMPTY, forId: null, loading: false }); return; }
    setS({ ...EMPTY, forId: personId, loading: true });
    const parts: Partial<Record<keyof PersonLedger, unknown>> = {};
    const want = 6;
    const set = (k: keyof PersonLedger, v: unknown) => {
      parts[k] = v;
      setS((prev) => prev.forId !== personId
        ? prev
        : { ...prev, [k]: v, loading: Object.keys(parts).filter((x) => x !== 'error').length < want });
    };
    const onErr = (e: Error) => setS((prev) => prev.forId !== personId ? prev : { ...prev, loading: false, error: e.message });
    const q = (c: string) => query(collection(db, c), where('personId', '==', personId));
    const unsubs = [
      onSnapshot(q(C.history), (s2) => set('history', s2.docs.map((d) => ({ id: d.id, ...d.data() }) as HistoryEntry)), onErr),
      onSnapshot(q(C.leaveRecords), (s2) => set('records', s2.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRecord)), onErr),
      onSnapshot(q(C.opening), (s2) => set('openings', s2.docs.map((d) => d.data() as OpeningBalance)), onErr),
      onSnapshot(q(C.carryovers), (s2) => set('carryovers', s2.docs.map((d) => ({ id: d.id, ...d.data() }) as CarryoverProposal)), onErr),
      onSnapshot(q(C.punishments), (s2) => set('punishments', s2.docs.map((d) => ({ id: d.id, ...d.data() }) as Punishment)), onErr),
      onSnapshot(
        query(collection(db, C.weeklySchedules), where('personId', '==', personId), where('status', 'in', NON_DRAFT_SCHEDULE_STATUSES)),
        (s2) => set('schedules', s2.docs.map((d) => ({ id: d.id, ...d.data() }) as WeeklyScheduleEntry)),
        onErr,
      ),
    ];
    return () => unsubs.forEach((u) => u());
  }, [personId]);
  if (!personId) return { ...EMPTY, loading: false };
  if (s.forId !== personId) return EMPTY;
  return s;
}

/** 全連集合（只有幹部可訂閱；人數不設上限） */
export function useCollectionData<T>(name: string, enabled: boolean, map: (id: string, data: Record<string, unknown>) => T): { data: T[]; loading: boolean; error: string | null } {
  const key = enabled ? name : '';
  const [s, setS] = useState<{ forKey: string; data: T[]; loading: boolean; error: string | null }>({ forKey: key, data: [], loading: enabled, error: null });
  useEffect(() => {
    if (!enabled) { setS({ forKey: '', data: [], loading: false, error: null }); return; }
    setS((prev) => prev.forKey === key ? prev : { forKey: key, data: [], loading: true, error: null });
    return onSnapshot(collection(db, name), (snap) => setS({ forKey: key, data: snap.docs.map((d) => map(d.id, d.data())), loading: false, error: null }),
      (e) => setS({ forKey: key, data: [], loading: false, error: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, enabled]);
  if (!enabled) return { data: [], loading: false, error: null };
  if (s.forKey !== key) return { data: [], loading: true, error: null };
  return { data: s.data, loading: s.loading, error: s.error };
}

export const usePersonnelList = (enabled: boolean) => useCollectionData<Personnel>(C.personnel, enabled, (_id, d) => d as unknown as Personnel);
export const useAccounts = (enabled: boolean) => useCollectionData<Account>(C.accounts, enabled, (id, d) => ({ uid: id, ...d }) as Account);
export const useAllOpenings = (enabled: boolean) => useCollectionData<OpeningBalance>(C.opening, enabled, (_id, d) => d as unknown as OpeningBalance);
export const useAllCarryovers = (enabled: boolean) => useCollectionData<CarryoverProposal>(C.carryovers, enabled, (id, d) => ({ id, ...d }) as CarryoverProposal);
export const useAllHistory = (enabled: boolean) => useCollectionData<HistoryEntry>(C.history, enabled, (id, d) => ({ id, ...d }) as HistoryEntry);
export const useAllPunishments = (enabled: boolean) => useCollectionData<Punishment>(C.punishments, enabled, (id, d) => ({ id, ...d }) as Punishment);
export function useAllSchedules(enabled: boolean, includeDrafts = true) {
  const [s, setS] = useState<{ data: WeeklyScheduleEntry[]; loading: boolean; error: string | null }>({ data: [], loading: enabled, error: null });
  useEffect(() => {
    if (!enabled) { setS({ data: [], loading: false, error: null }); return; }
    const qRef = includeDrafts
      ? collection(db, C.weeklySchedules)
      : query(collection(db, C.weeklySchedules), where('status', 'in', NON_DRAFT_SCHEDULE_STATUSES));
    return onSnapshot(
      qRef,
      (snap) => setS({ data: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WeeklyScheduleEntry), loading: false, error: null }),
      (e) => setS({ data: [], loading: false, error: e.message }),
    );
  }, [enabled, includeDrafts]);
  return s;
}
export const useAllLeaveRecords = (enabled: boolean) => useCollectionData<LeaveRecord>(C.leaveRecords, enabled, (id, d) => ({ id, ...d }) as LeaveRecord);
export const useRollcallSyncList = (enabled: boolean) => useCollectionData<RollcallLeaveSyncDoc>(C.rollcallSync, enabled, (id, d) => ({ ...(d as object), syncId: id }) as RollcallLeaveSyncDoc);
export const useActivations = (enabled: boolean) =>
  useCollectionData<Activation>(C.activations, enabled, (id, d) => ({ ...(d as object), code: id, expiresAtMs: (d.expiresAt as Timestamp).toMillis(), usedAtMs: (d.usedAt as Timestamp | null)?.toMillis?.() ?? null }) as Activation);

export const usePasswordResets = (enabled: boolean) =>
  useCollectionData<PasswordResetRecord>(C.passwordResets, enabled, (id, d) => ({
    code: id,
    personId: String(d.personId ?? ''),
    personDisplayName: String(d.personDisplayName ?? ''),
    phone: String(d.phone ?? ''),
    oldAccountUid: String(d.oldAccountUid ?? ''),
    expiresAtMs: (d.expiresAt as Timestamp | null)?.toMillis?.() ?? 0,
    usedBy: (d.usedBy as string | null) ?? null,
    usedAtMs: (d.usedAt as Timestamp | null)?.toMillis?.() ?? null,
    revoked: Boolean(d.revoked),
    createdBy: String(d.createdBy ?? ''),
    createdAtMs: (d.createdAt as Timestamp | null)?.toMillis?.() ?? null,
  }));

export function personName(p: Pick<Personnel, 'approvedProfile' | 'submittedProfile'> | undefined | null): string {
  if (!p) return '（未知人員）';
  const pr = p.approvedProfile ?? p.submittedProfile;
  return `${pr.rank} ${pr.name}`;
}
export const usePeopleGroups = (enabled: boolean) => useCollectionData<PeopleGroup>(C.peopleGroups, enabled, (id, d) => ({ id, name: String(d.name ?? ''), personIds: (d.personIds as string[]) ?? [] }));
export const useAllHistoryProposals = (enabled: boolean) =>
  useCollectionData<HistoryProposal>(C.historyProposals, enabled, (id, d) => ({ id, ...d }) as unknown as HistoryProposal);
export function usePersonFractionalSettlements(personId: string | null) {
  const [data, setData] = useState<FractionalSettlement[]>([]);
  useEffect(() => {
    if (!personId) { setData([]); return; }
    return onSnapshot(query(collection(db, C.fractionalSettlements), where('personId', '==', personId)),
      (s) => setData(s.docs.map((d) => ({ id: d.id, ...d.data() }) as FractionalSettlement)), () => setData([]));
  }, [personId]);
  return data;
}
