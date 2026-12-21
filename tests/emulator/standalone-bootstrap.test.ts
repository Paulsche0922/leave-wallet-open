import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { asUser, makeEnv, profile, seedActivation } from './helpers';
import { commitWithProfile } from '../../src/services/authAndOnboardingService';
import { activationDoc } from '../../src/services/docBuilders';
import { createPersonSingle } from '../../src/services/personnelService';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

beforeEach(async () => {
  // 完全空白的資料庫（不呼叫 seedBase），模擬全新獨立的正式 Firebase 專案！
  await env.clearFirestore();
});

describe('獨立空白 Firebase 專案：首次連長啟用流程與零測試帳號保證', () => {
  it('全新空白資料庫無任何測試帳號；透過單一 BOOTSTRAP_COMMANDER 開通碼可原子啟用首任連長並自動初始化系統設定，且永久封鎖第二次首啟', async () => {
    const cmdPhone = '0928666888';
    const cmdUid = 'u-real-commander';
    const cmdDb = asUser(env, cmdUid, cmdPhone);

    // 1. 驗證空白資料庫完全不含任何 09110000xx 測試人員或帳號
    await env.withSecurityRulesDisabled(async (ctx) => {
      const fdb = ctx.firestore();
      expect((await getDocs(collection(fdb as never, 'lw_accounts'))).size).toBe(0);
      expect((await getDocs(collection(fdb as never, 'lw_personnel'))).size).toBe(0);
    });

    // 2. 模擬 bootstrap:commander 寫入唯一一組限時一次性首位連長開通碼
    await seedActivation(env, 'FIRSTCMD2345', {
      type: 'BOOTSTRAP_COMMANDER',
      grantRole: 'commander',
      phone: cmdPhone,
    });

    // 3. 首任連長於空白資料庫完成首次開通（同時建立帳號、已核定主檔、公開名冊、lw_system/bootstrap 鎖與 lw_system/config）
    const cmdPersonId = await assertSucceeds(
      commitWithProfile(
        cmdDb,
        cmdUid,
        { code: 'FIRSTCMD2345', type: 'BOOTSTRAP_COMMANDER', grantRole: 'commander' },
        cmdPhone,
        profile('陳建國', { rank: '上尉', rankTier: 'OFFICER', department: '連部' }),
      ),
    );
    expect(cmdPersonId).toBeTruthy();

    const acctSnap = await assertSucceeds(getDoc(doc(cmdDb, `lw_accounts/${cmdUid}`)));
    expect(acctSnap.data()?.role).toBe('commander');
    expect(acctSnap.data()?.phone).toBe(cmdPhone);

    const bootLock = await assertSucceeds(getDoc(doc(cmdDb, 'lw_system/bootstrap')));
    expect(bootLock.exists()).toBe(true);
    expect(bootLock.data()?.commanderUid).toBe(cmdUid);

    const sysCfg = await assertSucceeds(getDoc(doc(cmdDb, 'lw_system/config')));
    expect(sysCfg.exists()).toBe(true);
    expect(sysCfg.data()?.activationTtlHours).toBe(72);

    // 4. 即使另有未過期的 BOOTSTRAP_COMMANDER 開通碼，因 lw_system/bootstrap 已鎖定，第二次首任連長開通一律被 Rules 拒絕
    await seedActivation(env, 'SECONDCMD234', {
      type: 'BOOTSTRAP_COMMANDER',
      grantRole: 'commander',
      phone: '0939777666',
    });
    const secondDb = asUser(env, 'u-second', '0939777666');
    await assertFails(
      commitWithProfile(
        secondDb,
        'u-second',
        { code: 'SECONDCMD234', type: 'BOOTSTRAP_COMMANDER', grantRole: 'commander' },
        '0939777666',
        profile('第二人', { rank: '上尉', rankTier: 'OFFICER' }),
      ),
    );

    // 5. 首任連長可立即在獨立專案正常產生連隊邀請碼與單筆建置真實人員（無任何測試帳號混入）
    await assertSucceeds(
      setDoc(
        doc(cmdDb, 'lw_activations/REALNVTE2345'),
        activationDoc({ type: 'SELF_REGISTER', personId: null, phone: null, actorUid: cmdUid }),
      ),
    );
    const realMemberPid = await assertSucceeds(
      createPersonSingle(
        cmdDb,
        {
          phone: '0935123456',
          profile: profile('林真實', { rank: '上兵', rankTier: 'ENLISTED', department: '一排' }),
          rollcallPersonId: null,
          openingYear: 2027,
          comfortQuota: 14,
          carryIn: null,
        },
        { uid: cmdUid, role: 'commander' },
      ),
    );
    expect(realMemberPid).toBeTruthy();

    const allPeople = await assertSucceeds(getDocs(collection(cmdDb, 'lw_personnel')));
    expect(allPeople.size).toBe(2);
    for (const d of allPeople.docs) {
      expect(d.data().phone).not.toMatch(/^09110000/);
    }
  });
});
