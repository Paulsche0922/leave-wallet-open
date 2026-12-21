import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { saveVerifiedRitualYearNotice } from '../../src/services/ritualNoticeService';
import { anon, asUser, makeEnv, seedBase, seedDoc, U } from './helpers';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
});

const uDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

describe('原住民族歲時祭儀公告 Firestore Rules（僅限假參人工填入、禁用背景追蹤寫入、既有公告永久保留）', () => {
  it('僅假參（hr）可新增或更正 lw_ritual_notices，其他所有角色寫入與刪除皆拒絕，且既有公告資料完整保留', async () => {
    // 預先種子一筆既有 2026 公告，確認既有資料可被全連讀取且不可被刪除
    await seedDoc(env, 'lw_ritual_notices/2026', {
      applicableYear: 2026,
      status: 'CONFIRMED',
      title: '公告115年度原住民族歲時祭儀放假日期',
      docNumber: '原民綜字第1150028707號',
      sourceName: '原住民族委員會－歲時祭儀專區',
      sourceUrl: 'https://www.cip.gov.tw/',
      portalUrl: 'https://www.cip.gov.tw/',
      publishedDate: '2026-07-29',
      sourceUpdatedAt: '2026-07-29T10:13:56+08:00',
      syncedAt: '2026-07-29T10:13:56+08:00',
      confirmedAt: '2026-07-29T10:13:56+08:00',
      confirmedBy: U.hr.uid,
      includeAdjacentWorkday: true,
      isAmendment: false,
      amendmentNote: '',
      version: 1,
      ceremonies: [{ id: '2026-amis-1', tribe: '阿美族', name: '豐年祭', startDate: '2026-07-01', endDate: '2026-10-06' }],
      pendingCandidate: null,
      updatedBy: U.hr.uid,
      updatedAt: new Date(),
    });

    const hrDb = uDb('hr');
    const cmdDb = uDb('cmd');
    const mgrDb = uDb('mgr');
    const subDb = uDb('sub');
    const m1Db = uDb('m1');
    const anonDb = anon(env);

    await assertFails(getDoc(doc(anonDb, 'lw_ritual_notices/2026')));
    expect((await assertSucceeds(getDoc(doc(m1Db, 'lw_ritual_notices/2026')))).exists()).toBe(true);

    const notice2027 = {
      applicableYear: 2027,
      title: '公告116年度原住民族歲時祭儀放假日期',
      docNumber: '原民綜字第1160015500號',
      publishedDate: '2027-06-12',
      isAmendment: false,
      amendmentNote: '',
      ceremonies: [{ id: '2027-amis-1', tribe: '阿美族' as const, name: 'malalikid 豐年祭', startDate: '2027-07-01', endDate: '2027-10-06' }],
      existingVersion: 0,
    };

    await assertFails(saveVerifiedRitualYearNotice(mgrDb, notice2027, U.mgr.uid));
    await assertFails(saveVerifiedRitualYearNotice(subDb, notice2027, U.sub.uid));
    await assertFails(saveVerifiedRitualYearNotice(m1Db, notice2027, U.m1.uid));
    await assertSucceeds(saveVerifiedRitualYearNotice(hrDb, notice2027, U.hr.uid));

    // 既有 2026 公告與新登錄 2027 公告皆不可刪除
    await assertFails(deleteDoc(doc(hrDb, 'lw_ritual_notices/2026')));
    await assertFails(deleteDoc(doc(cmdDb, 'lw_ritual_notices/2026')));
    await assertFails(deleteDoc(doc(hrDb, 'lw_ritual_notices/2027')));

    // 背景追蹤狀態文件 lw_system/ritual_sync 已停用寫入（連長與假參均拒絕寫入）
    for (const [dbInst, uid] of [[hrDb, U.hr.uid], [cmdDb, U.cmd.uid]] as const) {
      await assertFails(setDoc(doc(dbInst, 'lw_system/ritual_sync'), {
        lastCheckedAt: '2027-06-12T10:00:00+08:00',
        lastSuccessAt: '2027-06-12T10:00:00+08:00',
        lastCheckStatus: 'OK',
        lastError: null,
        checkIntervalHours: 24,
        discoveredBulletins: [],
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      }));
    }
  });
});
