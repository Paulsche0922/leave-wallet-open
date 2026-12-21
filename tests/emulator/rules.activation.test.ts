import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { asUser, makeEnv, personSeed, profile, seedActivation, seedBase, seedDoc, U } from './helpers';
import { commitPersonBound, commitWithProfile } from '../../src/services/authAndOnboardingService';
import { submitSeniorityCorrectionRequest } from '../../src/services/seniorityRequestService';
import { reenlistBreak } from '../../src/utils/reenlistEngine';
import { activationDoc } from '../../src/services/docBuilders';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  await seedDoc(env, 'lw_personnel/p-new', { ...personSeed({ personId: 'p-new', phone: '0933000111' }, null), createdAt: new Date(), updatedAt: new Date() });
});

const NEW_PHONE = '0933000111';
const newbie = (uid = 'u-new', phone = NEW_PHONE) => asUser(env, uid, phone);

describe('管理端代建檔人員：限時一次性開通碼', () => {
  it('正確開通碼＋本人手機 → 成功綁定', async () => {
    await seedActivation(env, 'GOODCODE2345', { personId: 'p-new', phone: NEW_PHONE });
    await assertSucceeds(commitPersonBound(newbie(), 'u-new', { code: 'GOODCODE2345', personId: 'p-new' }, NEW_PHONE));
    const acct = await getDoc(doc(newbie(), 'lw_accounts/u-new'));
    expect(acct.data()?.role).toBe('member');
  });
  it('同一開通碼不可第二次使用', async () => {
    await seedActivation(env, 'ONCECODE2345', { personId: 'p-new', phone: NEW_PHONE });
    await commitPersonBound(newbie(), 'u-new', { code: 'ONCECODE2345', personId: 'p-new' }, NEW_PHONE);
    await assertFails(commitPersonBound(newbie('u-new2'), 'u-new2', { code: 'ONCECODE2345', personId: 'p-new' }, NEW_PHONE));
  });
  it('過期開通碼拒絕', async () => {
    await seedActivation(env, 'OLDCODE23456', { personId: 'p-new', phone: NEW_PHONE, expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await assertFails(commitPersonBound(newbie(), 'u-new', { code: 'OLDCODE23456', personId: 'p-new' }, NEW_PHONE));
  });
  it('已撤銷開通碼拒絕', async () => {
    await seedActivation(env, 'REVOKED23456', { personId: 'p-new', phone: NEW_PHONE, revoked: true });
    await assertFails(commitPersonBound(newbie(), 'u-new', { code: 'REVOKED23456', personId: 'p-new' }, NEW_PHONE));
  });
  it('別人的手機不能拿這組碼開通（手機末四碼不是驗證）', async () => {
    await seedActivation(env, 'PHONECODE234', { personId: 'p-new', phone: NEW_PHONE });
    await assertFails(commitPersonBound(newbie('u-evil', '0944000222'), 'u-evil', { code: 'PHONECODE234', personId: 'p-new' }, '0944000222'));
  });
  it('拿開通碼綁到別人的主檔會被拒絕', async () => {
    await seedActivation(env, 'OTHERCODE234', { personId: 'p-new', phone: NEW_PHONE });
    await assertFails(commitPersonBound(newbie(), 'u-new', { code: 'OTHERCODE234', personId: 'p-m1' }, NEW_PHONE));
  });
});

describe('開通碼產生權限', () => {
  it('一般使用者不可產生開通碼', async () => {
    const m1 = asUser(env, U.m1.uid, U.m1.phone);
    await assertFails(setDoc(doc(m1, 'lw_activations/MEMBERCDE234'), activationDoc({ type: 'PERSON_BOUND', personId: 'p-new', phone: NEW_PHONE, actorUid: U.m1.uid })));
  });
  it('假參可產生人員開通碼，但不可產生自助邀請碼（連長專屬）', async () => {
    const hr = asUser(env, U.hr.uid, U.hr.phone);
    await assertSucceeds(setDoc(doc(hr, 'lw_activations/HRCDE2345678'), activationDoc({ type: 'PERSON_BOUND', personId: 'p-new', phone: NEW_PHONE, actorUid: U.hr.uid })));
    await assertFails(setDoc(doc(hr, 'lw_activations/HRNVTE234567'), activationDoc({ type: 'SELF_REGISTER', personId: null, phone: null, actorUid: U.hr.uid })));
  });
  it('有效期限不可超過 7 天', async () => {
    const cmd = asUser(env, U.cmd.uid, U.cmd.phone);
    const d = { ...activationDoc({ type: 'SELF_REGISTER', personId: null, phone: null, actorUid: U.cmd.uid }), expiresAt: Timestamp.fromMillis(Date.now() + 8 * 86_400_000) };
    await assertFails(setDoc(doc(cmd, 'lw_activations/LNGCDE234567'), d));
    await assertSucceeds(setDoc(doc(cmd, 'lw_activations/KCDE23456789'), activationDoc({ type: 'SELF_REGISTER', personId: null, phone: null, actorUid: U.cmd.uid, ttlHours: 168 })));
  });
  it('一般使用者不可列出開通碼', async () => {
    const m1 = asUser(env, U.m1.uid, U.m1.phone);
    await assertFails(getDocs(collection(m1, 'lw_activations')));
  });
  it('前端不能自行產生連長開通碼', async () => {
    const cmd = asUser(env, U.cmd.uid, U.cmd.phone);
    const d = { ...activationDoc({ type: 'SELF_REGISTER', personId: null, phone: null, actorUid: U.cmd.uid }), type: 'BOOTSTRAP_COMMANDER', grantRole: 'commander' };
    await assertFails(setDoc(doc(cmd, 'lw_activations/BTCDE2345678'), d));
  });
});

describe('連隊邀請碼自助填報與連長首位開通', () => {
  it('邀請碼自助開通：原住民＋三組族別＋已對到點名簿 → 仍可成功（規則運算量不超限）', async () => {
    await seedActivation(env, 'INVITEFULL23', { type: 'SELF_REGISTER' });
    const full = profile('原民新兵', { isIndigenous: true, indigenousTribe: '阿美族', parentTribe: '阿美族', parentTribe2: '泰雅族', spouseTribe: '排灣族', residenceZone: 'FAR_COUNTY', commissionDate: '2025-01-02' } as never);
    await assertSucceeds(commitWithProfile(newbie('u-full', '0955000777'), 'u-full', { code: 'INVITEFULL23', type: 'SELF_REGISTER', grantRole: 'member' }, '0955000777', full, 'rc_person-0001'));
  });
  it('邀請碼自助開通 → 角色為一般使用者、主檔待核定', async () => {
    await seedActivation(env, 'INVITE234567', { type: 'SELF_REGISTER' });
    const pid = await commitWithProfile(newbie('u-self', '0955000333'), 'u-self', { code: 'INVITE234567', type: 'SELF_REGISTER', grantRole: 'member' }, '0955000333', profile('自助新兵'));
    const p = await getDoc(doc(newbie('u-self', '0955000333'), `lw_personnel/${pid}`));
    expect(p.data()?.approvalStatus).toBe('PENDING');
    expect(p.data()?.approvedProfile).toBeNull();
  });
  it('邀請碼不能拿來把自己開成連長', async () => {
    await seedActivation(env, 'INVITE765432', { type: 'SELF_REGISTER' });
    await assertFails(commitWithProfile(newbie('u-self', '0955000333'), 'u-self', { code: 'INVITE765432', type: 'BOOTSTRAP_COMMANDER', grantRole: 'commander' }, '0955000333', profile('冒充者')));
  });
  it('連長首位開通碼（腳本產生）→ 建立已核定連長', async () => {
    await seedActivation(env, 'BOOTSTRAP234', { type: 'BOOTSTRAP_COMMANDER', grantRole: 'commander', phone: '0966000444' });
    const pid = await commitWithProfile(newbie('u-boss', '0966000444'), 'u-boss', { code: 'BOOTSTRAP234', type: 'BOOTSTRAP_COMMANDER', grantRole: 'commander' }, '0966000444', profile('首任連長', { rank: '上尉', rankTier: 'OFFICER' }));
    const acct = await getDoc(doc(newbie('u-boss', '0966000444'), 'lw_accounts/u-boss'));
    expect(acct.data()?.role).toBe('commander');
    expect(pid).toBeTruthy();
  });
  it('連長開通碼綁定手機，換手機號碼無法使用', async () => {
    await seedActivation(env, 'BOOTSTRAP567', { type: 'BOOTSTRAP_COMMANDER', grantRole: 'commander', phone: '0966000444' });
    await assertFails(commitWithProfile(newbie('u-evil', '0977000555'), 'u-evil', { code: 'BOOTSTRAP567', type: 'BOOTSTRAP_COMMANDER', grantRole: 'commander' }, '0977000555', profile('冒充者')));
  });
});

describe('首次開通：退伍後再入營', () => {
  it('開通完本人可立刻送出中斷期間（待假參初審），但不能自己直接核定', async () => {
    await seedActivation(env, 'REENLIST2345', { type: 'SELF_REGISTER', personId: null, phone: null });
    const me = newbie('u-re', '0955000888');
    const personId = await commitWithProfile(me, 'u-re', { code: 'REENLIST2345', type: 'SELF_REGISTER', grantRole: 'member' }, '0955000888', profile('再入營兵', { commissionDate: '2015-03-01' }));
    const brk = reenlistBreak({ answer: 'YES', dischargeDate: '2019-06-30', reentryDate: '2021-09-01' })!;
    const id = await submitSeniorityCorrectionRequest(me, {
      personId, personDisplayName: '上兵 再入營兵', department: '一排', proposedCommissionDate: '2015-03-01',
      priorSegments: [], absencePeriods: [brk], reason: '首次開通填報', actorUid: 'u-re',
    });
    expect((await getDoc(doc(me, `lw_seniority_requests/${id}`))).data()).toMatchObject({ status: 'PENDING_HR', absencePeriods: [{ kind: 'SUSPENSION_BREAK', startDate: '2019-07-01' }] });
    await assertFails(setDoc(doc(me, `lw_absence_records/${personId}`), { personId, priorSegments: [], absencePeriods: [brk], updatedBy: 'u-re', updatedAt: serverTimestamp() }));
  });
});
