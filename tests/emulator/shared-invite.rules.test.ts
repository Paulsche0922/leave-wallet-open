import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, serverTimestamp, Timestamp, updateDoc } from 'firebase/firestore';
import { asUser, makeEnv, profile, seedActivation, seedBase, U } from './helpers';
import { commitPersonBound, commitWithProfile } from '../../src/services/authAndOnboardingService';
import { createSharedInviteCode, revokeActivation } from '../../src/services/adminService';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const CODE = 'SHAREDCDE234';
const cmd = () => asUser(env, U.cmd.uid, U.cmd.phone);
const info = (code = CODE, grantRole: 'member' | 'commander' = 'member') => ({ code, type: 'SHARED_REGISTER' as const, grantRole });
const join = (uid: string, phone: string, code = CODE, name = '共用新兵') => commitWithProfile(asUser(env, uid, phone), uid, info(code), phone, profile(name));

describe('全連共用邀請碼', () => {
  it('連長產生後，多人用同一組都能開通，且都是待核定的一般使用者', async () => {
    const code = await createSharedInviteCode(cmd(), U.cmd.uid, 168);
    for (const [uid, phone] of [['u-s1', '0955000101'], ['u-s2', '0955000102'], ['u-s3', '0955000103']]) {
      const pid = await join(uid, phone, code);
      const me = asUser(env, uid, phone);
      expect((await getDoc(doc(me, `lw_personnel/${pid}`))).data()).toMatchObject({ approvalStatus: 'PENDING', approvedProfile: null });
      expect((await getDoc(doc(me, `lw_accounts/${uid}`))).data()).toMatchObject({ role: 'member', activationCode: code });
      await assertFails(getDocs(collection(me, 'lw_personnel')));
    }
    expect((await getDoc(doc(cmd(), `lw_activations/${code}`))).data()?.usedBy).toBeNull();
  });
  it('完整資料（原住民三族別＋已對到點名簿）不超過規則運算上限', async () => {
    await seedActivation(env, CODE, { type: 'SHARED_REGISTER' });
    const full = profile('原民新兵', { isIndigenous: true, indigenousTribe: '阿美族', parentTribe: '阿美族', parentTribe2: '泰雅族', spouseTribe: '排灣族', residenceZone: 'FAR_COUNTY', commissionDate: '2025-01-02' } as never);
    await assertSucceeds(commitWithProfile(asUser(env, 'u-full', '0955000777'), 'u-full', info(), '0955000777', full, 'rc_person-0001'));
  });
  it('時間到、或被連長註銷後不能再用', async () => {
    await seedActivation(env, 'SHAREDQLD234', { type: 'SHARED_REGISTER', expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await assertFails(join('u-s1', '0955000101', 'SHAREDQLD234'));
    await seedActivation(env, CODE, { type: 'SHARED_REGISTER' });
    await join('u-s1', '0955000101');
    await assertSucceeds(revokeActivation(cmd(), U.cmd.uid, CODE));
    await assertFails(join('u-s2', '0955000102'));
  });
  it('只有連長能產生，且最長 7 天', async () => {
    await assertFails(createSharedInviteCode(asUser(env, U.hr.uid, U.hr.phone), U.hr.uid, 24));
    await assertFails(createSharedInviteCode(asUser(env, U.m1.uid, U.m1.phone), U.m1.uid, 24));
    await assertSucceeds(createSharedInviteCode(cmd(), U.cmd.uid, 1));
  });
  it('使用者不能延長、復活或標記共用碼已用；不能拿來當連長或綁別人主檔；同一人不能重複開', async () => {
    await seedActivation(env, CODE, { type: 'SHARED_REGISTER' });
    await join('u-s1', '0955000101');
    const me = asUser(env, 'u-s1', '0955000101');
    await assertFails(updateDoc(doc(me, `lw_activations/${CODE}`), { usedBy: 'u-s1', usedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(me, `lw_activations/${CODE}`), { expiresAt: Timestamp.fromMillis(Date.now() + 9e8) }));
    await assertFails(join('u-s1', '0955000101'));
    const evil = asUser(env, 'u-e', '0955000109');
    await assertFails(commitWithProfile(evil, 'u-e', info(CODE, 'commander'), '0955000109', profile('冒充者')));
    await assertFails(commitPersonBound(evil, 'u-e', { code: CODE, personId: 'p-m1' }, '0955000109'));
  });
});
