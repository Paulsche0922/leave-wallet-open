import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, seedDoc, U } from './helpers';

/** 指定外散：僅連長可直接設定／解除 active；假參只能提出或撤回申請；本人只讀自己 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore(); await seedBase(env);
  await seedDoc(env, 'lw_public_roster/p-hr', { personId: 'p-hr', personDisplayName: '中士 陳假參', department: '連部', rankTier: 'NCO', employmentStatus: 'ACTIVE', isApproved: true });
});

const D = '2027-01-08';
const data = (uid: string, label: '連長' | '假參', pid = 'p-m1', over: Record<string, unknown> = {}) => ({
  date: D, personId: pid, personDisplayName: '上兵 測試', department: '一排', mode: 'PASS_ONLY', active: true,
  reason: '明早集合', setByRoleLabel: label, updatedBy: uid, updatedAt: serverTimestamp(), ...over,
});
const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

describe('lw_nightout_directives', () => {
  it('連長可直接指定／解除；假參不可直接改 active，只能送出申請（不動 active）', async () => {
    await assertSucceeds(setDoc(doc(as('cmd'), `lw_nightout_directives/${D}_p-m1`), data(U.cmd.uid, '連長')));
    await assertFails(setDoc(doc(as('hr'), `lw_nightout_directives/${D}_p-m2`), data(U.hr.uid, '假參', 'p-m2')));
    await assertSucceeds(setDoc(doc(as('hr'), `lw_nightout_directives/${D}_p-m2`), data(U.hr.uid, '假參', 'p-m2', {
      active: false, reason: '', pendingAction: 'PASS_ONLY', pendingReason: '明早集合', pendingByName: '中士 陳假參', pendingByUid: U.hr.uid,
    })));
    expect((await getDoc(doc(as('m2'), `lw_nightout_directives/${D}_p-m2`))).data()?.active).toBe(false);
    await assertFails(setDoc(doc(as('mgr'), `lw_nightout_directives/${D}_p-m1`), data(U.mgr.uid, '連長')));
    await assertFails(setDoc(doc(as('m1'), `lw_nightout_directives/${D}_p-m1`), { ...data(U.m1.uid, '連長'), active: false }));
  });
  it('當期值星官可提出「只能外散」申請（不動 active、署名須為本人公開名冊姓名）；卸任後即不可', async () => {
    await seedDoc(env, `lw_public_roster/${U.m1.personId}`, { personId: U.m1.personId, personDisplayName: '下士 值星官', department: '一排', rankTier: 'NCO', employmentStatus: 'ACTIVE', isApproved: true });
    const duty = (ms: number) => seedDoc(env, 'lw_duty/current', {
      dutyOfficerUids: [U.m1.uid], dutyOfficerPersonIds: [U.m1.personId], dutyNcoUids: [], dutyNcoPersonIds: [],
      validFrom: Timestamp.fromMillis(Date.now() - 3_600_000), validUntil: Timestamp.fromMillis(Date.now() + ms),
      updatedBy: U.cmd.uid, updatedAt: Timestamp.now(),
    });
    await duty(86_400_000);
    const req = (name: string) => data(U.m1.uid, '假參', 'p-m2', {
      active: false, reason: '', pendingAction: 'PASS_ONLY', pendingReason: '明早集合', pendingByName: name, pendingByUid: U.m1.uid,
    });
    await assertFails(setDoc(doc(as('m1'), `lw_nightout_directives/${D}_p-m2`), data(U.m1.uid, '假參', 'p-m2')));
    await assertFails(setDoc(doc(as('m1'), `lw_nightout_directives/${D}_p-m2`), req('中士 冒名')));
    await assertSucceeds(setDoc(doc(as('m1'), `lw_nightout_directives/${D}_p-m2`), req('下士 值星官')));
    await duty(-60_000);
    await assertFails(setDoc(doc(as('m1'), `lw_nightout_directives/${D}_p-m2`), { ...req('下士 值星官'), pendingReason: '改事由' }));
  });
  it('格式不符（文件代號、mode、電話）一律拒絕', async () => {
    await assertFails(setDoc(doc(as('cmd'), `lw_nightout_directives/${D}_p-xx`), data(U.cmd.uid, '連長')));
    await assertFails(setDoc(doc(as('cmd'), `lw_nightout_directives/${D}_p-m1`), { ...data(U.cmd.uid, '連長'), mode: 'BAN_ALL' }));
    await assertFails(setDoc(doc(as('cmd'), `lw_nightout_directives/${D}_p-m1`), { ...data(U.cmd.uid, '連長'), reason: '聯絡 0912345678' }));
  });
  it('本人只讀得到自己（含尚未建立），讀不到別人', async () => {
    await setDoc(doc(as('cmd'), `lw_nightout_directives/${D}_p-m1`), data(U.cmd.uid, '連長'));
    await assertSucceeds(getDoc(doc(as('m1'), `lw_nightout_directives/${D}_p-m1`)));
    await assertSucceeds(getDoc(doc(as('m2'), `lw_nightout_directives/${D}_p-m2`)));
    await assertFails(getDoc(doc(as('m2'), `lw_nightout_directives/${D}_p-m1`)));
  });
});
