import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, Timestamp, where } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, seedDoc, U } from './helpers';

/** 連隊異動通知（lw_activity_notices）：去敏摘要，連長／假參／當期值星可讀全部，本人只讀自己，禁含手機與偽造 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore(); await seedBase(env);
  await seedDoc(env, 'lw_duty/current', {
    dutyOfficerUids: [U.m2.uid], dutyOfficerPersonIds: [U.m2.personId], dutyNcoUids: [], dutyNcoPersonIds: [],
    validFrom: Timestamp.fromMillis(Date.now() - 3_600_000), validUntil: Timestamp.fromMillis(Date.now() + 86_400_000),
    updatedBy: U.cmd.uid, updatedAt: Timestamp.now(),
  });
});

const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const mk = (uid: string, over: Record<string, unknown> = {}) => ({
  personId: U.m1.personId, personDisplayName: '上兵 王小明', category: 'PERSONNEL',
  title: '人員基本資料已核定', detail: '連長已核定生效',
  createdBy: uid, updatedBy: uid, updatedAt: serverTimestamp(), ...over,
});

describe('lw_activity_notices', () => {
  it('連長／假參／當期值星可讀全部，本人只讀自己；含手機或偽造核准／刪除均拒絕', async () => {
    await assertSucceeds(setDoc(doc(as('hr'), 'lw_activity_notices/n1'), mk(U.hr.uid)));
    await assertSucceeds(getDocs(query(collection(as('cmd'), 'lw_activity_notices'), orderBy('updatedAt', 'desc'), limit(20))));
    await assertSucceeds(getDocs(query(collection(as('hr'), 'lw_activity_notices'), orderBy('updatedAt', 'desc'), limit(20))));
    const dutySnap = await assertSucceeds(getDocs(query(collection(as('m2'), 'lw_activity_notices'), orderBy('updatedAt', 'desc'), limit(20))));
    expect(dutySnap.docs).toHaveLength(1);
    const ownSnap = await assertSucceeds(getDocs(query(collection(as('m1'), 'lw_activity_notices'), where('personId', '==', U.m1.personId))));
    expect(ownSnap.docs).toHaveLength(1);

    await assertFails(setDoc(doc(as('m1'), 'lw_activity_notices/bad-approve'), mk(U.m1.uid, { category: 'APPROVE' })));
    await assertFails(setDoc(doc(as('hr'), 'lw_activity_notices/bad-delete'), mk(U.hr.uid, { category: 'DELETE' })));
    await assertFails(setDoc(doc(as('cmd'), 'lw_activity_notices/bad-phone'), mk(U.cmd.uid, { detail: '0912345678' })));
    await assertSucceeds(setDoc(doc(as('m1'), 'lw_activity_notices/self-change'), mk(U.m1.uid, { category: 'CHANGE', title: '換班已撤銷' })));
  });
});
