import { doc, serverTimestamp, type Firestore } from 'firebase/firestore';
import { C } from './collections';
import { carryoverDoc } from './docBuilders';
import { commitGroupsInChunks, type WriteGroup } from './firestoreBatchWriter';
import { carryoverId, openingId } from '../utils/annualRolloverEngine';
import { OPENING_ENTRY_BASIS, comfortEditable, planEntry, type EntryContext, type OpeningPlanValues } from '../utils/openingEntryEngine';

export interface OpeningEntryItem extends EntryContext { values: OpeningPlanValues; name: string }
export interface OpeningEntryResult { done: string[]; doneIds: string[]; failed: { name: string; reason: string }[] }

/**
 * 期初假數填報送出（不限人數，自動分塊寫入）：
 * 假參 ➔ 補假／榮譽假／欠預假寫成結轉提案、慰假寫成 PENDING 期初，等連長核定；
 * 連長 ➔ 先送提案，再於同批把提案改為已確認並寫入期初（APPROVED，立即進額度池）。
 */
export async function submitOpeningEntries(db: Firestore, items: readonly OpeningEntryItem[], actor: { uid: string; isCommander: boolean }): Promise<OpeningEntryResult> {
  const result: OpeningEntryResult = { done: [], doneIds: [], failed: [] };
  const proposeGroups: WriteGroup[] = [];
  const finalGroups: WriteGroup[] = [];
  const nameByKey = new Map<string, string>();
  for (const it of items) {
    const plan = planEntry(it, it.values, actor.isCommander);
    if (plan.error) { result.failed.push({ name: it.name, reason: plan.error }); continue; }
    const key = openingId(it.personId, it.year);
    nameByKey.set(key, it.name);
    const fromYear = it.year - 1;
    const cref = doc(db, C.carryovers, carryoverId(it.personId, fromYear));
    const oref = doc(db, C.opening, key);
    const stamp = { updatedBy: actor.uid, updatedAt: serverTimestamp() };
    if (plan.propose) {
      const data = plan.propose === 'create'
        ? carryoverDoc(it.personId, fromYear, it.values.carry, OPENING_ENTRY_BASIS, actor.uid)
        : { proposed: it.values.carry, basis: OPENING_ENTRY_BASIS, proposedBy: actor.uid, updatedAt: serverTimestamp(),
          ...(plan.propose === 'reopen' ? { status: 'PROPOSED', confirmedBy: null } : {}) };
      proposeGroups.push({ key, ops: [{ type: plan.propose === 'create' ? 'set' : 'update', ref: cref, data }] });
    }
    const ops: WriteGroup['ops'] = [];
    if (plan.confirm) ops.push({ type: 'update', ref: cref, data: { status: 'CONFIRMED', confirmedBy: actor.uid, updatedAt: serverTimestamp() } });
    if (plan.opening && plan.openingMode === 'comfortOnly') ops.push({ type: 'update', ref: oref, data: { comfortQuota: plan.opening.comfortQuota, status: 'PENDING', ...stamp } });
    else if (plan.opening) ops.push({ type: 'set', ref: oref, data: { ...plan.opening, ...stamp } });
    if (ops.length) finalGroups.push({ key, ops });
  }
  const failedKeys = new Set<string>();
  const note = (failures: { key: string; error: string }[]) => failures.forEach((f) => {
    failedKeys.add(f.key);
    result.failed.push({ name: nameByKey.get(f.key) ?? f.key, reason: f.error.includes('permission') ? '權限或資料不符，請重新整理再試' : f.error });
  });
  if (proposeGroups.length) note((await commitGroupsInChunks(db, proposeGroups, { maxOps: 100 })).failures);
  const remaining = finalGroups.filter((g) => !failedKeys.has(g.key));
  if (remaining.length) note((await commitGroupsInChunks(db, remaining, { maxOps: 16 })).failures);
  for (const it of items) {
    const key = openingId(it.personId, it.year);
    if (nameByKey.has(key) && !failedKeys.has(key)) { result.done.push(it.name); result.doneIds.push(it.personId); }
  }
  return result;
}

/** 連長退回期初填報：提案改 REJECTED、待核慰假期初改 REJECTED（假參可修正後重送） */
export async function rejectOpeningEntry(db: Firestore, ctx: EntryContext, actorUid: string) {
  const ops: WriteGroup['ops'] = [];
  if (ctx.proposal?.status === 'PROPOSED') {
    ops.push({ type: 'update', ref: doc(db, C.carryovers, ctx.proposal.id), data: { status: 'REJECTED', confirmedBy: actorUid, updatedAt: serverTimestamp() } });
  }
  if (ctx.opening?.status === 'PENDING' && comfortEditable(ctx.year)) {
    ops.push({ type: 'update', ref: doc(db, C.opening, openingId(ctx.personId, ctx.year)), data: { status: 'REJECTED', updatedBy: actorUid, updatedAt: serverTimestamp() } });
  }
  if (!ops.length) return;
  const r = await commitGroupsInChunks(db, [{ key: ctx.personId, ops }]);
  if (r.failureCount) throw new Error(r.failures[0].error);
}

/** 連長一鍵核定：照假參送來的數字直接生效 */
export function pendingValues(ctx: EntryContext): OpeningPlanValues {
  return {
    comfortQuota: ctx.opening?.status === 'PENDING' && comfortEditable(ctx.year) ? ctx.opening.comfortQuota : null,
    carry: ctx.proposal?.status === 'PROPOSED' ? ctx.proposal.proposed : (ctx.opening?.carryIn ?? { compensatory: 0, honor: 0, advanceDebt: 0 }),
  };
}
