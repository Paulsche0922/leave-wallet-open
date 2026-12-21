import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { anon, asUser, makeEnv, seedBase, U } from './helpers';
import { commitPasswordReset, issuePasswordResetCode, revokePasswordResetCode } from '../../src/services/passwordResetService';
import { loginEmailFor } from '../../src/services/authAndOnboardingService';
import type { Personnel } from '../../src/types/models';

/** 密碼重設碼：假參只能發給一般使用者、連長可發給任何人；本人憑碼承接原帳號且角色不變、原帳號停用 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const db = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const alias = (phone: string) => `${phone}.rabc123@leave-wallet.invalid`;
const newUser = (uid: string, phone: string) => env.authenticatedContext(uid, { email: alias(phone), firebase: { sign_in_provider: 'password' } }).firestore() as unknown as Firestore;
const person = async (k: keyof typeof U) => (await getDoc(doc(db('cmd'), `lw_personnel/${U[k].personId}`))).data() as Personnel;
const redeem = (k: keyof typeof U, code: string, role: string, over: Partial<{ oldAccountUid: string; personId: string }> = {}) =>
  commitPasswordReset(newUser(`new-${k}`, U[k].phone), {
    uid: `new-${k}`, email: alias(U[k].phone), phone: U[k].phone, code, personId: U[k].personId, oldAccountUid: U[k].uid, role, ...over,
  });

describe('lw_password_resets', () => {
  it('假參發給一般使用者 → 本人重設：角色不變、原帳號停用、登入改用別名', async () => {
    const code = await issuePasswordResetCode(db('hr'), await person('m1'), '上兵 王小明', U.hr.uid);
    await assertSucceeds(redeem('m1', code, 'member'));
    const cmd = db('cmd');
    expect((await getDoc(doc(cmd, `lw_accounts/${U.m1.uid}`))).data()?.disabled).toBe(true);
    expect((await getDoc(doc(cmd, 'lw_accounts/new-m1'))).data()?.role).toBe('member');
    expect((await getDoc(doc(cmd, `lw_personnel/${U.m1.personId}`))).data()?.accountUid).toBe('new-m1');
    expect(await loginEmailFor(anon(env), U.m1.phone)).toBe(alias(U.m1.phone));
    // 用過不能再用
    await assertFails(redeem('m1', code, 'member', { oldAccountUid: 'new-m1' }));
  });
  it('假參不能發給管理職；連長可以，假參重設後仍是假參；不能把角色升級', async () => {
    await assertFails(issuePasswordResetCode(db('hr'), await person('mgr'), '中尉 管理者', U.hr.uid));
    await assertFails(issuePasswordResetCode(db('m2'), await person('m1'), '上兵 王小明', U.m2.uid));
    const code = await issuePasswordResetCode(db('cmd'), await person('hr'), '中士 陳假參', U.cmd.uid);
    await assertFails(redeem('hr', code, 'commander'));
    await assertSucceeds(redeem('hr', code, 'hr'));
  });
  it('碼不是發給這個人、或沒停用原帳號 → 拒絕', async () => {
    const code = await issuePasswordResetCode(db('cmd'), await person('m1'), '上兵 王小明', U.cmd.uid);
    await assertFails(redeem('m2', code, 'member'));
    await assertFails(redeem('m1', code, 'member', { oldAccountUid: U.m2.uid }));
  });
  it('連長與假參可查詢重設紀錄並撤銷未用碼；管理者／一般人不可列舉；已用碼不可撤銷；連長不可替自己發碼', async () => {
    const code = await issuePasswordResetCode(db('cmd'), await person('m1'), '上兵 王小明', U.cmd.uid);
    await assertSucceeds(getDocs(collection(db('cmd'), 'lw_password_resets')));
    await assertSucceeds(getDocs(collection(db('hr'), 'lw_password_resets')));
    await assertFails(getDocs(collection(db('mgr'), 'lw_password_resets')));
    await assertFails(getDocs(collection(db('m1'), 'lw_password_resets')));
    await assertFails(issuePasswordResetCode(db('cmd'), await person('cmd'), '上尉 連長', U.cmd.uid));

    await assertSucceeds(revokePasswordResetCode(db('cmd'), code));
    await assertFails(redeem('m1', code, 'member'));

    const code2 = await issuePasswordResetCode(db('hr'), await person('m2'), '一兵 李小華', U.hr.uid);
    await assertSucceeds(redeem('m2', code2, 'member'));
    await assertFails(revokePasswordResetCode(db('cmd'), code2));
  });
});
