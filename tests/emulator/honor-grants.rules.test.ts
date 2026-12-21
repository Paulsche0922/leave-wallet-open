import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { asUser, makeEnv, personSeed, profile, seedBase, seedDoc, U } from './helpers';
import { grantHonorLeave, revokeHonorGrant, type HonorGrant } from '../../src/services/honorGrantService';
import { submitLeaveRequest } from '../../src/services/leaveRequestService';
import { verifyWalletFromServer } from '../../src/services/walletVerifyService';
import type { Personnel } from '../../src/types/models';

/** 連長核給榮譽假：核給單全連可讀、只有連長能寫、額度池同批一致；核給後才可送榮譽假單 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore(); await seedBase(env);
  await seedDoc(env, 'lw_personnel/p-m1', {
    ...personSeed(U.m1, U.m1.uid), rollcallPersonId: 'rc-m1',
    submittedProfile: profile('王小明', { residenceZone: 'LOCAL_COUNTY' }), approvedProfile: profile('王小明', { residenceZone: 'LOCAL_COUNTY' }),
    createdAt: new Date(), updatedAt: new Date(),
  });
});
const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const target = [{ personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排' }];
const give = (k: keyof typeof U, days = 1) => grantHonorLeave(as(k), { people: target, year: 2026, days, category: 'RECRUIT', reason: '招募 3 員入營', actor: { uid: U[k].uid, name: '上尉 連長' } });

describe('lw_honor_grants / lw_honor_pools', () => {
  it('連長核給：核給單與假池同批寫入，全連可讀核給單；假參不能核給；假池只有本人與幹部能讀', async () => {
    await assertFails(give('hr'));
    await assertSucceeds(give('cmd', 1));
    await assertSucceeds(give('cmd', 0.5));
    const pool = await getDoc(doc(as('cmd'), 'lw_honor_pools/p-m1_2026'));
    expect(pool.data()?.grantedDays).toBe(1.5);
    const seen = await getDocs(collection(as('m2'), 'lw_honor_grants'));
    expect(seen.size).toBe(2);
    expect(seen.docs[0].data().reason).toBe('招募 3 員入營');
    await assertSucceeds(getDoc(doc(as('m1'), 'lw_honor_pools/p-m1_2026')));
    await assertFails(getDoc(doc(as('m2'), 'lw_honor_pools/p-m1_2026')));
  });

  it('不能只改假池灌額度、不能核給單與假池數字對不上、事由不能空白', async () => {
    await assertFails(setDoc(doc(as('cmd'), 'lw_honor_pools/p-m1_2026'), {
      personId: 'p-m1', year: 2026, grantedDays: 30, lastGrantId: 'HG_x_p-m1', updatedBy: U.cmd.uid, updatedAt: serverTimestamp(),
    }));
    const cmd = as('cmd');
    const bad = writeBatch(cmd);
    const base = { personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', year: 2026, days: 1, category: 'RECRUIT', status: 'ACTIVE', grantedBy: U.cmd.uid, grantedByName: '連長', createdAt: serverTimestamp(), updatedBy: U.cmd.uid, updatedAt: serverTimestamp() };
    bad.set(doc(cmd, 'lw_honor_grants/HG_a_p-m1'), { ...base, reason: '招募有功' });
    bad.set(doc(cmd, 'lw_honor_pools/p-m1_2026'), { personId: 'p-m1', year: 2026, grantedDays: 5, lastGrantId: 'HG_a_p-m1', updatedBy: U.cmd.uid, updatedAt: serverTimestamp() });
    await assertFails(bad.commit());
    await expect(grantHonorLeave(as('cmd'), { people: target, year: 2026, days: 1, category: 'OTHER', reason: ' ', actor: { uid: U.cmd.uid, name: '連長' } })).rejects.toThrow(/事由/);
  });

  it('沒有核給不能送榮譽假單；核給後可送、存摺核對算得到；撤銷後假池扣回', async () => {
    const person = (await getDoc(doc(as('cmd'), 'lw_personnel/p-m1'))).data() as Personnel;
    const draft = {
      personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
      year: 2026, leaveType: 'HONOR', startDate: '2026-12-14', endDate: '2026-12-14',
      startAt: '2026-12-13T16:00:00+08:00', endAt: '2026-12-15T07:30:00+08:00', days: 1, fractionalHours: 0,
      reason: '返家', dutyDeputyId: null, dutyDeputyDisplayName: null,
      cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
      trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null,
      ritualName: null, ritualNoticeYear: null, continuousAwayDays: 1, requiresBattalionApproval: false,
    } as const;
    await assertFails(submitLeaveRequest(as('m1'), draft, U.m1.uid));
    await give('cmd', 1);
    expect(await verifyWalletFromServer(as('m1'), { person, year: 2026, allocations: [{ leaveType: 'HONOR', days: 1 }] })).toBeNull();
    await assertSucceeds(submitLeaveRequest(as('m1'), draft, U.m1.uid));

    const g = (await getDocs(collection(as('cmd'), 'lw_honor_grants'))).docs[0];
    const grant = { id: g.id, ...g.data(), createdAtMs: 0 } as unknown as HonorGrant;
    await assertFails(revokeHonorGrant(as('hr'), grant, '誤植', U.hr.uid));
    await revokeHonorGrant(as('cmd'), grant, '誤植名單', U.cmd.uid);
    expect((await getDoc(doc(as('cmd'), 'lw_honor_pools/p-m1_2026'))).data()?.grantedDays).toBe(0);
    expect((await getDoc(doc(as('cmd'), `lw_honor_grants/${g.id}`))).data()?.status).toBe('REVOKED');
  });
});
