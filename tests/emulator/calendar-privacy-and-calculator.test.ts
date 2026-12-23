import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { asUser, makeEnv, personSeed, seedBase, seedDoc, U } from './helpers';
import {
  approveSeniorityRequest, passSeniorityInitialReview, submitSeniorityCorrectionRequest,
} from '../../src/services/seniorityRequestService';
import { buildCalendarSlotEntry, computeSelectedRangeDays } from '../../src/utils/unitCalendarEngine';
import { saveWeeklySchedulesBatch, submitWeeklyLeaveReport, weeklyScheduleDocData } from '../../src/services/weeklyScheduleService';
import { deleteCalendarDraftEntries, microAdjustSchedule, submitCalendarDraftsToCommander } from '../../src/services/unitCalendarService';
import { validateAndApplyLeaveReport } from '../../src/utils/weeklyScheduleEngine';
import { passInitialReview, finalApproveWeeklySchedule, scheduleSyncId } from '../../src/services/leaveApprovalService';
import {
  finalApproveLeaveRequest, leaveRequestPrimaryRecordId, passHrLeaveRequest, submitLeaveRequestsBatch,
} from '../../src/services/leaveRequestService';
import { computeRangeFromStartAndDays } from '../../src/utils/unitCalendarEngine';
import type { Personnel, SeniorityCorrectionRequest, WeeklyScheduleEntry } from '../../src/types/models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  await seedDoc(env, 'lw_personnel/p-m1', {
    ...personSeed(U.m1, U.m1.uid),
    rollcallPersonId: 'rc-mem-001',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await seedDoc(env, 'lw_punishments/pun-m1-secret', {
    personId: 'p-m1', type: 'CANCEL_EARLY_LEAVE', status: 'ACTIVE', reason: '敏感處罰事由不對同袍公開',
    startDate: '2027-01-02', days: null, endDate: null, count: 1, remainingCount: 1, executedDays: 0,
    liftReason: null, issuedBy: 'u-cmd', issuedAt: new Date(), liftedBy: null, liftedAt: null,
  });
});

const uDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

describe('慰假年資資料修正簽核（本人送出 → 假參初審 → 連長複審核定，同袍越權讀取被拒）', () => {
  it('本人提出修正 → 同袍不可讀 → 假參初審但不可最終核定 → 連長複審核定同步更新生效日與不在職紀錄', async () => {
    const m1Db = uDb('m1');
    const m2Db = uDb('m2');
    const hrDb = uDb('hr');
    const cmdDb = uDb('cmd');

    const reqId = await submitSeniorityCorrectionRequest(m1Db, {
      personId: 'p-m1',
      personDisplayName: '上兵 王小明',
      department: '一排',
      proposedCommissionDate: '2022-07-01',
      priorSegments: [],
      absencePeriods: [{
        id: 'ab-1', kind: 'TRAINING', startDate: '2026-04-01', endDate: '2026-05-31', note: '專長訓',
      }],
      reason: '依任官令補正生效日期與去年專長訓區間',
      actorUid: U.m1.uid,
    });

    // 一般同袍 m2 不可讀 m1 的年資修正申請或不在職紀錄
    await assertFails(getDoc(doc(m2Db, `lw_seniority_requests/${reqId}`)));
    await assertFails(getDoc(doc(m2Db, 'lw_absence_records/p-m1')));

    const reqSnap1 = await getDoc(doc(hrDb, `lw_seniority_requests/${reqId}`));
    const req1 = { id: reqSnap1.id, ...reqSnap1.data() } as SeniorityCorrectionRequest;
    await assertSucceeds(passSeniorityInitialReview(hrDb, req1, U.hr.uid));

    const reqSnap2 = await getDoc(doc(cmdDb, `lw_seniority_requests/${reqId}`));
    const req2 = { id: reqSnap2.id, ...reqSnap2.data() } as SeniorityCorrectionRequest;
    const person = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;

    // 假參不可冒充連長複審核定年資
    await assertFails(approveSeniorityRequest(hrDb, req2, person, U.hr.uid));

    // 連長複審核定成功
    await assertSucceeds(approveSeniorityRequest(cmdDb, req2, person, U.cmd.uid));
    const updatedPerson = (await getDoc(doc(m1Db, 'lw_personnel/p-m1'))).data() as Personnel;
    expect(updatedPerson.approvedProfile?.commissionDate).toBe('2022-07-01');
    const absSnap = await getDoc(doc(m1Db, 'lw_absence_records/p-m1'));
    expect(absSnap.exists()).toBe(true);
    expect(absSnap.data()?.absencePeriods).toHaveLength(1);
  });
});

describe('全連共用放假行事曆：草稿保密、連長微調與核定公告、核定憑證卡回報及資料層級權限遮罩', () => {
  it('核定前同袍與一般使用者皆讀不到草稿／待審；連長微調並核定公告後發送憑證卡、點名同步，且同袍仍讀不到他人假別與處罰事由', async () => {
    const hrDb = uDb('hr');
    const cmdDb = uDb('cmd');
    const m1Db = uDb('m1');
    const m2Db = uDb('m2');

    const person = (await getDoc(doc(hrDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const pun = { id: 'pun-m1-secret', ...(await getDoc(doc(hrDb, 'lw_punishments/pun-m1-secret'))).data() } as never;

    // 1. 假參在月表選 2027-01-15(五) ～ 2027-01-17（3 日，含平日 1 日；只選週末＝本來就放，不能排）建立草稿 DRAFT
    const range = computeSelectedRangeDays('2027-01-15', '2027-01-17', false)!;
    const { entry: draftEntry } = buildCalendarSlotEntry({
      person, punishments: [pun], existingSchedules: [], mode: 'LEAVE', range,
      batchLabel: '第一梯', staybehindReason: '', submitStatus: 'DRAFT', actorUid: U.hr.uid, today: '2027-01-10',
    });
    expect(draftEntry!.startAt).toBe('2027-01-15T08:00:00+08:00'); // 取消提早假自動改首日 08:00 放
    await saveWeeklySchedulesBatch(hrDb, [draftEntry!], U.hr.uid);

    // 草稿階段：一般同袍 m2 與被排本人 m1 在資料庫層級皆不可讀取草稿！公開行事曆與點名簿亦無資料
    await assertFails(getDoc(doc(m2Db, `lw_weekly_schedules/${draftEntry!.id}`)));
    await assertFails(getDoc(doc(m1Db, `lw_weekly_schedules/${draftEntry!.id}`)));
    expect((await getDoc(doc(m2Db, `lw_public_calendar/${draftEntry!.id}`))).exists()).toBe(false);
    expect((await getDoc(doc(cmdDb, `rollcall_leave_sync/${scheduleSyncId(draftEntry!.id)}`))).exists()).toBe(false);

    // 2. 假參送審（待連長核定 PENDING_COMMANDER）：核定公告前一般同袍 m2 仍看不到，且假參不可偷寫公開行事曆
    const savedDraft = { id: draftEntry!.id, ...(await getDoc(doc(hrDb, `lw_weekly_schedules/${draftEntry!.id}`))).data() } as WeeklyScheduleEntry;
    await submitCalendarDraftsToCommander(hrDb, [savedDraft], U.hr.uid);
    await assertFails(getDoc(doc(m2Db, `lw_weekly_schedules/${draftEntry!.id}`)));
    expect((await getDoc(doc(m2Db, `lw_public_calendar/${draftEntry!.id}`))).exists()).toBe(false);
    await assertFails(setDoc(doc(hrDb, `lw_public_calendar/${draftEntry!.id}`), {
      entryId: draftEntry!.id, weekStart: draftEntry!.weekStart, personId: 'p-m1', personDisplayName: '上兵 王小明',
      department: '一排', rankTier: 'ENLISTED', mode: 'LEAVE', batchLabel: '第一梯',
      leaveStartDate: '2027-01-16', leaveEndDate: '2027-01-17', scheduledDays: 2,
      startAt: draftEntry!.startAt, endAt: draftEntry!.endAt, staybehindDates: [],
      state: 'PUBLISHED', publishedAt: '2027-01-10T10:00:00+08:00', revision: 2,
      updatedBy: U.hr.uid, updatedAt: serverTimestamp(),
    }));

    // 3. 連長微調（延長至 2027-01-18 共 3 日，含 1 日非例假平日）並「核定並公告」
    const pendingCmd = { id: draftEntry!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${draftEntry!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(microAdjustSchedule(cmdDb, {
      entry: pendingCmd,
      person,
      punishments: [pun],
      leaveStartDate: '2027-01-16',
      leaveEndDate: '2027-01-18',
      plusHalfDay: false,
      batchLabel: '第一梯（微調）',
      staybehindReason: '',
      actor: { uid: U.cmd.uid, role: 'commander' },
      commanderDelegating: false,
      approveAndPublish: true,
      existingRecords: [],
      existingSync: null,
      today: '2027-01-10',
    }));

    // 4. 核定公告後差異：
    // (a) 本人 m1 立即讀到核定憑證卡（含 08:00 放 ～ 01/19 07:30 收，且 nonRegularDays=1 提醒回報核銷假別與職務代理人）
    const m1Voucher = (await getDoc(doc(m1Db, `lw_weekly_schedules/${draftEntry!.id}`))).data() as WeeklyScheduleEntry;
    expect(m1Voucher.status).toBe('APPROVED');
    expect(m1Voucher.scheduledDays).toBe(3);
    expect(m1Voucher.nonRegularDays).toBe(1);
    expect(m1Voucher.endAt).toBe('2027-01-19T07:30:00+08:00');

    // (b) 點名簿單向同步集合已寫入 ACTIVE・LEAVE
    const syncDoc = (await getDoc(doc(cmdDb, `rollcall_leave_sync/${scheduleSyncId(draftEntry!.id)}`))).data();
    expect(syncDoc?.state).toBe('ACTIVE');
    expect(syncDoc?.endAt).toBe('2027-01-19T07:30:00+08:00');

    // (c) 一般同袍 m2 可讀公開遮罩集合 lw_public_calendar（只看得到「休假＋放收假鐘點」），但讀取他人排表明細／假單／處罰一律被 Rules 拒絕！
    const pubSnap = await getDoc(doc(m2Db, `lw_public_calendar/${draftEntry!.id}`));
    expect(pubSnap.exists()).toBe(true);
    expect(pubSnap.data()?.mode).toBe('LEAVE');
    expect(pubSnap.data()?.startAt).toBe('2027-01-16T08:00:00+08:00');
    expect('allocations' in pubSnap.data()!).toBe(false);
    expect('staybehindReason' in pubSnap.data()!).toBe(false);
    expect('cancelEarlyLeaveApplied' in pubSnap.data()!).toBe(false);

    await assertFails(getDoc(doc(m2Db, `lw_weekly_schedules/${draftEntry!.id}`)));
    await assertFails(getDoc(doc(m2Db, 'lw_punishments/pun-m1-secret')));

    // 連長亦不可在 lw_public_calendar 塞入敏感欄位（如 leaveType 或 punishmentReason）
    await assertFails(setDoc(doc(cmdDb, `lw_public_calendar/${draftEntry!.id}`), {
      ...pubSnap.data(),
      leaveType: 'SICK',
      updatedBy: U.cmd.uid,
      updatedAt: serverTimestamp(),
    }));

    // 5. 本人收到憑證卡提醒後，回報 1 日非例假使用「病假」核銷並指定職務代理人 p-m2 → 假參初審 → 連長核准扣帳，同袍 m2 依然讀不到該病假假單！
    const { updated } = validateAndApplyLeaveReport({
      entry: { ...m1Voucher, id: draftEntry!.id },
      person,
      allocations: [{ leaveType: 'SICK', days: 1, reason: '門診追蹤' }],
      restoreEarlyLeave: null,
      wallet: null,
      lockAdvanceLeave: false,
    });
    await assertSucceeds(submitWeeklyLeaveReport(m1Db, { ...updated!, dutyDeputyId: 'p-m2' }, U.m1.uid, true));
    const afterRep = { id: draftEntry!.id, ...(await getDoc(doc(hrDb, `lw_weekly_schedules/${draftEntry!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(passInitialReview(hrDb, afterRep, U.hr.uid));
    const readyFinal = { id: draftEntry!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${draftEntry!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: readyFinal,
      actor: { uid: U.cmd.uid, role: 'commander' },
      commanderDelegating: false,
      person,
      existingRecords: [],
      existingPunishments: [pun],
      existingSync: syncDoc as never,
    }));

    const sickRecId = `WSR_${draftEntry!.id}_2027_SICK`;
    expect((await getDoc(doc(m1Db, `lw_leave_records/${sickRecId}`))).exists()).toBe(true);
    await assertFails(getDoc(doc(m2Db, `lw_leave_records/${sickRecId}`)));
    await assertFails(getDocs(query(collection(m2Db, 'lw_leave_records'), where('personId', '==', 'p-m1'))));
  });

  it('值星官權限邊界：可讀已核定排表與外散宿名單，但不可讀未送審草稿、他人主檔與他人病事假單', async () => {
    await seedDoc(env, 'lw_duty/current', {
      dutyOfficerUids: [U.m2.uid], dutyOfficerPersonIds: ['p-m2'],
      dutyNcoUids: [], dutyNcoPersonIds: [],
      validFrom: new Date(Date.now() - 3_600_000),
      validUntil: new Date(Date.now() + 86_400_000),
      updatedBy: U.cmd.uid, updatedAt: new Date(),
    });
    await seedDoc(env, 'lw_leave_records/no-m1', {
      personId: 'p-m1', year: 2027, leaveType: 'NIGHT_STAY',
      startAt: '2027-01-15T18:00:00+08:00', endAt: '2027-01-16T07:30:00+08:00',
      days: 0, status: 'APPROVED', revision: 1, updatedBy: U.cmd.uid, updatedAt: new Date(),
    });
    await seedDoc(env, 'lw_leave_records/sick-m1', {
      personId: 'p-m1', year: 2027, leaveType: 'SICK',
      startAt: '2027-01-12T08:00:00+08:00', endAt: '2027-01-12T18:00:00+08:00',
      days: 1, status: 'APPROVED', revision: 1, updatedBy: U.cmd.uid, updatedAt: new Date(),
    });

    const dutyDb = uDb('m2');
    // 值星官可查詢外散宿名單
    const noSnap = await assertSucceeds(
      getDocs(query(collection(dutyDb, 'lw_leave_records'), where('leaveType', 'in', ['NIGHT_PASS', 'NIGHT_STAY']))),
    );
    expect(noSnap.size).toBe(1);

    // 值星官可查已核定的洽公（看事由用）；事假等其他假單仍讀不到
    const req = { personId: 'p-m1', status: 'APPROVED', reason: '上級單位洽公' };
    await seedDoc(env, 'lw_leave_requests/off-m1', { ...req, leaveType: 'OFFICIAL' });
    await seedDoc(env, 'lw_leave_requests/pers-m1', { ...req, leaveType: 'PERSONAL', reason: '私事' });
    await seedDoc(env, 'lw_leave_requests/wait-m1', { ...req, leaveType: 'OFFICIAL', status: 'PENDING_HR' });
    const offSnap = await assertSucceeds(getDocs(query(collection(dutyDb, 'lw_leave_requests'), where('status', '==', 'APPROVED'), where('leaveType', '==', 'OFFICIAL'))));
    expect(offSnap.size).toBe(1);
    await assertFails(getDoc(doc(dutyDb, 'lw_leave_requests/pers-m1')));
    await assertFails(getDoc(doc(dutyDb, 'lw_leave_requests/wait-m1')));

    // 重設密碼換了新帳號：名單上是舊帳號代號、但人員代號對得上，仍算值星
    await seedDoc(env, 'lw_duty/current', {
      dutyOfficerUids: ['old-uid'], dutyOfficerPersonIds: ['p-m2'], dutyNcoUids: [], dutyNcoPersonIds: [],
      validFrom: new Date(Date.now() - 3_600_000), validUntil: new Date(Date.now() + 86_400_000), updatedBy: U.cmd.uid, updatedAt: new Date(),
    });
    await assertSucceeds(getDocs(query(collection(dutyDb, 'lw_leave_requests'), where('status', '==', 'APPROVED'), where('leaveType', '==', 'OFFICIAL'))));

    // 值星官不可讀他人病假單與他人主檔
    await assertFails(getDoc(doc(dutyDb, 'lw_leave_records/sick-m1')));
    await assertFails(getDoc(doc(dutyDb, 'lw_personnel/p-m1')));
  });

  it('排週表僅限假參新建、排表核定不先扣假且可由有權限人員代為補填假別、留守不扣假且與分段請假紀錄分離', async () => {
    const hrDb = uDb('hr');
    const mgrDb = uDb('mgr');
    const subDb = uDb('sub');
    const cmdDb = uDb('cmd');
    const m1Db = uDb('m1');

    const person = (await getDoc(doc(hrDb, 'lw_personnel/p-m1'))).data() as Personnel;

    // 1. 排週表（mode == 'LEAVE'）新建僅限假參與連長：管理者／副管理者／一般使用者直接新建排假皆被 Rules 拒絕
    const r3 = computeRangeFromStartAndDays('2027-02-20', 3)!; // 週六~週一（例假 2 日 + 非例假 1 日）
    const { entry: leaveSlot } = buildCalendarSlotEntry({
      person, punishments: [], existingSchedules: [], mode: 'LEAVE', range: r3,
      batchLabel: '3日梯', staybehindReason: '', submitStatus: 'PENDING_COMMANDER', actorUid: U.hr.uid, today: '2027-02-01',
    });
    await assertFails(setDoc(doc(mgrDb, `lw_weekly_schedules/${leaveSlot!.id}`), weeklyScheduleDocData({ ...leaveSlot!, reviewedByHrUid: U.mgr.uid }, U.mgr.uid)));
    await assertFails(setDoc(doc(subDb, `lw_weekly_schedules/${leaveSlot!.id}`), weeklyScheduleDocData({ ...leaveSlot!, reviewedByHrUid: U.sub.uid }, U.sub.uid)));
    await assertFails(setDoc(doc(m1Db, `lw_weekly_schedules/${leaveSlot!.id}`), weeklyScheduleDocData({ ...leaveSlot!, reviewedByHrUid: U.m1.uid }, U.m1.uid)));
    await assertSucceeds(setDoc(doc(hrDb, `lw_weekly_schedules/${leaveSlot!.id}`), weeklyScheduleDocData(leaveSlot!, U.hr.uid)));

    // 2. 連長先核定並公告誰放哪幾天：此時 allocations 為空，「不因排表先扣假」（lw_leave_records 無扣假紀錄）
    const pendingLeave = { id: leaveSlot!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${leaveSlot!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: pendingLeave, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
    }));
    const recsBeforeReport = await getDocs(query(collection(m1Db, 'lw_leave_records'), where('personId', '==', 'p-m1')));
    expect(recsBeforeReport.size).toBe(0);

    // 3. 後續由有權限人員（如管理者 mgrDb 或假參）代為補填 1 日非例假假別 → 初審 → 連長核准後才正式扣假
    const approvedSlot = { id: leaveSlot!.id, ...(await getDoc(doc(mgrDb, `lw_weekly_schedules/${leaveSlot!.id}`))).data() } as WeeklyScheduleEntry;
    const { updated: proxyFilled } = validateAndApplyLeaveReport({
      entry: approvedSlot, person, allocations: [{ leaveType: 'COMFORT', days: 1, reason: '' }],
      restoreEarlyLeave: null, wallet: null, lockAdvanceLeave: false,
    });
    await assertSucceeds(submitWeeklyLeaveReport(mgrDb, { ...proxyFilled!, dutyDeputyId: 'p-m2' }, U.mgr.uid, false));
    const afterProxyRep = { id: leaveSlot!.id, ...(await getDoc(doc(hrDb, `lw_weekly_schedules/${leaveSlot!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(passInitialReview(hrDb, afterProxyRep, U.hr.uid));
    const readyCmd = { id: leaveSlot!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${leaveSlot!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: readyCmd, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
    }));
    expect((await getDoc(doc(m1Db, `lw_leave_records/WSR_${leaveSlot!.id}_2027_COMFORT`))).exists()).toBe(true);

    // 4. 排留守（STAYBEHIND）：獨立紀錄、不扣假；僅假參／連長可排，管理者、副管理者與一般使用者不可排留守
    const stayRange = computeRangeFromStartAndDays('2027-02-27', 2)!;
    const { entry: staySlot } = buildCalendarSlotEntry({
      person, punishments: [], existingSchedules: [], mode: 'STAYBEHIND', range: stayRange,
      batchLabel: '排定留守', staybehindReason: '戰備留守', submitStatus: 'PENDING_COMMANDER', actorUid: U.hr.uid, today: '2027-02-01',
    });
    await assertFails(setDoc(doc(subDb, `lw_weekly_schedules/${staySlot!.id}`), weeklyScheduleDocData(staySlot!, U.sub.uid)));
    await assertFails(setDoc(doc(m1Db, `lw_weekly_schedules/${staySlot!.id}`), weeklyScheduleDocData(staySlot!, U.m1.uid)));
    await assertFails(setDoc(doc(mgrDb, `lw_weekly_schedules/${staySlot!.id}`), weeklyScheduleDocData({ ...staySlot!, reviewedByHrUid: U.mgr.uid }, U.mgr.uid)));
    await assertSucceeds(setDoc(doc(hrDb, `lw_weekly_schedules/${staySlot!.id}`), weeklyScheduleDocData(staySlot!, U.hr.uid)));
    const savedStay = { id: staySlot!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${staySlot!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: savedStay, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
    }));
    const recsAfterStay = await getDocs(query(collection(m1Db, 'lw_leave_records'), where('personId', '==', 'p-m1')));
    expect(recsAfterStay.size).toBe(1); // 留守不產生任何扣假紀錄

    // 5. 管理者代填「混用假別分段請假」（獨立寫入 lw_leave_requests，不與排週表或留守混成同一筆）
    const reqIds = await assertSucceeds(submitLeaveRequestsBatch(mgrDb, [
      {
        personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
        year: 2027, leaveType: 'COMPENSATORY', startDate: '2027-03-10', endDate: '2027-03-10',
        startAt: '2027-03-09T16:00:00+08:00', endAt: '2027-03-11T00:00:00+08:00', days: 1, fractionalHours: 0,
        reason: '代填分段請假', dutyDeputyId: 'p-m2', dutyDeputyDisplayName: '上兵 李大華',
        cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
        trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null,
        ritualName: null, ritualNoticeYear: null, continuousAwayDays: 2, requiresBattalionApproval: false,
      },
      {
        personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
        year: 2027, leaveType: 'COMFORT', startDate: '2027-03-11', endDate: '2027-03-11',
        startAt: '2027-03-11T00:00:00+08:00', endAt: '2027-03-12T07:30:00+08:00', days: 1, fractionalHours: 0,
        reason: '代填分段請假', dutyDeputyId: 'p-m2', dutyDeputyDisplayName: '上兵 李大華',
        cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
        trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null,
        ritualName: null, ritualNoticeYear: null, continuousAwayDays: 2, requiresBattalionApproval: false,
      },
    ], U.mgr.uid));
    expect(reqIds).toHaveLength(2);
  });

  it('假參分區塊存檔（區塊一／區塊二）、草稿刪除權限邊界、整份週表一次呈報連長與國定假日自動例假零扣假', async () => {
    await seedDoc(env, 'lw_personnel/p-m2', {
      ...personSeed(U.m2, U.m2.uid),
      rollcallPersonId: 'rc-mem-002',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const hrDb = uDb('hr');
    const mgrDb = uDb('mgr');
    const cmdDb = uDb('cmd');
    const m1Db = uDb('m1');
    const m2Db = uDb('m2');

    const p1 = (await getDoc(doc(hrDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const p2 = (await getDoc(doc(hrDb, 'lw_personnel/p-m2'))).data() as Personnel;

    // 1. 假參框選 2026-12-12～2026-12-14（3 日）勾選王小明存成「區塊一」，再框選 2026-12-13～2026-12-15（3 日）勾選李大華存成「區塊二」
    const rangeBlk1 = computeSelectedRangeDays('2026-12-12', '2026-12-14', false)!;
    const rangeBlk2 = computeSelectedRangeDays('2026-12-13', '2026-12-15', false)!;
    expect(rangeBlk1.scheduledDays).toBe(3);
    expect(rangeBlk2.scheduledDays).toBe(3);

    const { entry: blk1Entry } = buildCalendarSlotEntry({
      person: p1, punishments: [], existingSchedules: [], mode: 'LEAVE', range: rangeBlk1,
      batchLabel: '區塊一', staybehindReason: '', submitStatus: 'DRAFT', actorUid: U.hr.uid, today: '2026-12-01',
    });
    const { entry: blk2Entry } = buildCalendarSlotEntry({
      person: p2, punishments: [], existingSchedules: [blk1Entry!], mode: 'LEAVE', range: rangeBlk2,
      batchLabel: '區塊二', staybehindReason: '', submitStatus: 'DRAFT', actorUid: U.hr.uid, today: '2026-12-01',
    });
    await assertSucceeds(saveWeeklySchedulesBatch(hrDb, [blk1Entry!], U.hr.uid));
    await assertSucceeds(saveWeeklySchedulesBatch(hrDb, [blk2Entry!], U.hr.uid));

    // 2. 草稿刪除權限邊界：管理者／一般使用者不可刪除草稿（連長擁有假參權限可刪）；假參可移除草稿區塊再重新存檔
    await assertFails(deleteDoc(doc(mgrDb, `lw_weekly_schedules/${blk2Entry!.id}`)));
    await assertFails(deleteDoc(doc(m2Db, `lw_weekly_schedules/${blk2Entry!.id}`)));
    await assertSucceeds(deleteCalendarDraftEntries(hrDb, [blk2Entry!]));
    expect((await getDoc(doc(hrDb, `lw_weekly_schedules/${blk2Entry!.id}`))).exists()).toBe(false);
    await assertSucceeds(saveWeeklySchedulesBatch(hrDb, [blk2Entry!], U.hr.uid));

    // 3. 整份週表一次呈報連長（區塊一＋區塊二同時轉為 PENDING_COMMANDER），送審後假參亦不可再刪除
    const draft1 = { id: blk1Entry!.id, ...(await getDoc(doc(hrDb, `lw_weekly_schedules/${blk1Entry!.id}`))).data() } as WeeklyScheduleEntry;
    const draft2 = { id: blk2Entry!.id, ...(await getDoc(doc(hrDb, `lw_weekly_schedules/${blk2Entry!.id}`))).data() } as WeeklyScheduleEntry;
    const subRep = await assertSucceeds(submitCalendarDraftsToCommander(hrDb, [draft1, draft2], U.hr.uid));
    expect(subRep.successCount).toBe(2);
    await assertFails(deleteDoc(doc(hrDb, `lw_weekly_schedules/${blk1Entry!.id}`)));

    // 4. 連長一次整批核定並公告：使用者可讀自己的放假安排，公開遮罩集合含區塊一／區塊二供值星週表檢視梯次
    const pend1 = { id: blk1Entry!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${blk1Entry!.id}`))).data() } as WeeklyScheduleEntry;
    const pend2 = { id: blk2Entry!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${blk2Entry!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: pend1, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person: p1, existingRecords: [], existingPunishments: [], existingSync: null,
    }));
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: pend2, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person: p2, existingRecords: [], existingPunishments: [], existingSync: null,
    }));
    expect((await getDoc(doc(m1Db, `lw_public_calendar/${blk1Entry!.id}`))).data()?.batchLabel).toBe('區塊一');
    expect((await getDoc(doc(m2Db, `lw_public_calendar/${blk2Entry!.id}`))).data()?.batchLabel).toBe('區塊二');

    // 5. 國定假日（2026-12-25 行憲紀念日）含於請假範圍 2026-12-24～2026-12-25：自動列為例假，僅扣 1 日慰假
    const holRange = computeSelectedRangeDays('2026-12-24', '2026-12-25', false)!;
    expect(holRange.regularHolidayDays).toBe(1);
    expect(holRange.nonRegularDays).toBe(1);
    const [holReqId] = await assertSucceeds(submitLeaveRequestsBatch(m1Db, [{
      personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
      year: 2026, leaveType: 'COMFORT', startDate: '2026-12-24', endDate: '2026-12-25',
      startAt: '2026-12-23T16:00:00+08:00', endAt: '2026-12-26T07:30:00+08:00', days: 1, fractionalHours: 0,
      reason: '', dutyDeputyId: 'p-m2', dutyDeputyDisplayName: '上兵 李大華',
      cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
      trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null,
      ritualName: null, ritualNoticeYear: null, continuousAwayDays: 2, requiresBattalionApproval: false,
    }], U.m1.uid));
    const holReqSnap = await getDoc(doc(hrDb, `lw_leave_requests/${holReqId}`));
    await assertSucceeds(passHrLeaveRequest(hrDb, { id: holReqId, ...holReqSnap.data() } as never, { actorUid: U.hr.uid, battalionMemoChecked: false }));
    // 舊版可送出的純例假零日單：直接寫入也必須擋，既有單仍可退回。
    const legacy = { ...holReqSnap.data(), startDate: '2026-12-25', endDate: '2026-12-27',
      startAt: '2026-12-24T16:00:00+08:00', endAt: '2026-12-28T07:30:00+08:00', days: 0, fractionalHours: 0 };
    const path = 'lw_leave_requests/oldHoliday';
    await assertFails(setDoc(doc(m1Db, path), { ...legacy, updatedAt: serverTimestamp() }));
    await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), path), legacy));
    const change = (status: string, uid: string) => ({ ...legacy, status, revision: 2, updatedAt: serverTimestamp(), updatedBy: uid });
    await assertFails(setDoc(doc(hrDb, path), { ...change('PENDING_COMMANDER', U.hr.uid), reviewedByHrUid: U.hr.uid }));
    await assertFails(setDoc(doc(cmdDb, path), { ...change('APPROVED', U.cmd.uid), approvedByUid: U.cmd.uid,
      approvalMode: 'COMMANDER_DIRECT_OVERRIDE', approvedAt: '2026-12-19T09:00:00+08:00' }));
    await assertSucceeds(setDoc(doc(hrDb, path), { ...change('REJECTED_BY_HR', U.hr.uid), rejectionReason: '全為例假', reviewedByHrUid: U.hr.uid }));
    const holReqCmd = await getDoc(doc(cmdDb, `lw_leave_requests/${holReqId}`));
    await assertSucceeds(finalApproveLeaveRequest(cmdDb, {
      req: { id: holReqId, ...holReqCmd.data() } as never,
      actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person: p1, existingRecords: [], existingPunishments: [], existingSync: null, overrideToAdvance: false,
    }));
    const holRec = (await getDoc(doc(m1Db, `lw_leave_records/${leaveRequestPrimaryRecordId(holReqId)}`))).data();
    expect(holRec?.days).toBe(1);
    expect(holRec?.leaveType).toBe('COMFORT');
  });
});
