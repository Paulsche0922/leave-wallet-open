import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, where, type Firestore } from 'firebase/firestore';
import { makeEnv, seedBase, seedDoc } from './helpers';

/** 點名簿以匿名登入只讀 rollcall_leave_sync；不得讀寫休假存摺其他任何資料，也不得回寫同步表 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

const syncDoc = {
  schemaVersion: 1, syncId: 'WS_s1', rollcallPersonId: 'rc-1', walletPersonId: 'p-m1', rollcallStatus: 'LEAVE',
  startAt: '2027-01-08T16:00:00+08:00', endAt: '2027-01-11T07:30:00+08:00', state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
};
beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  await seedDoc(env, 'rollcall_leave_sync/WS_s1', syncDoc);
  await seedDoc(env, 'lw_activations/ABCDEFGHJK', { type: 'SELF_REGISTER', personId: null, phone: null });
});

const rollcall = (): Firestore => env.authenticatedContext('anon-rc', { firebase: { sign_in_provider: 'anonymous' } } as never).firestore() as unknown as Firestore;

describe('點名簿匿名唯讀', () => {
  it('可依日期查詢與讀取同步表', async () => {
    await assertSucceeds(getDocs(query(collection(rollcall(), 'rollcall_leave_sync'), where('endAt', '>=', '2027-01-09T00:00:00+08:00'))));
    await assertSucceeds(getDoc(doc(rollcall(), 'rollcall_leave_sync/WS_s1')));
  });
  it('不可新增、修改、刪除同步表（不回寫休假存摺）', async () => {
    await assertFails(setDoc(doc(rollcall(), 'rollcall_leave_sync/WS_s2'), { ...syncDoc, syncId: 'WS_s2' }));
    await assertFails(updateDoc(doc(rollcall(), 'rollcall_leave_sync/WS_s1'), { state: 'CANCELLED', revision: 2 }));
    await assertFails(deleteDoc(doc(rollcall(), 'rollcall_leave_sync/WS_s1')));
  });
  it('不可讀休假存摺人員、帳號、假單、開通碼，也不可自建帳號', async () => {
    await assertFails(getDoc(doc(rollcall(), 'lw_personnel/p-m1')));
    await assertFails(getDocs(collection(rollcall(), 'lw_public_roster')));
    await assertFails(getDocs(collection(rollcall(), 'lw_weekly_schedules')));
    await assertFails(getDocs(collection(rollcall(), 'lw_leave_requests')));
    await assertFails(getDoc(doc(rollcall(), 'lw_activations/ABCDEFGHJK')));
    await assertFails(getDoc(doc(rollcall(), 'lw_accounts/anon-rc')));
    await assertFails(setDoc(doc(rollcall(), 'lw_accounts/anon-rc'), { role: 'commander' }));
  });
  it('未登入仍不可讀同步表', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore() as unknown as Firestore, 'rollcall_leave_sync/WS_s1')));
  });
});
