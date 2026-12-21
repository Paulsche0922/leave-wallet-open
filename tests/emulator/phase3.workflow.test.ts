import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { asUser, makeEnv, personSeed, profile, seedBase, seedDoc, U } from './helpers';
import {
  finalApproveLeaveRequest, forwardLeaveRequestToBattalion, leaveRequestSyncId,
  passHrLeaveRequest, submitLeaveRequest,
} from '../../src/services/leaveRequestService';
import { saveCommanderNightOutPolicy } from '../../src/services/nightOutPolicyService';
import { defaultNightOutPolicy } from '../../src/utils/nightOutEligibilityEngine';
import { commitMonthlyFractionalSettlements } from '../../src/services/fractionalSettlementService';
import {
  approveReturnBalanceRefillCommander, approveSeparationByCommander, initiateSeparation,
  reviewReturnBalanceRefillHr, submitReturnBalanceRefill,
} from '../../src/services/separationService';
import {
  approveSwapRequestFinal, createSwapRequest, respondToSwapRequest, reviewSwapRequestHr,
} from '../../src/services/swapService';
import { submitSwapToCommander } from '../../src/services/swapTradeService';
import { previewMonthlyFractionalSettlements } from '../../src/utils/leaveQuotaEngine';
import { buildWalletYear } from '../../src/utils/walletEngine';
import { buildAndValidateSwapDraft, slotFromWeeklySchedule } from '../../src/utils/swapEngine';
import { saveWeeklySchedulesBatch, weeklyScheduleDocData } from '../../src/services/weeklyScheduleService';
import { finalApproveWeeklySchedule } from '../../src/services/leaveApprovalService';
import { buildWeeklyScheduleDraft } from '../../src/utils/weeklyScheduleEngine';
import type {
  LeaveRecord, LeaveRequest, OpeningBalance, Personnel, PublicCalendarEntry,
  ReturnBalanceRefillRequest, SeparationDoc, SwapRequest, WeeklyScheduleEntry,
} from '../../src/types/models';
import type { RollcallLeaveSyncDoc } from '../../src/services/rollcallSyncContract';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  await seedDoc(env, 'lw_system/config', {
    activationTtlHours: 72,
    inviteRegistrationOpen: true,
    commanderDelegating: true,
    updatedBy: U.cmd.uid,
    updatedAt: new Date(),
  });
  await seedDoc(env, 'lw_personnel/p-m1', {
    ...personSeed(U.m1, U.m1.uid),
    rollcallPersonId: 'rc-m1',
    submittedProfile: profile('王小明', { nightOutTier: 'STAY_ELIGIBLE', residenceZone: 'LOCAL_COUNTY' }),
    approvedProfile: profile('王小明', { nightOutTier: 'STAY_ELIGIBLE', residenceZone: 'LOCAL_COUNTY' }),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await seedDoc(env, 'lw_personnel/p-m2', {
    ...personSeed(U.m2, U.m2.uid),
    rollcallPersonId: 'rc-m2',
    submittedProfile: profile('李大華', { residenceZone: 'FAR_COUNTY' }),
    approvedProfile: profile('李大華', { residenceZone: 'FAR_COUNTY' }),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await seedDoc(env, 'lw_opening_balances/p-m1_2027', {
    personId: 'p-m1', year: 2027, comfortQuota: 14,
    carryIn: { compensatory: 3, honor: 1, advanceDebt: 0 },
    carryInSource: 'CARRYOVER_CONFIRMED', status: 'APPROVED',
    updatedBy: 'seed', updatedAt: new Date(),
  });
  await seedDoc(env, 'lw_opening_balances/p-m2_2027', {
    personId: 'p-m2', year: 2027, comfortQuota: 7,
    carryIn: { compensatory: 0, honor: 0, advanceDebt: 1.5 },
    carryInSource: 'TRANSFER_IN', status: 'APPROVED',
    updatedBy: 'seed', updatedAt: new Date(),
  });
});

const userDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

describe('Phase 3 完整簽核與安全規則驗證：請假外散宿、7.0日營長兩段鎖、零碎月結、調出回鍋／退伍封存與換班換假', () => {
  it('外散宿申請已移除並保留歷史紀錄、連長唯一外散宿禁止設定權、取消提早假扣 0.5 日與 >= 7.0 日營長兩段鎖', async () => {
    const m1Db = userDb('m1');
    const hrDb = userDb('hr');
    const mgrDb = userDb('mgr');
    const cmdDb = userDb('cmd');
    const pM1 = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;

    // 1. 繞過前端直接寫入 NIGHT_STAY 申請單 -> Firestore Rules 拒絕；既有歷史 NIGHT_STAY 紀錄則完整保留可讀
    await assertFails(setDoc(doc(m1Db, 'lw_leave_requests/REQ_NIGHTOUT_BLOCKED'), {
      personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
      year: 2027, leaveType: 'NIGHT_STAY', startDate: '2027-03-10', endDate: '2027-03-10',
      startAt: '2027-03-10T18:00:00+08:00', endAt: '2027-03-11T07:30:00+08:00',
      days: 0, fractionalHours: 0, reason: '繞過前端送外宿', dutyDeputyId: null, dutyDeputyDisplayName: null,
      cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
      trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null, ritualName: null, ritualNoticeYear: null,
      continuousAwayDays: 0, requiresBattalionApproval: false, battalionMemoChecked: false, battalionApprovalNote: null,
      forwardedToBattalionByUid: null, forwardedToBattalionAt: null, overrideToAdvance: false,
      status: 'PENDING_HR', rejectionReason: null, reviewedByHrUid: null, approvedByUid: null, approvalMode: null, approvedAt: null,
      revision: 1, updatedBy: U.m1.uid, updatedAt: serverTimestamp(),
    }));
    await seedDoc(env, 'lw_leave_records/HIST_NO_1', {
      personId: 'p-m1', year: 2027, leaveType: 'NIGHT_STAY',
      startAt: '2027-01-13T18:00:00+08:00', endAt: '2027-01-14T07:30:00+08:00',
      days: 0, status: 'APPROVED', revision: 1, updatedBy: 'seed', updatedAt: new Date(),
    });
    expect((await getDoc(doc(m1Db, 'lw_leave_records/HIST_NO_1'))).exists()).toBe(true);

    // 連長外散宿禁止管制（lw_system/nightout_policy）：僅連長可寫，假參與管理者繞過服務直寫皆被 Rules 拒絕
    const pol = { ...defaultNightOutPolicy('2027-03-10'), unitBanLevel: 'BAN_STAY_ONLY' as const, reason: '戰備整備暫停外宿' };
    await assertFails(setDoc(doc(hrDb, 'lw_system/nightout_policy'), { ...pol, updatedBy: U.hr.uid, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(mgrDb, 'lw_system/nightout_policy'), { ...pol, updatedBy: U.mgr.uid, updatedAt: serverTimestamp() }));
    await assertSucceeds(saveCommanderNightOutPolicy(cmdDb, { uid: U.cmd.uid, role: 'commander' }, pol));

    // 一般平日請假（慰假 1 日＋附帶固定扣補假 0.5 日恢復提早假）照常送審並經代理複審核准
    const lvId = await submitLeaveRequest(m1Db, {
      personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
      year: 2027, leaveType: 'COMFORT', startDate: '2027-03-10', endDate: '2027-03-10',
      startAt: '2027-03-09T16:00:00+08:00', endAt: '2027-03-11T07:30:00+08:00',
      days: 1, fractionalHours: 0, reason: '返家處理事務', dutyDeputyId: 'p-m2', dutyDeputyDisplayName: '上兵 李大華',
      cancelEarlyLeaveApplied: true, confinementUnexecutedWarning: false,
      punishmentOffset: { targetPunishmentType: 'CANCEL_EARLY_LEAVE', deductLeaveType: 'COMPENSATORY', days: 0.5, reason: '' },
      trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null, ritualName: null, ritualNoticeYear: null,
      continuousAwayDays: 1, requiresBattalionApproval: false,
    }, U.m1.uid, 'REQ_COMFORT_1');

    const lvSaved = { id: lvId, ...(await getDoc(doc(hrDb, `lw_leave_requests/${lvId}`))).data() } as LeaveRequest;
    await passHrLeaveRequest(hrDb, lvSaved, { actorUid: U.hr.uid, battalionMemoChecked: false });
    const lvPendingCmd = { id: lvId, ...(await getDoc(doc(mgrDb, `lw_leave_requests/${lvId}`))).data() } as LeaveRequest;

    const lvRes = await finalApproveLeaveRequest(mgrDb, {
      req: lvPendingCmd, actor: { uid: U.mgr.uid, role: 'manager' }, commanderDelegating: true,
      person: pM1, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: '2027-03-09T10:00:00+08:00',
    });
    expect(lvRes.synced).toBe(true);
    expect(lvRes.syncDoc?.rollcallStatus).toBe('LEAVE');
    const offsetRec = (await getDoc(doc(m1Db, `lw_leave_records/LRO_${lvId}`))).data() as LeaveRecord;
    expect(offsetRec).toMatchObject({ leaveType: 'COMPENSATORY', days: 0.5, status: 'APPROVED' });

    // 2. >= 7.0 日呈營長批示兩段鎖（申請 7 日婚假）
    const b7Id = await submitLeaveRequest(m1Db, {
      personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
      year: 2027, leaveType: 'MARRIAGE', startDate: '2027-05-03', endDate: '2027-05-09',
      startAt: '2027-05-02T16:00:00+08:00', endAt: '2027-05-10T07:30:00+08:00',
      days: 7, fractionalHours: 0, reason: '結婚登記婚假', dutyDeputyId: 'p-m2', dutyDeputyDisplayName: '上兵 李大華',
      cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
      trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null, ritualName: null, ritualNoticeYear: null,
      continuousAwayDays: 7, requiresBattalionApproval: true,
      eventDate: '2027-05-01', eventRelation: null,
    }, U.m1.uid, 'REQ_BATTALION_7D');
    expect((await getDoc(doc(hrDb, 'lw_leave_requests/REQ_BATTALION_7D'))).data()?.eventDate).toBe('2027-05-01');
    // 喪假親屬關係必須是規定的三類；非事件假不可夾帶事件日期
    const bereaveBase = {
      personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED' as const,
      year: 2027, leaveType: 'BEREAVEMENT' as const, startDate: '2027-06-01', endDate: '2027-06-01',
      startAt: '2027-05-31T16:00:00+08:00', endAt: '2027-06-02T07:30:00+08:00',
      days: 1, fractionalHours: 0, reason: '奔喪', dutyDeputyId: 'p-m2', dutyDeputyDisplayName: '上兵 李大華',
      cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
      trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null, ritualName: null, ritualNoticeYear: null,
      continuousAwayDays: 1, requiresBattalionApproval: false, eventDate: '2027-05-30',
    };
    await assertFails(submitLeaveRequest(m1Db, { ...bereaveBase, eventRelation: 'FRIEND' }, U.m1.uid, 'REQ_BEREAVE_BAD'));
    await assertFails(submitLeaveRequest(m1Db, { ...bereaveBase, leaveType: 'PERSONAL', eventRelation: null }, U.m1.uid, 'REQ_EVENT_ON_PERSONAL'));
    await assertSucceeds(submitLeaveRequest(m1Db, { ...bereaveBase, eventRelation: 'PARENT_SPOUSE' }, U.m1.uid, 'REQ_BEREAVE_OK'));

    const b7Step0 = { id: b7Id, ...(await getDoc(doc(hrDb, `lw_leave_requests/${b7Id}`))).data() } as LeaveRequest;
    await passHrLeaveRequest(hrDb, b7Step0, { actorUid: U.hr.uid, battalionMemoChecked: true });
    const b7Step1 = { id: b7Id, ...(await getDoc(doc(cmdDb, `lw_leave_requests/${b7Id}`))).data() } as LeaveRequest;

    // 跳過第一段直接由連長寫入 APPROVED -> Rules 與服務雙重拒絕
    await expect(finalApproveLeaveRequest(cmdDb, {
      req: b7Step1, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: true,
      battalionApprovalNote: '奉營長核准', person: pM1, existingRecords: [], existingPunishments: [], existingSync: null,
    })).rejects.toThrow(/兩段鎖/);

    // 第一段：同意轉呈營長批示（AWAITING_BATTALION）-> 尚未產生假單或點名同步
    await assertSucceeds(forwardLeaveRequestToBattalion(mgrDb, {
      req: b7Step1, actor: { uid: U.mgr.uid, role: 'manager' }, nowIso: '2027-04-28T10:00:00+08:00',
    }));
    expect((await getDoc(doc(cmdDb, `lw_leave_records/LRR_${b7Id}`))).exists()).toBe(false);
    expect((await getDoc(doc(cmdDb, `rollcall_leave_sync/${leaveRequestSyncId(b7Id)}`))).exists()).toBe(false);

    // 管理者嘗試執行第二段核准 >= 7.0 日假單 -> 拒絕！
    const b7Awaiting = { id: b7Id, ...(await getDoc(doc(cmdDb, `lw_leave_requests/${b7Id}`))).data() } as LeaveRequest;
    await expect(finalApproveLeaveRequest(mgrDb, {
      req: b7Awaiting, actor: { uid: U.mgr.uid, role: 'manager' }, commanderDelegating: true,
      battalionApprovalNote: '代理偷批', person: pM1, existingRecords: [], existingPunishments: [], existingSync: null,
    })).rejects.toThrow(/僅限連長/);

    // 第二段：連長本人填註營長批示摘要核准 -> 寫入正式假單與點名簿同步
    const b7Res = await finalApproveLeaveRequest(cmdDb, {
      req: b7Awaiting, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: true,
      battalionApprovalNote: '奉營長 1160501 號簽呈核准', person: pM1, existingRecords: [], existingPunishments: [],
      existingSync: null, nowIso: '2027-04-29T15:00:00+08:00',
    });
    expect(b7Res.synced).toBe(true);
    expect((await getDoc(doc(m1Db, `lw_leave_records/LRR_${b7Id}`))).data()?.days).toBe(7);

    // 3. 零碎假時池月底結算：2.5h + 2.0h = 4.5h -> 進位扣 0.5 日、跨月保留 0.5h
    for (const [idx, hrs, day] of [['1', 2.5, '2027-06-03'], ['2', 2.0, '2027-06-15']] as const) {
      const fid = await submitLeaveRequest(m1Db, {
        personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
        year: 2027, leaveType: 'PERSONAL', startDate: day, endDate: day,
        startAt: `${day}T09:00:00+08:00`, endAt: `${day}T11:30:00+08:00`,
        days: 0, fractionalHours: hrs, reason: '門診洽公', dutyDeputyId: 'p-m2', dutyDeputyDisplayName: '上兵 李大華',
        cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
        trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null, ritualName: null, ritualNoticeYear: null,
        continuousAwayDays: 0, requiresBattalionApproval: false,
      }, U.m1.uid, `REQ_FRAC_${idx}`);
      const fq = { id: fid, ...(await getDoc(doc(cmdDb, `lw_leave_requests/${fid}`))).data() } as LeaveRequest;
      await finalApproveLeaveRequest(cmdDb, {
        req: fq, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: true, directOverride: true,
        person: pM1, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: `${day}T08:00:00+08:00`,
      });
    }

    const r1 = { id: 'LRR_REQ_FRAC_1', ...(await getDoc(doc(cmdDb, 'lw_leave_records/LRR_REQ_FRAC_1'))).data() } as LeaveRecord;
    const r2 = { id: 'LRR_REQ_FRAC_2', ...(await getDoc(doc(cmdDb, 'lw_leave_records/LRR_REQ_FRAC_2'))).data() } as LeaveRecord;
    const preview = previewMonthlyFractionalSettlements({
      yearMonth: '2027-06', persons: [pM1], records: [r1, r2], existingSettlements: [],
    });
    expect(preview[0]).toMatchObject({ totalHours: 4.5, settledDays: 0.5, carryOutHours: 0.5 });

    // 假參不可直接執行月結扣假 -> Rules 拒絕
    await expect(commitMonthlyFractionalSettlements(hrDb, {
      yearMonth: '2027-06', items: preview, actor: { uid: U.hr.uid, role: 'hr' }, commanderDelegating: true,
    })).rejects.toThrow();

    const settled = await commitMonthlyFractionalSettlements(cmdDb, {
      yearMonth: '2027-06', items: preview, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: true,
    });
    expect(settled.settledItemsCount).toBe(1);
    expect(settled.totalSettledDays).toBe(0.5);
    const fracRec = (await getDoc(doc(m1Db, 'lw_leave_records/FRAC_p-m1_2027-06_PERSONAL'))).data() as LeaveRecord;
    expect(fracRec).toMatchObject({ leaveType: 'PERSONAL', days: 0.5, status: 'APPROVED' });
  });

  it('人員調出（封存移出應到＋回鍋抓舊檔強制重填假數）與退伍（欠假二次確認＋永久封存不可回鍋）', async () => {
    const hrDb = userDb('hr');
    const mgrDb = userDb('mgr');
    const cmdDb = userDb('cmd');
    const m1Db = userDb('m1');

    const pM1 = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const pM2 = (await getDoc(doc(cmdDb, 'lw_personnel/p-m2'))).data() as Personnel;

    // 1. 李大華（尚欠預假 1.5 日）辦理退伍：管理者不可核定；連長未勾二次確認被擋；勾選後核定永久封存
    const wM2 = buildWalletYear({
      personId: 'p-m2', year: 2027, history: [], records: [],
      opening: { comfortQuota: 0, compensatory: 0, honor: 0, advanceDebt: 1.5, isApproved: true, pending: null },
      isIndigenous: false, person: pM2,
    });
    const sepDisId = await initiateSeparation(hrDb, {
      person: pM2, separationType: 'DISCHARGED', effectiveDate: '2027-07-01', note: '期滿退伍',
      wallet: wM2, punishments: [], records: [], settlements: [], actor: { uid: U.hr.uid, role: 'hr' },
    });
    const sepDisDoc = (await getDoc(doc(cmdDb, `lw_separations/${sepDisId}`))).data() as SeparationDoc;
    expect(sepDisDoc.hasDebtWarning).toBe(true);

    await expect(approveSeparationByCommander(mgrDb, {
      separation: sepDisDoc, person: pM2, actor: { uid: U.mgr.uid, role: 'manager' }, confirmDebtOverride: true,
    })).rejects.toThrow(/唯一/);
    await expect(approveSeparationByCommander(cmdDb, {
      separation: sepDisDoc, person: pM2, actor: { uid: U.cmd.uid, role: 'commander' }, confirmDebtOverride: false,
    })).rejects.toThrow(/二次確認/);

    await assertSucceeds(approveSeparationByCommander(cmdDb, {
      separation: sepDisDoc, person: pM2, actor: { uid: U.cmd.uid, role: 'commander' }, confirmDebtOverride: true,
    }));
    const pM2After = (await getDoc(doc(cmdDb, 'lw_personnel/p-m2'))).data() as Personnel;
    expect(pM2After.employmentStatus).toBe('ARCHIVED_DISCHARGED');
    expect((await getDoc(doc(cmdDb, `lw_accounts/${U.m2.uid}`))).data()?.disabled).toBe(true);

    // 退伍永久封存者不可辦理回鍋復歸
    await expect(submitReturnBalanceRefill(hrDb, {
      person: pM2After, returnDate: '2027-09-01', year: 2027, comfortQuota: 5,
      carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 }, note: '誤辦復歸', actorUid: U.hr.uid,
    })).rejects.toThrow(/永久封存/);

    // 2. 王小明先有一筆調離前舊假 2 日 -> 辦理調出封存（ARCHIVED_TRANSFERRED）-> 日後調回本連復歸重填假數（新慰假 6 日、補假 1.5 日）
    await seedDoc(env, 'lw_leave_records/OLD_BEFORE_TRANSFER', {
      personId: 'p-m1', year: 2027, leaveType: 'COMFORT',
      startAt: '2027-02-10T16:00:00+08:00', endAt: '2027-02-13T07:30:00+08:00',
      days: 2, status: 'APPROVED', revision: 1, updatedBy: U.cmd.uid, updatedAt: new Date(),
    });
    const wM1 = buildWalletYear({
      personId: 'p-m1', year: 2027, history: [], records: [],
      opening: { comfortQuota: 0, compensatory: 3, honor: 1, advanceDebt: 0, isApproved: true, pending: null },
      isIndigenous: false, person: pM1,
    });
    const sepTrId = await initiateSeparation(hrDb, {
      person: pM1, separationType: 'TRANSFERRED_OUT', effectiveDate: '2027-04-01', note: '調任營部連',
      wallet: wM1, punishments: [], records: [], settlements: [], actor: { uid: U.hr.uid, role: 'hr' },
    });
    const sepTrDoc = (await getDoc(doc(cmdDb, `lw_separations/${sepTrId}`))).data() as SeparationDoc;
    await approveSeparationByCommander(cmdDb, {
      separation: sepTrDoc, person: pM1, actor: { uid: U.cmd.uid, role: 'commander' },
    });

    const pM1Archived = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;
    expect(pM1Archived.employmentStatus).toBe('ARCHIVED_TRANSFERRED');
    expect((await getDoc(doc(cmdDb, 'lw_public_roster/p-m1'))).data()?.employmentStatus).toBe('ARCHIVED_TRANSFERRED');

    // 調回本連復歸：保留原基本身分，重新填寫攜入慰假 6 日、補假 1.5 日 -> 假參初審 -> 連長核定復歸
    await submitReturnBalanceRefill(hrDb, {
      person: pM1Archived, returnDate: '2027-08-01', year: 2027, comfortQuota: 6,
      carryIn: { compensatory: 1.5, honor: 0, advanceDebt: 0 }, note: '調回本連假卡銜接', actorUid: U.hr.uid,
    });
    const refillStep1 = (await getDoc(doc(hrDb, 'lw_return_refills/p-m1'))).data() as ReturnBalanceRefillRequest;
    await reviewReturnBalanceRefillHr(hrDb, refillStep1, { pass: true, actorUid: U.hr.uid });
    const refillStep2 = (await getDoc(doc(cmdDb, 'lw_return_refills/p-m1'))).data() as ReturnBalanceRefillRequest;
    await approveReturnBalanceRefillCommander(cmdDb, {
      req: refillStep2, person: pM1Archived, actor: { uid: U.cmd.uid, role: 'commander' },
    });

    const pM1Returned = (await getDoc(doc(m1Db, 'lw_personnel/p-m1'))).data() as Personnel;
    expect(pM1Returned.employmentStatus).toBe('ACTIVE');
    expect(pM1Returned.mustRefillBalancesOnReturn).toBe(false);
    expect(pM1Returned.returnResetDate).toBe('2027-08-01');
    expect(pM1Returned.approvedProfile?.name).toBe('王小明');

    const newOp = (await getDoc(doc(m1Db, 'lw_opening_balances/p-m1_2027'))).data() as OpeningBalance;
    const oldRec = { id: 'OLD_BEFORE_TRANSFER', ...(await getDoc(doc(m1Db, 'lw_leave_records/OLD_BEFORE_TRANSFER'))).data() } as LeaveRecord;
    const postReturnWallet = buildWalletYear({
      personId: 'p-m1', year: 2027, history: [], records: [oldRec],
      opening: { comfortQuota: newOp.comfortQuota, ...newOp.carryIn, isApproved: true, pending: null },
      isIndigenous: false, returnResetDate: pM1Returned.returnResetDate,
    });
    // 調離前 2 月舊假單保留於資料庫備查，但不重複扣減 8 月回鍋後之新攜入慰假 6 日！
    expect(postReturnWallet.rows.find((r) => r.leaveType === 'COMFORT')).toMatchObject({ opening: 6, usedDays: 0, remaining: 6 });
    expect(postReturnWallet.rows.find((r) => r.leaveType === 'COMPENSATORY')).toMatchObject({ opening: 1.5, usedDays: 0, remaining: 1.5 });
  });

  it('換班／換假：甲方發起 -> 乙方本人確認（禁止他人冒簽）-> 假參初審 -> 連長核定前假表不變、核定後同步更新假表與點名簿', async () => {
    const m1Db = userDb('m1');
    const m2Db = userDb('m2');
    const hrDb = userDb('hr');
    const cmdDb = userDb('cmd');

    const pM1 = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const pM2 = (await getDoc(doc(cmdDb, 'lw_personnel/p-m2'))).data() as Personnel;

    // 先建立雙方已核定排表：王小明本週休假 2 日（駐地縣市 16:00~07:30），李大華本週在營留守（其他縣市）
    const { entry: d1 } = buildWeeklyScheduleDraft({
      weekStart: '2027-04-05', person: pM1, punishments: [], mode: 'LEAVE',
      leaveStartDate: '2027-04-10', leaveEndDate: '2027-04-11', scheduledDays: 2,
      regularHolidayDays: 2, staybehindDays: 0, staybehindReason: '', today: '2027-04-01',
    });
    const { entry: d2 } = buildWeeklyScheduleDraft({
      weekStart: '2027-04-05', person: pM2, punishments: [], mode: 'STAYBEHIND',
      leaveStartDate: '', leaveEndDate: '', scheduledDays: 0,
      regularHolidayDays: 0, staybehindDays: 2, staybehindReason: '戰備留守', today: '2027-04-01',
    });
    const d2WithDates: WeeklyScheduleEntry = { ...d2!, staybehindDates: ['2027-04-10', '2027-04-11'] };
    await saveWeeklySchedulesBatch(hrDb, [d2WithDates], U.hr.uid);
    // 只排週末＝本來就放，現在不能新排；這裡模擬正式站既有、已核定的週末排休
    await seedDoc(env, `lw_weekly_schedules/${d1!.id}`, weeklyScheduleDocData({ ...d1!, status: 'APPROVED' }, U.hr.uid));

    const s1Saved = { id: d1!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${d1!.id}`))).data() } as WeeklyScheduleEntry;
    const s2Saved = { id: d2WithDates.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${d2WithDates.id}`))).data() } as WeeklyScheduleEntry;
    await finalApproveWeeklySchedule(cmdDb, {
      entry: s1Saved, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: true, directOverride: true,
      person: pM1, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: '2027-04-02T09:00:00+08:00',
    });
    await finalApproveWeeklySchedule(cmdDb, {
      entry: s2Saved, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: true, directOverride: true,
      person: pM2, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: '2027-04-02T09:00:00+08:00',
    });

    const s1Approved = { id: d1!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${d1!.id}`))).data() } as WeeklyScheduleEntry;
    const s2Approved = { id: d2WithDates.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${d2WithDates.id}`))).data() } as WeeklyScheduleEntry;

    // 1. 甲方（王小明）發起換班
    const draft = buildAndValidateSwapDraft({
      requesterSlot: slotFromWeeklySchedule(s1Approved),
      targetSlot: slotFromWeeklySchedule(s2Approved),
      requesterPerson: pM1,
      targetPerson: null,
      requesterPunishments: [],
      targetPunishments: [],
      otherPublishedEntries: [],
      publicRoster: [
        { personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true },
        { personId: 'p-m2', personDisplayName: '上兵 李大華', department: '一排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true },
      ],
      reason: '家中有事與李大華互換週末留守與休假',
    });
    expect(draft.ok).toBe(true);

    const swapId = await createSwapRequest(m1Db, {
      requesterPersonId: 'p-m1', requesterDisplayName: '上兵 王小明', requesterDepartment: '一排',
      requesterScheduleId: s1Approved.id, requesterBeforeSummary: draft.requesterBeforeSummary, requesterAfterPatch: draft.requesterAfterPatch,
      targetPersonId: 'p-m2', targetDisplayName: '上兵 李大華', targetDepartment: '一排',
      targetScheduleId: s2Approved.id, targetBeforeSummary: draft.targetBeforeSummary, targetAfterPatch: draft.targetAfterPatch,
      reason: '家中有事與李大華互換週末留守與休假', manningWarning: null,
    }, U.m1.uid, 'SWAP_TEST_1');

    const swStep1 = { id: swapId, ...(await getDoc(doc(m2Db, `lw_swap_requests/${swapId}`))).data() } as SwapRequest;

    // 甲方或假參冒充乙方按同意 -> 被拒絕！假參在乙方確認前直接初審 -> 被拒絕！
    await assertFails(respondToSwapRequest(m1Db, { ...swStep1, targetPersonId: 'p-m1' }, {
      accept: true, actorUid: U.m1.uid, actorPersonId: 'p-m1',
    }));
    await expect(reviewSwapRequestHr(hrDb, swStep1, { pass: true, actorUid: U.hr.uid })).rejects.toThrow(/雙方確認/);

    // 2. 乙方（李大華）本人確認（交易中，雙方都確認後由一方送連長）
    await assertSucceeds(respondToSwapRequest(m2Db, swStep1, {
      accept: true, actorUid: U.m2.uid, actorPersonId: 'p-m2', nowIso: '2027-04-03T10:00:00+08:00',
    }));

    // 3. 甲方送連長 -> PENDING_COMMANDER；驗證連長核定前原排表與點名簿仍維持王小明 LEAVE、李大華 STAYBEHIND！
    const swStep2 = { id: swapId, ...(await getDoc(doc(hrDb, `lw_swap_requests/${swapId}`))).data() } as SwapRequest;
    await submitSwapToCommander(m1Db, swStep2, U.m1.uid);

    expect(((await getDoc(doc(cmdDb, `lw_weekly_schedules/${s1Approved.id}`))).data() as WeeklyScheduleEntry).mode).toBe('LEAVE');
    expect(((await getDoc(doc(cmdDb, `lw_weekly_schedules/${s2Approved.id}`))).data() as WeeklyScheduleEntry).mode).toBe('STAYBEHIND');
    expect(((await getDoc(doc(cmdDb, `rollcall_leave_sync/WS_${s1Approved.id}`))).data() as RollcallLeaveSyncDoc).state).toBe('ACTIVE');

    // 4. 連長複審核定 -> 雙方假表、公開行事曆、點名簿同步原子更新（李大華套用其他縣市 12:00 放～12:00 收）！
    const swStep3 = { id: swapId, ...(await getDoc(doc(cmdDb, `lw_swap_requests/${swapId}`))).data() } as SwapRequest;
    const prevSync1 = (await getDoc(doc(cmdDb, `rollcall_leave_sync/WS_${s1Approved.id}`))).data() as RollcallLeaveSyncDoc;
    const syncMap = new Map<string, RollcallLeaveSyncDoc>([[`WS_${s1Approved.id}`, prevSync1]]);

    await approveSwapRequestFinal(cmdDb, {
      swap: swStep3,
      requesterSchedule: s1Approved,
      targetSchedule: s2Approved,
      requesterPerson: pM1,
      targetPerson: pM2,
      allPunishments: [],
      existingRecords: [],
      syncMap,
      actor: { uid: U.cmd.uid, role: 'commander' },
      commanderDelegating: true,
      nowIso: '2027-04-03T14:00:00+08:00',
    });

    const s1Final = (await getDoc(doc(cmdDb, `lw_weekly_schedules/${s1Approved.id}`))).data() as WeeklyScheduleEntry;
    const s2Final = (await getDoc(doc(cmdDb, `lw_weekly_schedules/${s2Approved.id}`))).data() as WeeklyScheduleEntry;
    const pub1Final = (await getDoc(doc(m1Db, `lw_public_calendar/${s1Approved.id}`))).data() as PublicCalendarEntry;
    const pub2Final = (await getDoc(doc(m2Db, `lw_public_calendar/${s2Approved.id}`))).data() as PublicCalendarEntry;
    const sync1Final = (await getDoc(doc(cmdDb, `rollcall_leave_sync/WS_${s1Approved.id}`))).data() as RollcallLeaveSyncDoc;
    const sync2Final = (await getDoc(doc(cmdDb, `rollcall_leave_sync/WS_${s2Approved.id}`))).data() as RollcallLeaveSyncDoc;

    expect(s1Final.mode).toBe('STAYBEHIND');
    expect(pub1Final.mode).toBe('STAYBEHIND');
    expect(sync1Final.state).toBe('CANCELLED');
    expect(sync1Final.notice).toMatch(/換班／換假/);

    expect(s2Final.mode).toBe('LEAVE');
    expect(s2Final.startAt).toBe('2027-04-09T12:00:00+08:00');
    expect(s2Final.endAt).toBe('2027-04-12T12:00:00+08:00');
    expect(pub2Final.mode).toBe('LEAVE');
    expect(sync2Final.state).toBe('ACTIVE');
    expect(sync2Final.rollcallStatus).toBe('LEAVE');
  });
});
