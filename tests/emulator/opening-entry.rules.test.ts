import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc } from 'firebase/firestore';
import { asUser, makeEnv, personSeed, profile, seedBase, seedDoc, U } from './helpers';
import { approveHistoryProposal, submitHistoryProposals, type HistoryProposal } from '../../src/services/historyProposalService';
import { importHistory } from '../../src/services/ledgerService';
import { collection, getDocs } from 'firebase/firestore';
import { OPENING_ENTRY_BASIS, usedToHistory } from '../../src/utils/openingEntryEngine';
import { pendingValues, rejectOpeningEntry, submitOpeningEntries } from '../../src/services/openingEntryService';
import type { CarryoverProposal, OpeningBalance } from '../../src/types/models';

/** 期初假數填報：假參送審（結轉提案＋慰假 PENDING）➔ 連長一鍵核定進額度池；連長可直接生效；退回可重送 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore(); await seedBase(env);
  await seedDoc(env, 'lw_personnel/p-m1', {
    ...personSeed(U.m1, U.m1.uid), submittedProfile: profile('王小明'), approvedProfile: profile('王小明'),
    createdAt: new Date(), updatedAt: new Date(),
  });
});
const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const read = async () => {
  const cmd = as('cmd');
  const o = await getDoc(doc(cmd, 'lw_opening_balances/p-m1_2026'));
  const c = await getDoc(doc(cmd, 'lw_carryovers/p-m1_2025'));
  return {
    opening: o.exists() ? (o.data() as OpeningBalance) : null,
    proposal: c.exists() ? ({ id: c.id, ...c.data() } as CarryoverProposal) : null,
  };
};
const values = { comfortQuota: 5, carry: { compensatory: 17, honor: 0, advanceDebt: 0 } };
const item = async () => ({ personId: 'p-m1', year: 2026, name: '王小明', values, ...(await read()) });

describe('期初假數填報', () => {
  it('假參送出 ➔ 待連長核定（不進額度池）；連長一鍵核定 ➔ APPROVED 且數字正確', async () => {
    const r1 = await submitOpeningEntries(as('hr'), [await item()], { uid: U.hr.uid, isCommander: false });
    expect(r1.failed).toEqual([]);
    let s = await read();
    expect(s.proposal?.status).toBe('PROPOSED');
    expect(s.opening).toMatchObject({ status: 'PENDING', comfortQuota: 5, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 } });
    const ctx = { personId: 'p-m1', year: 2026, ...s };
    const r2 = await submitOpeningEntries(as('cmd'), [{ ...ctx, name: '王小明', values: pendingValues(ctx) }], { uid: U.cmd.uid, isCommander: true });
    expect(r2.failed).toEqual([]);
    s = await read();
    expect(s.proposal?.status).toBe('CONFIRMED');
    expect(s.opening).toMatchObject({ status: 'APPROVED', comfortQuota: 5, carryIn: values.carry, carryInSource: 'CARRYOVER_CONFIRMED' });
  });

  it('連長直接填 ➔ 立即生效；之後更正 2026 結轉也可以', async () => {
    const r = await submitOpeningEntries(as('cmd'), [await item()], { uid: U.cmd.uid, isCommander: true });
    expect(r.failed).toEqual([]);
    expect((await read()).opening).toMatchObject({ status: 'APPROVED', carryIn: values.carry });
    const fix = { ...(await item()), values: { comfortQuota: 5, carry: { compensatory: 16, honor: 1, advanceDebt: 0 } } };
    const r2 = await submitOpeningEntries(as('cmd'), [fix], { uid: U.cmd.uid, isCommander: true });
    expect(r2.failed).toEqual([]);
    expect((await read()).opening).toMatchObject({ status: 'APPROVED', carryIn: { compensatory: 16, honor: 1, advanceDebt: 0 }, carryInSource: null });
  });

  it('連長退回 ➔ 假參修正後可重送', async () => {
    await submitOpeningEntries(as('hr'), [await item()], { uid: U.hr.uid, isCommander: false });
    await rejectOpeningEntry(as('cmd'), { personId: 'p-m1', year: 2026, ...(await read()) }, U.cmd.uid);
    expect((await read()).proposal?.status).toBe('REJECTED');
    const again = { ...(await item()), values: { comfortQuota: 4, carry: { compensatory: 15, honor: 0, advanceDebt: 0 } } };
    const r = await submitOpeningEntries(as('hr'), [again], { uid: U.hr.uid, isCommander: false });
    expect(r.failed).toEqual([]);
    const s = await read();
    expect(s.proposal).toMatchObject({ status: 'PROPOSED', proposed: { compensatory: 15, honor: 0, advanceDebt: 0 }, confirmedBy: null });
    expect(s.opening?.status).toBe('PENDING');
  });

  it('一般使用者不能送', async () => {
    const r = await submitOpeningEntries(as('m1'), [await item()], { uid: U.m1.uid, isCommander: false });
    expect(r.done).toEqual([]);
    expect(r.failed.length).toBeGreaterThan(0);
  });

  it('其他假別（喪假已請 5 日）：假參送補登單 ➔ 連長核定寫入；連長也可直接寫入', async () => {
    const sets = usedToHistory('p-m1', 2026, { BEREAVEMENT: 5 }, {}, {}, {});
    const r = await submitHistoryProposals(as('hr'), { sets, note: OPENING_ENTRY_BASIS, nameOf: () => '王小明' }, U.hr.uid);
    expect(r.failureCount).toBe(0);
    const props = await getDocs(collection(as('cmd'), 'lw_history_proposals'));
    const p = { id: props.docs[0].id, ...props.docs[0].data() } as HistoryProposal;
    expect(p.note).toBe(OPENING_ENTRY_BASIS);
    await approveHistoryProposal(as('cmd'), p, U.cmd.uid);
    expect((await getDoc(doc(as('cmd'), 'lw_leave_history/S_p-m1_2026_BEREAVEMENT'))).data()?.days).toBe(5);
    const direct = usedToHistory('p-m1', 2026, { MARRIAGE: 2 }, {}, {}, {});
    expect((await importHistory(as('cmd'), direct, U.cmd.uid)).failureCount).toBe(0);
    expect((await importHistory(as('hr'), usedToHistory('p-m1', 2026, { SICK: 1 }, {}, {}, {}), U.hr.uid)).failureCount).toBe(1);
  });
});
