import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore';
import { updateOwnIdentity } from '../../src/services/selfProfileService';
import { asUser, makeEnv, personSeed, profile, seedBase, seedDoc, U } from './helpers';

/** 本人改姓名、級職、班組：免核定立即生效；不能改別人、不能夾帶其他欄位 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });
const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const next = { name: '新名字', rank: '下士', department: '第二班' };
const good = { ...profile('人員p-m1'), ...next, rankTier: 'NCO' };

function raw(k: keyof typeof U, pid: string, p: Record<string, unknown>, opt: { extra?: object; pub?: object | null } = {}) {
  const db = as(k); const b = writeBatch(db);
  b.update(doc(db, 'lw_personnel', pid), { submittedProfile: p, approvedProfile: p, updatedAt: serverTimestamp(), updatedBy: U[k].uid, ...opt.extra });
  if (opt.pub !== null) b.set(doc(db, 'lw_public_roster', pid), {
    personId: pid, personDisplayName: `${p.rank} ${p.name}`, department: p.department, rankTier: p.rankTier,
    employmentStatus: 'ACTIVE', isApproved: true, updatedBy: U[k].uid, updatedAt: serverTimestamp(), ...opt.pub,
  });
  return b.commit();
}

describe('本人修改基本資料', () => {
  it('立即生效、公開名冊同步、連長收到前後對照', async () => {
    await updateOwnIdentity(as('m1'), 'p-m1', next, U.m1.uid);
    const d = (await getDoc(doc(as('cmd'), 'lw_personnel/p-m1'))).data()!;
    expect(d.approvedProfile).toEqual(d.submittedProfile);
    expect(d.approvedProfile).toMatchObject({ ...next, rankTier: 'NCO', expectedDischargeDate: '2028-06-30' });
    expect(d.approvalStatus).toBe('APPROVED');
    expect((await getDoc(doc(as('m2'), 'lw_public_roster/p-m1'))).data()).toMatchObject({ personDisplayName: '下士 新名字', department: '第二班', rankTier: 'NCO', isApproved: true });
    const n = await getDocs(collection(as('hr'), 'lw_activity_notices'));
    expect(n.docs.map((x) => x.data().detail)).toEqual(['姓名 人員p-m1 → 新名字；級職 上兵 → 下士；班組 一排 → 第二班']);
  });
  it('其他欄位等核定時照樣等；還沒核定的新人也能改，但不會推到點名簿', async () => {
    await seedDoc(env, 'lw_personnel/p-m1', { ...personSeed(U.m1, U.m1.uid), rollcallPersonId: 'RC-1', submittedProfile: { ...profile('人員p-m1'), residenceZone: 'FAR_COUNTY' }, approvalStatus: 'PENDING' });
    expect((await updateOwnIdentity(as('m1'), 'p-m1', next, U.m1.uid)).rollcallPersonId).toBe('RC-1');
    const d = (await getDoc(doc(as('cmd'), 'lw_personnel/p-m1'))).data()!;
    expect([d.approvedProfile.residenceZone, d.submittedProfile.residenceZone, d.approvedProfile.rank, d.approvalStatus]).toEqual(['LOCAL_COUNTY', 'FAR_COUNTY', '下士', 'PENDING']);
    await seedDoc(env, 'lw_personnel/p-m2', { ...personSeed(U.m2, U.m2.uid, false), rollcallPersonId: 'RC-2' });
    expect((await updateOwnIdentity(as('m2'), 'p-m2', next, U.m2.uid)).rollcallPersonId).toBeNull();
    expect((await getDoc(doc(as('cmd'), 'lw_public_roster/p-m2'))).data()!.isApproved).toBe(false);
  });
  it('改別人、夾帶欄位、級職與官士兵別不符、沒同步公開名冊、已封存一律拒絕', async () => {
    await assertFails(raw('m1', 'p-m2', { ...profile('人員p-m2'), ...next, rankTier: 'NCO' }));
    await assertFails(raw('m1', 'p-m1', { ...good, nightOutTier: 'STAY_ELIGIBLE' }));
    await assertFails(raw('m1', 'p-m1', { ...good, expectedDischargeDate: '2027-01-01' }));
    await assertFails(raw('m1', 'p-m1', { ...good, rankTier: 'OFFICER' }));
    await assertFails(raw('m1', 'p-m1', { ...good, department: '亂填' }));
    await assertFails(raw('m1', 'p-m1', { ...good, name: '甲0911222333' }));
    await assertFails(raw('m1', 'p-m1', good, { extra: { approvalStatus: 'PENDING' } }));
    await assertFails(raw('m1', 'p-m1', good, { pub: null }));
    await assertFails(raw('m1', 'p-m1', good, { pub: { personDisplayName: '上尉 別人' } }));
    await assertSucceeds(raw('m1', 'p-m1', good));
    await seedDoc(env, 'lw_personnel/p-m1', { ...personSeed(U.m1, U.m1.uid), employmentStatus: 'ARCHIVED_DISCHARGED' });
    await assertFails(raw('m1', 'p-m1', good));
  });
});
