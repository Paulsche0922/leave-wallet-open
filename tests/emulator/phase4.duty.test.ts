import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, where } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, seedDoc, U } from './helpers';
import { dutyCheckoffDocId, toggleDutyReturnCheckoff } from '../../src/services/dutyCheckoffService';
import {
  decideDutyNightOutRequests, dutyNightOutBanId, requestDutyNightOutBans, saveDutyNightOutBans,
  withdrawDutyNightOutRequest,
} from '../../src/services/nightOutPolicyService';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  // 指派一般帳號 m1 為當期值星官、hr 為當期值星班長；m2 為一般非值星同袍
  await seedDoc(env, 'lw_duty/current', {
    dutyOfficerUids: [U.m1.uid],
    dutyOfficerPersonIds: [U.m1.personId],
    dutyNcoUids: [U.hr.uid],
    dutyNcoPersonIds: [U.hr.personId],
    validFrom: Timestamp.fromMillis(Date.now() - 3_600_000),
    validUntil: Timestamp.fromMillis(Date.now() + 86_400_000),
    updatedBy: U.cmd.uid,
    updatedAt: Timestamp.now(),
  });
  await seedDoc(env, 'lw_leave_records/NO-pass-m2', {
    personId: 'p-m2',
    year: 2027,
    leaveType: 'NIGHT_PASS',
    startAt: '2027-04-10T18:00:00+08:00',
    endAt: '2027-04-10T21:30:00+08:00',
    days: 0,
    status: 'APPROVED',
    revision: 1,
    updatedBy: U.cmd.uid,
    updatedAt: Timestamp.now(),
  });
  await seedDoc(env, 'lw_leave_records/SICK-m2', {
    personId: 'p-m2',
    year: 2027,
    leaveType: 'SICK',
    startAt: '2027-04-11T08:00:00+08:00',
    endAt: '2027-04-12T08:00:00+08:00',
    days: 1,
    status: 'APPROVED',
    revision: 1,
    updatedBy: U.cmd.uid,
    updatedAt: Timestamp.now(),
  });
  await seedDoc(env, 'rollcall_leave_sync/NO-pass-m2', {
    schemaVersion: 1,
    syncId: 'NO-pass-m2',
    rollcallPersonId: 'rc-m2',
    walletPersonId: 'p-m2',
    rollcallStatus: 'NIGHT_PASS',
    startAt: '2027-04-10T18:00:00+08:00',
    endAt: '2027-04-10T21:30:00+08:00',
    state: 'ACTIVE',
    revision: 1,
    notice: null,
    advisoryOnly: true,
  });
});

describe('Phase 4：值星官／值星班長六級權限邊界、收假清點打勾與點名簿隔離測試', () => {
  it('值星官（一般帳號受指派）可讀取外散宿名單、點名簿同步與寫入收假現場清點，但嚴禁讀他人病假／處分／主檔，亦嚴禁核准或改寫同步集合', async () => {
    const dutyDb = asUser(env, U.m1.uid, U.m1.phone);
    const normalMemberDb = asUser(env, U.m2.uid, U.m2.phone);
    const cmdDb = asUser(env, U.cmd.uid, U.cmd.phone);

    // 1. 值星官可查外散／外宿紀錄與讀取 rollcall_leave_sync
    const nightSnap = await assertSucceeds(
      getDocs(query(collection(dutyDb, 'lw_leave_records'), where('leaveType', 'in', ['NIGHT_PASS', 'NIGHT_STAY']))),
    );
    expect(nightSnap.size).toBe(1);
    await assertSucceeds(getDoc(doc(dutyDb, 'rollcall_leave_sync/NO-pass-m2')));

    // 2. 值星官不可讀他人病假紀錄、不可讀他人人員主檔（含手機）、不可讀他人處分事由
    await assertFails(getDoc(doc(dutyDb, 'lw_leave_records/SICK-m2')));
    await assertFails(getDoc(doc(dutyDb, 'lw_personnel/p-m2')));
    await assertFails(getDoc(doc(dutyDb, 'lw_punishments/pun-m2')));

    // 3. 值星官可執行當日收假現場清點打勾（lw_duty_checkoffs），但不可塞手機號碼於姓名欄
    await assertSucceeds(
      toggleDutyReturnCheckoff(dutyDb, {
        date: '2027-04-12',
        personId: 'p-m2',
        personDisplayName: '上兵 李大華',
        department: '二排',
        returnClock: '07:30',
        checked: true,
        actorUid: U.m1.uid,
        nowIso: '2027-04-12T07:22:00+08:00',
      }),
    );
    const ckId = dutyCheckoffDocId('2027-04-12', 'p-m2');
    const ckSnap = await assertSucceeds(getDoc(doc(cmdDb, `lw_duty_checkoffs/${ckId}`)));
    expect(ckSnap.data()?.checked).toBe(true);

    // 阻擋在收假清點混入電話號碼
    await assertFails(
      toggleDutyReturnCheckoff(dutyDb, {
        date: '2027-04-12',
        personId: 'p-m2',
        personDisplayName: '李大華 0911000006',
        department: '二排',
        returnClock: '07:30',
        checked: true,
        actorUid: U.m1.uid,
      }),
    );

    // 4. 非值星之一般同袍（m2）讀得到自己的返營紀錄、讀不到別人的，也不能把清點改掉
    await assertSucceeds(getDoc(doc(normalMemberDb, `lw_duty_checkoffs/${ckId}`)));
    await seedDoc(env, 'lw_duty_checkoffs/2027-04-12_p-m1', { date: '2027-04-12', personId: 'p-m1', checked: true });
    await assertFails(getDoc(doc(normalMemberDb, 'lw_duty_checkoffs/2027-04-12_p-m1')));
    // 本人返營回報：只能寫自己的名字、前後幾天
    await seedDoc(env, 'lw_public_roster/p-m2', { personDisplayName: '上兵 李大華', department: '二排' });
    const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
    const self = (personId: string, date: string, name = '上兵 李大華', suffix = '') => setDoc(doc(normalMemberDb, `lw_duty_checkoffs/${date}_${personId}${suffix}`), {
      date, personId, personDisplayName: name, department: '二排', returnClock: '23:59', checked: true,
      checkedAt: `${date}T21:00:00+08:00`, bySelf: true, updatedBy: U.m2.uid, updatedAt: serverTimestamp(),
    });
    await assertSucceeds(self('p-m2', today));
    await assertSucceeds(self('p-m2', today, '上兵 李大華', '_N'));
    await assertFails(self('p-m1', today));
    await assertFails(self('p-m2', today, '上兵 別人'));
    await assertFails(self('p-m2', '2027-04-12'));
    await assertFails(
      toggleDutyReturnCheckoff(normalMemberDb, {
        date: '2027-04-12',
        personId: 'p-m2',
        personDisplayName: '上兵 李大華',
        department: '二排',
        returnClock: '07:30',
        checked: false,
        actorUid: U.m2.uid,
      }),
    );

    // 5. 值星官絕對不可越權寫入 rollcall_leave_sync、不可寫入點名簿集合（roster / reports / history）
    await assertFails(
      setDoc(doc(dutyDb, 'rollcall_leave_sync/NO-pass-m2'), {
        schemaVersion: 1, syncId: 'NO-pass-m2', rollcallPersonId: 'rc-m2', walletPersonId: 'p-m2',
        rollcallStatus: 'NIGHT_PASS', startAt: '2027-04-10T18:00:00+08:00', endAt: '2027-04-10T21:30:00+08:00',
        state: 'CANCELLED', revision: 2, notice: '偽造取消', advisoryOnly: true,
      }),
    );
    await assertFails(setDoc(doc(dutyDb, 'reports/2027-04-12_night'), { overwritten: true, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(cmdDb, 'roster/rc-m2'), { overwritten: true }));
  });

  it('下值星（超過 validUntil 或取消指派）後，原帳號立即自動收回值星清點與外散宿查閱權限，無須改密碼或換帳號', async () => {
    const dutyDb = asUser(env, U.m1.uid, U.m1.phone);

    // 將值星期間改為已過期
    await seedDoc(env, 'lw_duty/current', {
      dutyOfficerUids: [U.m1.uid],
      dutyOfficerPersonIds: [U.m1.personId],
      dutyNcoUids: [],
      dutyNcoPersonIds: [],
      validFrom: Timestamp.fromMillis(Date.now() - 72 * 3_600_000),
      validUntil: Timestamp.fromMillis(Date.now() - 3_600_000),
      updatedBy: U.cmd.uid,
      updatedAt: Timestamp.now(),
    });

    await assertFails(getDoc(doc(dutyDb, 'lw_leave_records/NO-pass-m2')));
    await assertFails(
      toggleDutyReturnCheckoff(dutyDb, {
        date: '2027-04-12',
        personId: 'p-m2',
        personDisplayName: '上兵 李大華',
        department: '二排',
        returnClock: '07:30',
        checked: true,
        actorUid: U.m1.uid,
      }),
    );
  });

  it('當日勤務禁止外散／外宿（lw_duty_nightout_bans）：非連長設定或解除均須呈連長核定才生效，核定後通知本人／假參／值星', async () => {
    const dutyDb = asUser(env, U.m1.uid, U.m1.phone);       // 當期值星官
    const hrDb = asUser(env, U.hr.uid, U.hr.phone);         // 假參
    const cmdDb = asUser(env, U.cmd.uid, U.cmd.phone);      // 連長
    const mgrDb = asUser(env, U.mgr.uid, U.mgr.phone);      // 管理者（非值星）
    const subDb = asUser(env, U.sub.uid, U.sub.phone);      // 副管理者（非值星）
    const m2Db = asUser(env, U.m2.uid, U.m2.phone);         // 一般人員（非值星）

    for (const [pid, name] of [['p-m1', '上兵 王小明'], ['p-hr', '中士 陳假參'], ['p-cmd', '上尉 林連長']] as const) {
      await seedDoc(env, `lw_public_roster/${pid}`, { personId: pid, personDisplayName: name, department: '連部', rankTier: 'NCO', employmentStatus: 'ACTIVE', isApproved: true });
    }
    const bidM2 = dutyNightOutBanId('2027-04-12', 'p-m2');
    const bidM1 = dutyNightOutBanId('2027-04-12', 'p-m1');
    const pM2 = [{ personId: 'p-m2', personDisplayName: '上兵 李大華', department: '二排' }];
    const pM1 = [{ personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排' }];

    // 1. 本人可預讀自己，不可讀他人
    expect((await assertSucceeds(getDoc(doc(m2Db, `lw_duty_nightout_bans/${bidM2}`)))).exists()).toBe(false);
    await assertFails(getDoc(doc(m2Db, `lw_duty_nightout_bans/${bidM1}`)));

    // 2. 非值星一般人、副管理者、管理者均不可寫；值星與假參不可直接改 active=true
    for (const [badDb, actorUid] of [[m2Db, U.m2.uid], [subDb, U.sub.uid], [mgrDb, U.mgr.uid], [dutyDb, U.m1.uid], [hrDb, U.hr.uid]] as const) {
      await assertFails(setDoc(doc(badDb, `lw_duty_nightout_bans/${bidM2}`), {
        date: '2027-04-12', personId: 'p-m2', personDisplayName: '上兵 李大華', department: '二排',
        active: true, dutyReason: '夜哨衛兵', setByRoleLabel: '值星官', setByName: '上兵 王小明',
        updatedBy: actorUid, updatedAt: serverTimestamp(),
      }));
    }

    // 3. 值星官申請禁止 → active 仍為 false（未核定前不生效）→ 連長核定才 active=true
    await assertSucceeds(requestDutyNightOutBans(dutyDb, {
      date: '2027-04-12', action: 'BAN', reason: '夜哨衛兵', setterLabel: '值星官', setterName: '上兵 王小明',
      actorUid: U.m1.uid, people: pM2, existingByPerson: new Map(),
    }));
    const pendingSnap = (await getDoc(doc(m2Db, `lw_duty_nightout_bans/${bidM2}`))).data()!;
    expect(pendingSnap.active).toBe(false);
    expect(pendingSnap.pendingAction).toBe('BAN');

    await assertSucceeds(decideDutyNightOutRequests(cmdDb, {
      items: [{ banId: bidM2, date: '2027-04-12', personId: 'p-m2', personDisplayName: '上兵 李大華', department: '二排',
        active: false, dutyReason: '', setByRoleLabel: '值星官', setByName: '上兵 王小明',
        pendingAction: 'BAN', pendingReason: '夜哨衛兵', pendingByLabel: '值星官', pendingByName: '上兵 王小明', pendingByUid: U.m1.uid }],
      approve: true, actorUid: U.cmd.uid, commanderName: '上尉 林連長',
    }));
    const activeSnap = (await getDoc(doc(m2Db, `lw_duty_nightout_bans/${bidM2}`))).data()!;
    expect(activeSnap.active).toBe(true);
    expect(activeSnap.dutyReason).toBe('夜哨衛兵');

    // 4. 假參與值星申請解除時，active 仍維持 true（不可擅自解除），直到連長核定解除才 active=false
    await assertFails(setDoc(doc(hrDb, `lw_duty_nightout_bans/${bidM2}`), {
      date: '2027-04-12', personId: 'p-m2', personDisplayName: '上兵 李大華', department: '二排',
      active: false, dutyReason: '', setByRoleLabel: '假參', setByName: '中士 陳假參',
      updatedBy: U.hr.uid, updatedAt: serverTimestamp(),
    }));
    const curBan = { banId: bidM2, date: '2027-04-12', personId: 'p-m2', personDisplayName: '上兵 李大華', department: '二排',
      active: true, dutyReason: '夜哨衛兵', setByRoleLabel: '連長' as const, setByName: '上尉 林連長' };
    await assertSucceeds(requestDutyNightOutBans(hrDb, {
      date: '2027-04-12', action: 'RELEASE', reason: '勤務調整', setterLabel: '假參', setterName: '中士 陳假參',
      actorUid: U.hr.uid, people: pM2, existingByPerson: new Map([['p-m2', curBan]]),
    }));
    expect((await getDoc(doc(m2Db, `lw_duty_nightout_bans/${bidM2}`))).data()?.active).toBe(true);
    // 假參可撤回自己的申請
    await assertSucceeds(withdrawDutyNightOutRequest(hrDb, { ...curBan, pendingAction: 'RELEASE', pendingReason: '勤務調整', pendingByLabel: '假參', pendingByName: '中士 陳假參', pendingByUid: U.hr.uid }, U.hr.uid));
    expect((await getDoc(doc(m2Db, `lw_duty_nightout_bans/${bidM2}`))).data()?.pendingAction).toBe(null);

    // 連長可直接解除／設定
    await assertSucceeds(saveDutyNightOutBans(cmdDb, {
      date: '2027-04-12', active: false, dutyReason: '', setterLabel: '連長', setterName: '上尉 林連長', actorUid: U.cmd.uid, people: pM2,
    }));
    expect((await getDoc(doc(m2Db, `lw_duty_nightout_bans/${bidM2}`))).data()?.active).toBe(false);

    // 5. 值星下值星後連申請都被拒
    await seedDoc(env, 'lw_duty/current', {
      dutyOfficerUids: [U.m1.uid], dutyOfficerPersonIds: [U.m1.personId], dutyNcoUids: [], dutyNcoPersonIds: [],
      validFrom: Timestamp.fromMillis(Date.now() - 72 * 3_600_000), validUntil: Timestamp.fromMillis(Date.now() - 3_600_000),
      updatedBy: U.cmd.uid, updatedAt: Timestamp.now(),
    });
    await assertFails(requestDutyNightOutBans(dutyDb, {
      date: '2027-04-12', action: 'BAN', reason: '過期值星', setterLabel: '值星官', setterName: '上兵 王小明',
      actorUid: U.m1.uid, people: pM1, existingByPerson: new Map(),
    }));
  });
});
