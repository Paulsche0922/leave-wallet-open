import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { returnNightOutDay } from '../../src/services/nightOutDayApprovalService';
import { asUser, makeEnv, seedBase, seedDoc, U } from './helpers';

/** 每日外散宿名單：假參／值星呈報 → 連長（或管理者）核定；一般人只能讀 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
const NAMES: Record<string, string> = { 'p-cmd': '上尉 王連長', 'p-mgr': '中尉 李副連', 'p-hr': '中士 陳假參', 'p-m1': '上兵 測試' };
beforeEach(async () => {
  await env.clearFirestore(); await seedBase(env);
  for (const [pid, name] of Object.entries(NAMES)) {
    await seedDoc(env, `lw_public_roster/${pid}`, { personId: pid, personDisplayName: name, department: '連部', rankTier: 'NCO', employmentStatus: 'ACTIVE', isApproved: true });
  }
});

const D = '2027-01-07';
const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const pending = (uid: string, over: Record<string, unknown> = {}) => ({
  date: D, status: 'PENDING', submittedByLabel: '假參', submittedByName: NAMES['p-hr'], approvedByName: '',
  banCount: 1, changedAfterApproval: false, updatedBy: uid, updatedAt: serverTimestamp(), ...over,
});
const approved = (uid: string, name: string) => ({
  ...pending(uid), status: 'APPROVED', approvedByName: name,
});

describe('lw_nightout_day_approvals', () => {
  it('假參呈報 → 連長核定；一般人可讀不可寫', async () => {
    await assertSucceeds(setDoc(doc(as('hr'), `lw_nightout_day_approvals/${D}`), pending(U.hr.uid)));
    await assertFails(setDoc(doc(as('m1'), `lw_nightout_day_approvals/${D}`), approved(U.m1.uid, NAMES['p-m1'])));
    await assertSucceeds(getDoc(doc(as('m1'), `lw_nightout_day_approvals/${D}`)));
    await assertSucceeds(setDoc(doc(as('cmd'), `lw_nightout_day_approvals/${D}`), approved(U.cmd.uid, NAMES['p-cmd'])));
  });
  it('管理者可代理核定；假參不可自己核定、不可冒名', async () => {
    await assertFails(setDoc(doc(as('hr'), `lw_nightout_day_approvals/${D}`), approved(U.hr.uid, NAMES['p-hr'])));
    await assertFails(setDoc(doc(as('hr'), `lw_nightout_day_approvals/${D}`), pending(U.hr.uid, { submittedByName: NAMES['p-cmd'] })));
    await assertFails(setDoc(doc(as('cmd'), `lw_nightout_day_approvals/${D}`), approved(U.cmd.uid, NAMES['p-mgr'])));
    await assertFails(setDoc(doc(as('mgr'), `lw_nightout_day_approvals/${D}`), approved(U.mgr.uid, NAMES['p-mgr']))); // 還沒呈報不能核定
    await setDoc(doc(as('hr'), `lw_nightout_day_approvals/${D}`), pending(U.hr.uid));
    await assertSucceeds(setDoc(doc(as('mgr'), `lw_nightout_day_approvals/${D}`), approved(U.mgr.uid, NAMES['p-mgr'])));
  });
  it('已核定後假參不能改回待核定，只能標記「有異動」', async () => {
    await setDoc(doc(as('hr'), `lw_nightout_day_approvals/${D}`), pending(U.hr.uid));
    await setDoc(doc(as('cmd'), `lw_nightout_day_approvals/${D}`), approved(U.cmd.uid, NAMES['p-cmd']));
    await assertFails(setDoc(doc(as('hr'), `lw_nightout_day_approvals/${D}`), pending(U.hr.uid)));
    await assertSucceeds(setDoc(doc(as('hr'), `lw_nightout_day_approvals/${D}`),
      { ...approved(U.hr.uid, NAMES['p-cmd']), banCount: 2, changedAfterApproval: true }));
  });
  it('連長可退回呈報、收回核定；退回後要等假參再呈報，連長才能核定；假參與一般人不能退回', async () => {
    const ref = (k: keyof typeof U) => doc(as(k), `lw_nightout_day_approvals/${D}`);
    const cur = { date: D, status: 'PENDING' as const, submittedByLabel: '假參' as const, submittedByName: NAMES['p-hr'], approvedByName: '', banCount: 1, changedAfterApproval: false, returnReason: '' };
    await assertFails(returnNightOutDay(as('cmd'), { date: D, current: cur, reason: '', actorUid: U.cmd.uid })); // 沒呈報過不能退
    await setDoc(ref('hr'), pending(U.hr.uid));
    await assertFails(returnNightOutDay(as('hr'), { date: D, current: cur, reason: '', actorUid: U.hr.uid }));
    await assertFails(returnNightOutDay(as('m1'), { date: D, current: cur, reason: '', actorUid: U.m1.uid }));
    await assertSucceeds(returnNightOutDay(as('cmd'), { date: D, current: cur, reason: '少列一位', actorUid: U.cmd.uid }));
    expect((await getDoc(ref('m1'))).data()).toMatchObject({ status: 'RETURNED', returnReason: '少列一位', approvedByName: '' });
    await assertFails(setDoc(ref('cmd'), approved(U.cmd.uid, NAMES['p-cmd'])));
    await assertSucceeds(setDoc(ref('hr'), pending(U.hr.uid, { banCount: 2 })));
    await assertSucceeds(setDoc(ref('cmd'), approved(U.cmd.uid, NAMES['p-cmd'])));
    await assertFails(setDoc(ref('cmd'), { ...approved(U.cmd.uid, NAMES['p-cmd']), returnReason: 'x' }));
    await assertSucceeds(returnNightOutDay(as('mgr'), { date: D, current: { ...cur, status: 'APPROVED' }, reason: '', actorUid: U.mgr.uid }));
    await assertFails(setDoc(ref('cmd'), approved(U.cmd.uid, NAMES['p-cmd'])));
    await setDoc(ref('hr'), pending(U.hr.uid));
    await assertSucceeds(setDoc(ref('cmd'), approved(U.cmd.uid, NAMES['p-cmd'])));
    expect((await getDoc(ref('m1'))).data()).not.toHaveProperty('returnReason');
  });
});
