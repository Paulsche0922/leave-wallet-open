import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc } from 'firebase/firestore';
import { asUser, makeEnv, personSeed, profile, seedBase, seedDoc, U } from './helpers';
import { updatePersonProfile } from '../../src/services/personnelService';
import { confirmPendingRitualNotice, saveVerifiedRitualYearNotice, unconfirmRitualYearNotice } from '../../src/services/ritualNoticeService';
import { buildWeeklyScheduleDraft, validateAndApplyLeaveReport } from '../../src/utils/weeklyScheduleEngine';
import { saveWeeklySchedulesBatch, submitWeeklyLeaveReport } from '../../src/services/weeklyScheduleService';
import { finalApproveWeeklySchedule } from '../../src/services/leaveApprovalService';
import { buildWalletYear } from '../../src/utils/walletEngine';
import type { LeaveRecord, Personnel, RitualYearNotice, WeeklyScheduleEntry } from '../../src/types/models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  await seedDoc(env, 'lw_personnel/p-m1', {
    ...personSeed(U.m1, U.m1.uid),
    rollcallPersonId: 'rc-mem-005',
    submittedProfile: profile('王原民', {
      isIndigenous: true,
      indigenousTribe: '阿美族',
      parentTribe: '賽夏族',
      spouseTribe: '卑南族',
    }),
    approvedProfile: profile('王原民', {
      isIndigenous: true,
      indigenousTribe: '阿美族',
      parentTribe: '賽夏族',
      spouseTribe: '卑南族',
    }),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
});

const userDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

describe('原住民族歲時祭儀假：僅限假參人工填入／更正、跨年歸屬、既有公告與已核准假單完整保留', () => {
  it('寫入權限僅限假參（hr）、跨年祭儀簽核歸屬 2026 公告年度，以及假參人工登錄 2027 新公告／更正不改動已核准假單', async () => {
    const hrDb = userDb('hr');
    const cmdDb = userDb('cmd');
    const mgrDb = userDb('mgr');
    const subDb = userDb('sub');
    const m1Db = userDb('m1');

    const sampleInput = {
      applicableYear: 2027,
      title: '公告116年度原住民族歲時祭儀放假日期',
      docNumber: '原民綜字第1160010001號',
      publishedDate: '2027-06-10',
      isAmendment: false,
      amendmentNote: '',
      ceremonies: [
        { id: '2027-saisiyat-1', tribe: '賽夏族' as const, name: "paSta'ay 巴斯達隘（矮靈祭）", startDate: '2027-11-01', endDate: '2027-11-15' },
      ],
      existingVersion: 0,
    };

    // 1. 權限邊界：僅假參（hr）可人工填入公告；連長、管理者、副管理者、一般使用者寫入皆被 Rules 拒絕，且任何人不可刪除已存公告
    await assertFails(saveVerifiedRitualYearNotice(m1Db, sampleInput, U.m1.uid));
    await assertFails(saveVerifiedRitualYearNotice(subDb, sampleInput, U.sub.uid));
    await assertFails(saveVerifiedRitualYearNotice(mgrDb, sampleInput, U.mgr.uid));

    const pBefore = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;
    await assertSucceeds(updatePersonProfile(cmdDb, 'p-m1', {
      ...pBefore.approvedProfile!,
      parentTribe2: '太魯閣族',
    }, { uid: U.cmd.uid, role: 'commander' }));
    const person = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;
    expect(person.approvedProfile?.parentTribe2).toBe('太魯閣族');

    // 2. 跨年度祭儀（既有保留之 2026 公告配偶卑南族 'amiyan 年祭 2026-12-15～2027-01-05）：
    //    排假在 2027-01-02(六)～2027-01-05(二)，連長核准後正式假單 year 與 ritualNoticeYear 為 2026
    const { entry: crossDraft } = buildWeeklyScheduleDraft({
      weekStart: '2026-12-28', person, punishments: [], mode: 'LEAVE',
      leaveStartDate: '2027-01-02', leaveEndDate: '2027-01-05', scheduledDays: 4,
      regularHolidayDays: 2, staybehindDays: 0, staybehindReason: '', today: '2026-12-20',
    });
    await saveWeeklySchedulesBatch(hrDb, [crossDraft!], U.hr.uid);

    const { updated: crossReported, errors: crossErrs } = validateAndApplyLeaveReport({
      entry: crossDraft!,
      person,
      allocations: [{ leaveType: 'INDIGENOUS', days: 2, reason: '參加年祭', ritualRelation: 'SPOUSE', ritualTribe: '卑南族' }],
      restoreEarlyLeave: null,
      wallet: null,
      ritualNotices: [],
      lockAdvanceLeave: false,
    });
    expect(crossErrs).toEqual([]);
    await assertSucceeds(submitWeeklyLeaveReport(m1Db, crossReported!, U.m1.uid, true));

    const crossSaved = { id: crossDraft!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${crossDraft!.id}`))).data() } as WeeklyScheduleEntry;
    await finalApproveWeeklySchedule(cmdDb, {
      entry: crossSaved, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false, directOverride: true,
      person, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: '2026-12-20T10:00:00+08:00',
    });

    const crossRecSnap = await getDoc(doc(m1Db, `lw_leave_records/WSR_${crossDraft!.id}_2026_INDIGENOUS`));
    expect(crossRecSnap.exists()).toBe(true);
    const crossRec = { id: crossRecSnap.id, ...crossRecSnap.data() } as LeaveRecord;
    expect(crossRec).toMatchObject({
      year: 2026,
      ritualNoticeYear: 2026,
      ritualRelation: 'SPOUSE',
      ritualTribe: '卑南族',
      days: 2,
      status: 'APPROVED',
    });

    // 3. 假參人工填入 2027 新公告（v1）→ 核准一筆 2027-11-01 祭儀假；既有公告禁止刪除
    await assertSucceeds(saveVerifiedRitualYearNotice(hrDb, sampleInput, U.hr.uid, '2027-06-15T09:30:00+08:00'));
    await assertFails(deleteDoc(doc(hrDb, 'lw_ritual_notices/2027')));
    await assertFails(deleteDoc(doc(cmdDb, 'lw_ritual_notices/2027')));

    const confirmed2027v1 = (await getDoc(doc(m1Db, 'lw_ritual_notices/2027'))).data() as RitualYearNotice;
    expect(confirmed2027v1.status).toBe('CONFIRMED');
    expect(confirmed2027v1.version).toBe(1);

    const { entry: novDraft } = buildWeeklyScheduleDraft({
      weekStart: '2027-11-01', person, punishments: [], mode: 'LEAVE',
      leaveStartDate: '2027-11-01', leaveEndDate: '2027-11-01', scheduledDays: 1,
      regularHolidayDays: 0, staybehindDays: 0, staybehindReason: '', today: '2027-10-20',
    });
    await saveWeeklySchedulesBatch(hrDb, [novDraft!], U.hr.uid);
    const { updated: novRep } = validateAndApplyLeaveReport({
      entry: novDraft!,
      person,
      allocations: [{ leaveType: 'INDIGENOUS', days: 1, reason: '參加祭儀', ritualRelation: 'PARENT', ritualTribe: '賽夏族' }],
      restoreEarlyLeave: null,
      wallet: null,
      ritualNotices: [confirmed2027v1],
      lockAdvanceLeave: false,
    });
    await submitWeeklyLeaveReport(m1Db, novRep!, U.m1.uid, true);
    const novSaved = { id: novDraft!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${novDraft!.id}`))).data() } as WeeklyScheduleEntry;
    await finalApproveWeeklySchedule(cmdDb, {
      entry: novSaved, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false, directOverride: true,
      person, existingRecords: [crossRec], existingPunishments: [], existingSync: null, nowIso: '2027-10-21T10:00:00+08:00',
    });
    const approvedNovRecBefore = (await getDoc(doc(m1Db, `lw_leave_records/WSR_${novDraft!.id}_2027_INDIGENOUS`))).data() as LeaveRecord;
    expect(approvedNovRecBefore.status).toBe('APPROVED');
    expect(approvedNovRecBefore.days).toBe(1);

    // 4. 假參人工登錄 2027 重行更正公告（v2：賽夏族改為 2027-11-20～2027-12-05）→ 已核准的 2027-11-01 假單與週排表完全不變動！
    await assertSucceeds(saveVerifiedRitualYearNotice(hrDb, {
      applicableYear: 2027,
      title: '修正116年度原住民族歲時祭儀放假日期',
      docNumber: '原民綜字第1160029999號',
      publishedDate: '2027-10-24',
      isAmendment: true,
      amendmentNote: '更正賽夏族巴斯達隘放假日期為11月20日至12月5日',
      ceremonies: [
        { id: '2027-saisiyat-amend', tribe: '賽夏族', name: "paSta'ay 巴斯達隘（矮靈祭・更正）", startDate: '2027-11-20', endDate: '2027-12-05' },
      ],
      existingVersion: confirmed2027v1.version,
    }, U.hr.uid, '2027-10-25T10:00:00+08:00'));

    const confirmed2027v2 = (await getDoc(doc(m1Db, 'lw_ritual_notices/2027'))).data() as RitualYearNotice;
    expect(confirmed2027v2.version).toBe(2);
    expect(confirmed2027v2.isAmendment).toBe(true);
    expect(confirmed2027v2.ceremonies[0].startDate).toBe('2027-11-20');

    const approvedNovRecAfter = (await getDoc(doc(m1Db, `lw_leave_records/WSR_${novDraft!.id}_2027_INDIGENOUS`))).data() as LeaveRecord;
    const approvedNovSchedAfter = (await getDoc(doc(m1Db, `lw_weekly_schedules/${novDraft!.id}`))).data() as WeeklyScheduleEntry;
    expect(approvedNovRecAfter).toEqual(approvedNovRecBefore);
    expect(approvedNovSchedAfter.status).toBe('APPROVED');

    const allRecs = [crossRec, { ...approvedNovRecAfter, id: `WSR_${novDraft!.id}_2027_INDIGENOUS` }];
    const w2026 = buildWalletYear({ personId: 'p-m1', year: 2026, history: [], records: allRecs, opening: null, isIndigenous: true });
    const w2027 = buildWalletYear({ personId: 'p-m1', year: 2027, history: [], records: allRecs, opening: null, isIndigenous: true });
    expect(w2026.rows.find((r) => r.leaveType === 'INDIGENOUS')).toMatchObject({ usedDays: 2, remaining: 1 });
    expect(w2027.rows.find((r) => r.leaveType === 'INDIGENOUS')).toMatchObject({ usedDays: 1, remaining: 2 });
  });
  it('按錯確認：假參與連長都能取消並重新確認，內容保留；其他人不行', async () => {
    const cer = [{ id: '2027-A', tribe: '阿美族', name: '年祭', startDate: '2027-07-01', endDate: '2027-07-02' }] as unknown as RitualYearNotice['ceremonies'];
    const d = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
    const read = async () => (await getDoc(doc(d('hr'), 'lw_ritual_notices/2027'))).data() as RitualYearNotice;
    await saveVerifiedRitualYearNotice(d('hr'), { applicableYear: 2027, title: '公告', docNumber: '1', publishedDate: '2026-07-09', isAmendment: false, amendmentNote: '', ceremonies: cer }, U.hr.uid);
    await assertFails(unconfirmRitualYearNotice(d('mgr'), await read(), U.mgr.uid));
    for (const k of ['hr', 'cmd'] as const) {
      await assertSucceeds(unconfirmRitualYearNotice(d(k), await read(), U[k].uid));
      expect(await read()).toMatchObject({ status: 'PENDING_REVIEW', confirmedBy: null, ceremonies: cer });
      await assertSucceeds(confirmPendingRitualNotice(d(k), await read(), U[k].uid));
      expect((await read()).status).toBe('CONFIRMED');
    }
  });
});
