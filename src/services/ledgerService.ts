import { doc, getDoc, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { C } from './collections';
import type { CarryIn, CarryoverProposal, HistoryEntry, OpeningBalance } from '../types/models';
import { commitGroupsInChunks, type BatchReport, type WriteGroup } from './firestoreBatchWriter';
import { carryoverId, mergeConfirmedCarryover, openingId, validateProposal } from '../utils/annualRolloverEngine';
import { MANUAL_OPENING_COMFORT_MAX_YEAR } from '../utils/annualComfortQuotaResolver';
import { carryoverDoc } from './docBuilders';

/**
 * 歷史補登、年度期初、跨年結轉。
 * 補登只寫休假存摺自己的 lw_leave_history，不會改動點名簿任何歷史（reports/history）。
 */
export function historyDoc(e: HistoryEntry, actorUid: string) {
  return {
    personId: e.personId, year: e.year, leaveType: e.leaveType, kind: e.kind, days: e.days,
    startDate: e.startDate, endDate: e.endDate, note: e.note, source: e.source === 'SEED' ? 'IMPORT' : e.source,
    createdBy: actorUid, createdAt: serverTimestamp(),
  };
}

export async function importHistory(db: Firestore, entries: readonly HistoryEntry[], actorUid: string, onProgress?: (d: number, t: number) => void): Promise<BatchReport> {
  const groups: WriteGroup[] = entries.map((e) => ({ key: e.id, ops: [{ type: 'set', ref: doc(db, C.history, e.id), data: historyDoc(e, actorUid) }] }));
  return commitGroupsInChunks(db, groups, { onProgress });
}

export async function deleteHistory(db: Firestore, id: string) {
  const b = writeBatch(db);
  b.delete(doc(db, C.history, id));
  await b.commit();
}

/** 期初慰假額度：僅 2026（含）以前開放手動設定；非連長填寫一律 PENDING，連長可直接核定 */
export async function upsertOpeningComfort(db: Firestore, personId: string, year: number, comfortQuota: number, actor: { uid: string; isCommander: boolean }, existing: OpeningBalance | null) {
  if (year > MANUAL_OPENING_COMFORT_MAX_YEAR) {
    throw new Error('2027 年度起慰勞假依個人基本資料逐年自動計算，不提供手動設定期初慰假');
  }
  const b = writeBatch(db);
  const ref = doc(db, C.opening, openingId(personId, year));
  const status = actor.isCommander ? 'APPROVED' : 'PENDING';
  if (existing) {
    b.update(ref, { comfortQuota, status, updatedBy: actor.uid, updatedAt: serverTimestamp() });
  } else {
    b.set(ref, { personId, year, comfortQuota, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 }, carryInSource: null, status, updatedBy: actor.uid, updatedAt: serverTimestamp() });
  }
  await b.commit();
}

export async function approveOpenings(db: Firestore, openings: readonly OpeningBalance[], actorUid: string): Promise<BatchReport> {
  const groups: WriteGroup[] = openings.map((o) => ({
    key: openingId(o.personId, o.year),
    ops: [{ type: 'update', ref: doc(db, C.opening, openingId(o.personId, o.year)), data: { status: 'APPROVED', updatedBy: actorUid, updatedAt: serverTimestamp() } }],
  }));
  return commitGroupsInChunks(db, groups);
}

export async function proposeCarryover(db: Firestore, personId: string, fromYear: number, proposed: CarryIn, basis: string, actorUid: string, exists: boolean) {
  const errs = validateProposal({ fromYear, toYear: fromYear + 1, proposed, basis });
  if (errs.length) throw new Error(errs.join('；'));
  const b = writeBatch(db);
  const ref = doc(db, C.carryovers, carryoverId(personId, fromYear));
  if (exists) b.update(ref, { proposed, basis, proposedBy: actorUid, updatedAt: serverTimestamp() });
  else b.set(ref, carryoverDoc(personId, fromYear, proposed, basis, actorUid));
  await b.commit();
}

/**
 * 連長確認結轉：同一個 batch 內把提案改為 CONFIRMED，並把數字寫入下一年度期初
 * （Rules 會核對期初 carryIn 必須等於已確認提案）。每批只放少量人員以符合 Rules 存取上限。
 */
export async function confirmCarryovers(db: Firestore, proposals: readonly CarryoverProposal[], actorUid: string, openings: ReadonlyMap<string, OpeningBalance>): Promise<BatchReport> {
  const groups: WriteGroup[] = proposals.map((p) => {
    const confirmed: CarryoverProposal = { ...p, status: 'CONFIRMED' };
    const oid = openingId(p.personId, p.toYear);
    const merged = mergeConfirmedCarryover(openings.get(oid) ?? null, confirmed);
    return {
      key: p.id,
      ops: [
        { type: 'update', ref: doc(db, C.carryovers, p.id), data: { status: 'CONFIRMED', confirmedBy: actorUid, updatedAt: serverTimestamp() } },
        { type: 'set', ref: doc(db, C.opening, oid), data: { ...merged, updatedBy: actorUid, updatedAt: serverTimestamp() } },
      ],
    };
  });
  return commitGroupsInChunks(db, groups, { maxOps: 16 });
}

export async function rejectCarryover(db: Firestore, id: string, actorUid: string) {
  const b = writeBatch(db);
  b.update(doc(db, C.carryovers, id), { status: 'REJECTED', confirmedBy: actorUid, updatedAt: serverTimestamp() });
  await b.commit();
}

export async function carryoverExists(db: Firestore, personId: string, fromYear: number) {
  return (await getDoc(doc(db, C.carryovers, carryoverId(personId, fromYear)))).exists();
}

export interface CarryBatchItem { personId: string; fromYear: number; proposed: CarryIn; exists: boolean }

/**
 * 一鍵結轉：依系統試算批次送出提案（不限人數，自動分塊寫入）。
 * 連長執行時接著直接確認並寫入下一年度期初；假參執行則停在「待連長確認」。
 */
export async function oneClickCarryover(
  db: Firestore, items: readonly CarryBatchItem[], basis: string, actorUid: string,
  confirmNow: boolean, openings: ReadonlyMap<string, OpeningBalance>,
): Promise<{ proposed: BatchReport; confirmed: BatchReport | null }> {
  for (const it of items) {
    const errs = validateProposal({ fromYear: it.fromYear, toYear: it.fromYear + 1, proposed: it.proposed, basis });
    if (errs.length) throw new Error(errs.join('；'));
  }
  const groups: WriteGroup[] = items.map((it) => {
    const ref = doc(db, C.carryovers, carryoverId(it.personId, it.fromYear));
    return {
      key: ref.id,
      ops: [it.exists
        ? { type: 'update', ref, data: { proposed: it.proposed, basis, proposedBy: actorUid, updatedAt: serverTimestamp() } }
        : { type: 'set', ref, data: carryoverDoc(it.personId, it.fromYear, it.proposed, basis, actorUid) }],
    };
  });
  const proposed = await commitGroupsInChunks(db, groups);
  if (!confirmNow) return { proposed, confirmed: null };
  const failed = new Set(proposed.failures?.map((f) => f.key) ?? []);
  const toConfirm: CarryoverProposal[] = items
    .map((it) => ({ id: carryoverId(it.personId, it.fromYear), personId: it.personId, fromYear: it.fromYear, toYear: it.fromYear + 1, proposed: it.proposed, basis, status: 'PROPOSED' as const }))
    .filter((p) => !failed.has(p.id));
  const confirmed = await confirmCarryovers(db, toConfirm, actorUid, openings);
  return { proposed, confirmed };
}
