import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { asUser, makeEnv, personSeed, seedBase, seedDoc, U } from './helpers';
import { buildWeeklyScheduleDraft, validateAndApplyLeaveReport } from '../../src/utils/weeklyScheduleEngine';
import { saveWeeklySchedulesBatch, submitWeeklyLeaveReport } from '../../src/services/weeklyScheduleService';
import {
  finalApproveWeeklySchedule, passInitialReview, rejectWeeklySchedule, scheduleSyncId,
} from '../../src/services/leaveApprovalService';
import { setCommanderDelegating } from '../../src/services/adminService';
import type { Personnel, Punishment, WeeklyScheduleEntry } from '../../src/types/models';
import type { RollcallLeaveSyncDoc } from '../../src/services/rollcallSyncContract';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  await seedDoc(env, 'lw_personnel/p-m1', {
    ...personSeed(U.m1, U.m1.uid),
    rollcallPersonId: 'rc-mem-005',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await seedDoc(env, 'lw_punishments/cel-m1', {
    personId: 'p-m1', type: 'CANCEL_EARLY_LEAVE', status: 'ACTIVE', reason: '內務檢查不合格',
    startDate: '2026-12-10', days: null, endDate: null, count: 2, remainingCount: 2, executedDays: 0,
    liftReason: null, issuedBy: 'u-cmd', issuedAt: new Date(), liftedBy: null, liftedAt: null,
  });
});

const userDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

describe('Phase 2：假參排週表 → 弟兄回報 → 初審剔退 → 管理者代理複審／連長越級直批 → 點名簿同步', () => {
  it('完整簽核與點名簿單向同步：待審不推、代理未開被拒、代理開啟准假同步、退回更新 CANCELLED 提示', async () => {
    const hrDb = userDb('hr');
    const subDb = userDb('sub');
    const mgrDb = userDb('mgr');
    const cmdDb = userDb('cmd');
    const m1Db = userDb('m1');

    const pSnap = await getDoc(doc(hrDb, 'lw_personnel/p-m1'));
    const person = pSnap.data() as Personnel;
    const punSnap = await getDoc(doc(hrDb, 'lw_punishments/cel-m1'));
    const pun = { id: punSnap.id, ...punSnap.data() } as Punishment;

    // 排表人留名：假參姓名以公開名冊為準
    await seedDoc(env, 'lw_public_roster/p-hr', { personId: 'p-hr', personDisplayName: '中士 陳假參', department: '連部', rankTier: 'NCO', employmentStatus: 'ACTIVE', isApproved: true });
    // 1. 假參排週表（含 2 日例假 + 1 日非例假，受取消提早假自動改 08:00 放）
    const { entry } = buildWeeklyScheduleDraft({
      weekStart: '2026-12-14', person, punishments: [pun], mode: 'LEAVE',
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-21', scheduledDays: 3,
      regularHolidayDays: 2, staybehindDays: 0, staybehindReason: '', today: '2026-12-17',
    });
    const rep = await saveWeeklySchedulesBatch(hrDb, [entry!], U.hr.uid);
    expect(rep.failureCount).toBe(0);
    expect((await getDoc(doc(cmdDb, `lw_schedule_authors/${entry!.id}`))).data()?.name).toBe('中士 陳假參');
    // 不可冒名、一般人讀不到
    await assertFails(setDoc(doc(hrDb, `lw_schedule_authors/${entry!.id}`), { uid: U.hr.uid, name: '上尉 林連長', at: serverTimestamp() }));
    await assertFails(setDoc(doc(hrDb, `lw_schedule_authors/${entry!.id}`), { uid: U.cmd.uid, name: '中士 陳假參', at: serverTimestamp() }));
    await assertFails(getDoc(doc(m1Db, `lw_schedule_authors/${entry!.id}`)));

    // 2. 弟兄本人不可竄改排休總天數或自行核准
    await assertFails(updateDoc(doc(m1Db, `lw_weekly_schedules/${entry!.id}`), { scheduledDays: 5 }));
    await assertFails(updateDoc(doc(m1Db, `lw_weekly_schedules/${entry!.id}`), { status: 'APPROVED' }));

    // 3. 弟兄回報核銷慰假 1 日＋扣補假 0.5 日恢復提早假
    const { updated } = validateAndApplyLeaveReport({
      entry: entry!, person, allocations: [{ leaveType: 'COMFORT', days: 1, reason: '' }],
      restoreEarlyLeave: { leaveType: 'COMPENSATORY', days: 0.5, reason: '' },
      wallet: null, lockAdvanceLeave: false,
    });
    await assertSucceeds(submitWeeklyLeaveReport(m1Db, updated!, U.m1.uid, true));

    // 待審階段點名簿同步集合尚無資料
    const syncId = scheduleSyncId(entry!.id);
    expect((await getDoc(doc(cmdDb, `rollcall_leave_sync/${syncId}`))).exists()).toBe(false);

    // 4. 副管理者（士官長）一鍵剔退（必填理由）
    const afterReport = { id: entry!.id, ...(await getDoc(doc(subDb, `lw_weekly_schedules/${entry!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(rejectWeeklySchedule(subDb, {
      entry: afterReport, reason: '請確認假別順序', actorUid: U.sub.uid, person,
    }));
    const rejected = (await getDoc(doc(m1Db, `lw_weekly_schedules/${entry!.id}`))).data() as WeeklyScheduleEntry;
    expect(rejected.status).toBe('REJECTED_BY_HR');
    expect(rejected.rejectionReason).toBe('請確認假別順序');

    // 5. 弟兄補正重送 → 假參初審通過（送複審）
    await assertSucceeds(submitWeeklyLeaveReport(m1Db, { ...updated!, revision: rejected.revision }, U.m1.uid, true));
    const reSubmitted = { id: entry!.id, ...(await getDoc(doc(hrDb, `lw_weekly_schedules/${entry!.id}`))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(passInitialReview(hrDb, reSubmitted, U.hr.uid));

    // 6. 假參與副管理者無最終准假權；連長未開啟代理複審時，管理者亦不可複審准假
    const pendingCmd = { id: entry!.id, ...(await getDoc(doc(hrDb, `lw_weekly_schedules/${entry!.id}`))).data() } as WeeklyScheduleEntry;
    await assertFails(updateDoc(doc(hrDb, `lw_weekly_schedules/${entry!.id}`), { status: 'APPROVED', approvedByUid: U.hr.uid, approvalMode: 'DELEGATE_MANAGER', updatedBy: U.hr.uid }));
    await assertFails(finalApproveWeeklySchedule(mgrDb, {
      entry: pendingCmd, actor: { uid: U.mgr.uid, role: 'manager' }, commanderDelegating: true,
      person, existingRecords: [], existingPunishments: [pun], existingSync: null,
      nowIso: '2026-12-17T10:00:00+08:00',
    }));

    // 7. 連長開啟管理者代理複審 → 管理者代理複審成功，產生正式假單、折抵 1 次取消提早假、並寫入點名簿同步集合
    await assertSucceeds(setCommanderDelegating(cmdDb, U.cmd.uid, true));
    const approveRes = await finalApproveWeeklySchedule(mgrDb, {
      entry: pendingCmd, actor: { uid: U.mgr.uid, role: 'manager' }, commanderDelegating: true,
      person, existingRecords: [], existingPunishments: [pun], existingSync: null,
      nowIso: '2026-12-17T10:00:00+08:00',
    });
    expect(approveRes.approvalMode).toBe('DELEGATE_MANAGER');
    expect(approveRes.synced).toBe(true);

    const syncSnap = await getDoc(doc(cmdDb, `rollcall_leave_sync/${syncId}`));
    expect(syncSnap.exists()).toBe(true);
    const syncData = syncSnap.data() as RollcallLeaveSyncDoc;
    expect(syncData).toMatchObject({
      schemaVersion: 1, syncId, rollcallPersonId: 'rc-mem-005', walletPersonId: 'p-m1',
      rollcallStatus: 'LEAVE', state: 'ACTIVE', revision: 1, advisoryOnly: true,
      startAt: '2026-12-18T15:00:00+08:00',
    });

    const punAfter = (await getDoc(doc(cmdDb, 'lw_punishments/cel-m1'))).data()!;
    expect(punAfter.remainingCount).toBe(1);

    // 8. 已核准假單若被連長退回重審 → 點名簿同步更新為 CANCELLED、revision+1 並附人工確認提示
    const approvedSched = { id: entry!.id, ...(await getDoc(doc(hrDb, `lw_weekly_schedules/${entry!.id}`))).data() } as WeeklyScheduleEntry;
    expect((await getDoc(doc(cmdDb, `lw_schedule_authors/${entry!.id}`))).data()?.name).toBe('中士 陳假參'); // 連長核定後排表人不變
    const recComfortId = `WSR_${entry!.id}_2026_COMFORT`;
    const recCompId = `WSR_${entry!.id}_2026_COMPENSATORY`;
    const recComfort = (await getDoc(doc(hrDb, `lw_leave_records/${recComfortId}`))).data() as never;
    const recComp = (await getDoc(doc(hrDb, `lw_leave_records/${recCompId}`))).data() as never;
    // 已核定的單只有連長能退：假參被擋
    await assertFails(rejectWeeklySchedule(hrDb, {
      entry: approvedSched, reason: '任務異動退回調整', actorUid: U.hr.uid, person, existingRecords: [], existingSync: null,
    }));
    await assertSucceeds(rejectWeeklySchedule(cmdDb, {
      entry: approvedSched, reason: '任務異動退回調整', actorUid: U.cmd.uid, person,
      existingRecords: [
        { id: recComfortId, ...(recComfort as object) } as never,
        { id: recCompId, ...(recComp as object) } as never,
      ],
      existingSync: syncData,
      nowIso: '2026-12-17T12:00:00+08:00',
    }));
    const syncCancelled = (await getDoc(doc(cmdDb, `rollcall_leave_sync/${syncId}`))).data() as RollcallLeaveSyncDoc;
    expect(syncCancelled.state).toBe('CANCELLED');
    expect(syncCancelled.revision).toBe(2);
    expect(syncCancelled.notice).toMatch(/人工確認點名/);
  });

  it('⚡連長越級直批：免待假參初審直接核准 PENDING_HR 單據（管理者不可越級直批）', async () => {
    const hrDb = userDb('hr');
    const mgrDb = userDb('mgr');
    const cmdDb = userDb('cmd');
    await setCommanderDelegating(cmdDb, U.cmd.uid, true);

    const person = (await getDoc(doc(hrDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const { entry } = buildWeeklyScheduleDraft({
      weekStart: '2026-12-21', person, punishments: [], mode: 'LEAVE',
      leaveStartDate: '2026-12-24', leaveEndDate: '2026-12-27', scheduledDays: 4,
      regularHolidayDays: 3, staybehindDays: 0, staybehindReason: '', today: '2026-12-17',
    });
    // 只排週末＝本來就放，不能排；含平日 12/24 一日並已核銷慰假
    await saveWeeklySchedulesBatch(hrDb, [{ ...entry!, status: 'PENDING_HR', allocations: [{ leaveType: 'COMFORT', days: 1, reason: '' }] }], U.hr.uid);
    const saved = { id: entry!.id, ...(await getDoc(doc(hrDb, `lw_weekly_schedules/${entry!.id}`))).data() } as WeeklyScheduleEntry;
    expect(saved.status).toBe('PENDING_HR');

    // 管理者即使在代理模式下，也不可跳過初審直接核准 PENDING_HR
    await expect(finalApproveWeeklySchedule(mgrDb, {
      entry: saved, actor: { uid: U.mgr.uid, role: 'manager' }, commanderDelegating: true, directOverride: true,
      person, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: '2026-12-17T10:00:00+08:00',
    })).rejects.toThrow(/越級直批僅限連長/);

    // 連長可一鍵越級直批並同步至 rollcall_leave_sync
    const res = await finalApproveWeeklySchedule(cmdDb, {
      entry: saved, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: true, directOverride: true,
      person, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: '2026-12-17T10:00:00+08:00',
    });
    expect(res.approvalMode).toBe('COMMANDER_DIRECT_OVERRIDE');
    expect(res.synced).toBe(true);
  });

  it('跨年排假核准：按實際休假日期自動拆分為 2026 與 2027 兩筆正式假單（不整筆算在起假首日）', async () => {
    const hrDb = userDb('hr');
    const cmdDb = userDb('cmd');
    const m1Db = userDb('m1');
    const person = (await getDoc(doc(hrDb, 'lw_personnel/p-m1'))).data() as Personnel;

    // 2026-12-31(四) ～ 2027-01-03(日) 共 4 日：週末例假 2 日（01/02、01/03），非例假 2 日（12/31、01/01）核銷慰假
    const { entry } = buildWeeklyScheduleDraft({
      weekStart: '2026-12-28', person, punishments: [], mode: 'LEAVE',
      leaveStartDate: '2026-12-31', leaveEndDate: '2027-01-03', scheduledDays: 4,
      regularHolidayDays: 2, staybehindDays: 0, staybehindReason: '', today: '2026-12-17',
    });
    await saveWeeklySchedulesBatch(hrDb, [entry!], U.hr.uid);
    const { updated } = validateAndApplyLeaveReport({
      entry: entry!, person, allocations: [{ leaveType: 'COMFORT', days: 2, reason: '' }],
      restoreEarlyLeave: null, wallet: null, lockAdvanceLeave: false,
    });
    await submitWeeklyLeaveReport(m1Db, updated!, U.m1.uid, true);
    const saved = { id: entry!.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${entry!.id}`))).data() } as WeeklyScheduleEntry;
    await finalApproveWeeklySchedule(cmdDb, {
      entry: saved, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false, directOverride: true,
      person, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: '2026-12-17T10:00:00+08:00',
    });

    const r2026 = (await getDoc(doc(cmdDb, `lw_leave_records/WSR_${entry!.id}_2026_COMFORT`))).data()!;
    const r2027 = (await getDoc(doc(cmdDb, `lw_leave_records/WSR_${entry!.id}_2027_COMFORT`))).data()!;
    expect(r2026).toMatchObject({ year: 2026, leaveType: 'COMFORT', days: 1, status: 'APPROVED' });
    expect(r2027).toMatchObject({ year: 2027, leaveType: 'COMFORT', days: 1, status: 'APPROVED' });
  });
});
