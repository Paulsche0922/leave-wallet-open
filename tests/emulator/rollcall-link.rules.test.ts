import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { dutyConfirmRollcallLinks, reconcileRollcallLinks } from '../../src/services/rollcallLinkService';
import type { Personnel } from '../../src/types/models';
import { asUser, makeEnv, seedBase, seedDoc, U } from './helpers';

/** 點名簿對應：值星官／值星班長、假參、連長皆可直接對上、改配對或解除（免審核）；非值星一般人拒絕；鏡像須一致 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore(); await seedBase(env);
  await seedDoc(env, 'lw_duty/current', {
    dutyOfficerUids: [U.m1.uid], dutyOfficerPersonIds: [U.m1.personId], dutyNcoUids: [], dutyNcoPersonIds: [],
    validFrom: Timestamp.fromMillis(Date.now() - 3_600_000), validUntil: Timestamp.fromMillis(Date.now() + 86_400_000),
    updatedBy: U.cmd.uid, updatedAt: Timestamp.now(),
  });
});
const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const pair = (pid: string, rc: string | null) => ({ personId: pid, rollcallPersonId: rc, label: pid });

describe('lw_rollcall_links ＋ 免審核直接對應', () => {
  it('當期值星與假參皆可直接對上、修改既有對應、解除對應（主檔＋鏡像同步）；非值星一般人拒絕', async () => {
    expect((await dutyConfirmRollcallLinks(as('m1'), [pair('p-m2', 'RC-002')], U.m1.uid)).ok).toEqual(['p-m2']);
    expect((await getDoc(doc(as('cmd'), 'lw_personnel/p-m2'))).data()?.rollcallPersonId).toBe('RC-002');
    expect((await getDoc(doc(as('m2'), 'lw_rollcall_links/p-m2'))).data()?.rollcallPersonId).toBe('RC-002');

    // 值星可直接改配對或解除（免審核）
    expect((await dutyConfirmRollcallLinks(as('m1'), [pair('p-m2', 'RC-999')], U.m1.uid)).ok).toEqual(['p-m2']);
    expect((await dutyConfirmRollcallLinks(as('hr'), [pair('p-m2', null)], U.hr.uid)).ok).toEqual(['p-m2']);
    expect((await getDoc(doc(as('cmd'), 'lw_personnel/p-m2'))).data()?.rollcallPersonId).toBe(null);

    // 非值星一般人拒絕
    expect((await dutyConfirmRollcallLinks(as('m2'), [pair('p-hr', 'RC-004')], U.m2.uid)).failed).toEqual(['p-hr']);
  });
  it('值星只能改 rollcallPersonId，不能動其他欄位；沒有鏡像也不行', async () => {
    await assertFails(updateDoc(doc(as('m1'), 'lw_personnel/p-m2'), { rollcallPersonId: 'RC-002', employmentStatus: 'ARCHIVED_DISCHARGED', updatedAt: serverTimestamp(), updatedBy: U.m1.uid }));
    await assertFails(updateDoc(doc(as('m1'), 'lw_personnel/p-m2'), { rollcallPersonId: 'RC-002', updatedAt: serverTimestamp(), updatedBy: U.m1.uid }));
  });
  it('鏡像不能和主檔不一致', async () => {
    await assertFails(setDoc(doc(as('m2'), 'lw_rollcall_links/p-m2'), { rollcallPersonId: 'RC-FAKE', updatedBy: U.m2.uid, updatedAt: serverTimestamp() }));
    const cmdDb = as('cmd');
    const b = writeBatch(cmdDb);
    b.set(doc(cmdDb, 'lw_rollcall_links/p-m2'), { rollcallPersonId: 'RC-X', updatedBy: U.cmd.uid, updatedAt: serverTimestamp() });
    await assertFails(b.commit());
  });
  it('幹部開頁自動補齊鏡像（只寫有差異的）', async () => {
    await assertSucceeds(updateDoc(doc(as('cmd'), 'lw_personnel/p-m1'), { rollcallPersonId: 'RC-001', updatedAt: serverTimestamp(), updatedBy: U.cmd.uid }));
    const people = [{ personId: 'p-m1', rollcallPersonId: 'RC-001' }, { personId: 'p-m2', rollcallPersonId: null }] as unknown as Personnel[];
    expect(await reconcileRollcallLinks(as('hr'), people, new Map(), U.hr.uid)).toBe(1);
    expect((await getDoc(doc(as('m2'), 'lw_rollcall_links/p-m1'))).data()?.rollcallPersonId).toBe('RC-001');
    expect(await reconcileRollcallLinks(as('hr'), people, new Map([['p-m1', 'RC-001']]), U.hr.uid)).toBe(0);
  });
});
