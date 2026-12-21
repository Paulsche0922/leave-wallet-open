import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, serverTimestamp, updateDoc } from 'firebase/firestore';
import { extendOwnDischargeDate } from '../../src/services/dischargeDateService';
import { asUser, makeEnv, personSeed, profile, seedBase, seedDoc, U } from './helpers';

/** 本人延後退伍日：免核定立即生效；只能往後、只能改自己、只能動這一欄 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });
const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const raw = (k: keyof typeof U, pid: string, p: object, extra: object = {}) =>
  updateDoc(doc(as(k), 'lw_personnel', pid), { submittedProfile: p, approvedProfile: p, updatedAt: serverTimestamp(), updatedBy: U[k].uid, ...extra });
const base = profile('人員p-m1'); // 退伍日 2028-06-30

describe('本人自填退伍日', () => {
  it('往後延立即生效並留下通知', async () => {
    await extendOwnDischargeDate(as('m1'), 'p-m1', '2032-06-30', U.m1.uid);
    const d = (await getDoc(doc(as('cmd'), 'lw_personnel/p-m1'))).data()!;
    expect([d.approvedProfile.expectedDischargeDate, d.submittedProfile.expectedDischargeDate, d.approvalStatus]).toEqual(['2032-06-30', '2032-06-30', 'APPROVED']);
    const notices = await getDocs(collection(as('hr'), 'lw_activity_notices'));
    expect(notices.docs.map((n) => n.data().detail)).toEqual(['2028/06/30 → 2032/06/30']);
  });
  it('待核定的異動維持待核定，只有退伍日先生效；尚未核定的新人也能改', async () => {
    const seed = personSeed(U.m1, U.m1.uid);
    await seedDoc(env, 'lw_personnel/p-m1', { ...seed, submittedProfile: { ...base, department: '二排' }, approvalStatus: 'PENDING' });
    await extendOwnDischargeDate(as('m1'), 'p-m1', '2030-01-31', U.m1.uid);
    const d = (await getDoc(doc(as('cmd'), 'lw_personnel/p-m1'))).data()!;
    expect([d.approvedProfile.department, d.submittedProfile.department, d.approvedProfile.expectedDischargeDate, d.approvalStatus]).toEqual(['一排', '二排', '2030-01-31', 'PENDING']);
    await seedDoc(env, 'lw_personnel/p-m2', personSeed(U.m2, U.m2.uid, false));
    await extendOwnDischargeDate(as('m2'), 'p-m2', '2030-01-31', U.m2.uid);
  });
  it('改早、夾帶其他欄位、改別人、日期格式不對、已封存一律拒絕', async () => {
    await assertFails(raw('m1', 'p-m1', { ...base, expectedDischargeDate: '2027-06-30' }));
    await assertFails(raw('m1', 'p-m1', { ...base, expectedDischargeDate: '2030-13-30' }));
    await assertFails(raw('m1', 'p-m1', { ...base, expectedDischargeDate: '2030-06-30', nightOutTier: 'STAY_ELIGIBLE' }));
    await assertFails(raw('m1', 'p-m1', { ...base, expectedDischargeDate: '2030-06-30' }, { approvalStatus: 'PENDING' }));
    await assertFails(raw('m1', 'p-m2', { ...profile('人員p-m2'), expectedDischargeDate: '2030-06-30' }));
    await assertSucceeds(raw('m1', 'p-m1', { ...base, expectedDischargeDate: '2030-06-30' }));
    await seedDoc(env, 'lw_personnel/p-m1', { ...personSeed(U.m1, U.m1.uid), employmentStatus: 'ARCHIVED_DISCHARGED' });
    await assertFails(raw('m1', 'p-m1', { ...base, expectedDischargeDate: '2031-06-30' }));
  });
});
