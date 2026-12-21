import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { asUser, makeEnv, personSeed, profile, seedBase, seedDoc, U } from './helpers';
import { saveWeeklySchedulesBatch } from '../../src/services/weeklyScheduleService';
import { finalApproveWeeklySchedule } from '../../src/services/leaveApprovalService';
import { voidSchedule } from '../../src/services/commanderOverrideService';
import { finalApproveLeaveRequest, passHrLeaveRequest, submitLeaveRequest } from '../../src/services/leaveRequestService';
import { verifyRequest, verifyWalletFromServer } from '../../src/services/walletVerifyService';
import { deleteTestOrders } from '../../src/services/testOrderCleanup';
import { buildWeeklyScheduleDraft } from '../../src/utils/weeklyScheduleEngine';
import type { LeaveRequest, Personnel, WeeklyScheduleEntry } from '../../src/types/models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  await seedDoc(env, 'lw_personnel/p-m1', {
    ...personSeed(U.m1, U.m1.uid), rollcallPersonId: 'rc-m1',
    submittedProfile: profile('王小明', { residenceZone: 'LOCAL_COUNTY' }), approvedProfile: profile('王小明', { residenceZone: 'LOCAL_COUNTY' }),
    createdAt: new Date(), updatedAt: new Date(),
  });
  await seedDoc(env, 'lw_opening_balances/p-m1_2027', {
    personId: 'p-m1', year: 2027, comfortQuota: 0, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 },
    carryInSource: 'CARRYOVER_CONFIRMED', status: 'APPROVED', updatedBy: 'seed', updatedAt: new Date(),
  });
});
const userDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

describe('存摺最後核對：畫面快取過期也擋得住', () => {
  it('使用者填補假 2 日時，連長刪掉換來補假的留守 -> 伺服器重算補假 0，超過的自動改記預假（不擋）', async () => {
    const cmdDb = userDb('cmd');
    const pM1 = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const { entry: d } = buildWeeklyScheduleDraft({
      weekStart: '2027-04-05', person: pM1, punishments: [], mode: 'STAYBEHIND',
      leaveStartDate: '', leaveEndDate: '', scheduledDays: 0, regularHolidayDays: 0, staybehindDays: 2,
      staybehindReason: '戰備留守', today: '2027-04-01',
    });
    const stay: WeeklyScheduleEntry = { ...d!, staybehindDates: ['2027-04-10', '2027-04-11'] };
    await saveWeeklySchedulesBatch(userDb('hr'), [stay], U.hr.uid);
    const saved = { id: stay.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${stay.id}`))).data() } as WeeklyScheduleEntry;
    await finalApproveWeeklySchedule(cmdDb, {
      entry: saved, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: true, directOverride: true,
      person: pM1, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: '2027-04-02T09:00:00+08:00',
    });

    const target = { person: pM1, year: 2027, allocations: [{ leaveType: 'COMPENSATORY' as const, days: 2 }], excludeScheduleId: 'X' };
    expect(await verifyWalletFromServer(userDb('m1'), target)).toBeNull();

    const approved = { id: stay.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${stay.id}`))).data() } as WeeklyScheduleEntry;
    await voidSchedule(cmdDb, { actorUid: U.cmd.uid, person: pM1, existingRecords: [], syncFor: () => null, schedules: [] }, approved, '留守取消');

    expect(await verifyWalletFromServer(userDb('m1'), target)).toBeNull();
    expect(await verifyWalletFromServer(userDb('hr'), target)).toBeNull();
    expect(await verifyWalletFromServer(userDb('m1'), { ...target, allocations: [{ leaveType: 'ADVANCE', days: 2 }] })).toBeNull();
  });
});

it('12/11～15 榮譽假 3 日：無核給禁止送單與直批；有核給就能准，超過的改記預假', async () => {
  const cmd = userDb('cmd');
  const person = (await getDoc(doc(cmd, 'lw_personnel/p-m1'))).data() as Personnel;
  const draft = {
      personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
      year: 2026, leaveType: 'HONOR', startDate: '2026-12-11', endDate: '2026-12-15',
      startAt: '2026-12-10T16:00:00+08:00', endAt: '2026-12-16T07:30:00+08:00', days: 3, fractionalHours: 0,
      reason: '接送', dutyDeputyId: null, dutyDeputyDisplayName: null,
      cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
      trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null,
      ritualName: null, ritualNoticeYear: null, continuousAwayDays: 1, requiresBattalionApproval: false,

  } as const;
  const grant = (honor: number, status = 'APPROVED') => seedDoc(env, 'lw_opening_balances/p-m1_2026', {
    personId: 'p-m1', year: 2026, comfortQuota: 0, carryIn: { compensatory: 0, honor, advanceDebt: 0 },
    carryInSource: null, status, updatedBy: 'seed', updatedAt: new Date(),
  });
  const submit = () => submitLeaveRequest(userDb('m1'), draft, U.m1.uid);
  await assertFails(submit());
  await grant(3, 'PENDING');
  await assertFails(submit());
  await grant(3);
  const id = await submit();
  const ref = doc(cmd, 'lw_leave_requests/'+id);
  const req = { id, ...(await getDoc(ref)).data() } as LeaveRequest;
  const direct = () => finalApproveLeaveRequest(cmd, {
    req, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false, directOverride: true,
    person, existingRecords: [], existingPunishments: [], existingSync: null,
  });
  await assertFails(updateDoc(ref, {
    days: 1, status: 'PENDING_COMMANDER', reviewedByHrUid: U.cmd.uid, revision: 2, updatedBy: U.cmd.uid, updatedAt: serverTimestamp(),
  }));
  await grant(0);
  await assertFails(passHrLeaveRequest(userDb('hr'), req, {actorUid: U.hr.uid, battalionMemoChecked: false}));
  await assertFails(direct());
  expect((await getDoc(ref)).data()?.status).toBe('PENDING_HR');
  expect((await getDoc(doc(cmd, 'lw_leave_records/LRR_'+id))).exists()).toBe(false);
  await grant(2);
  await verifyRequest(cmd, req, person);
  await direct();
  expect((await getDoc(ref)).data()?.status).toBe('APPROVED');
  expect(await verifyWalletFromServer(cmd, {person, year: 2026, allocations: [{leaveType: 'HONOR',days: 0.5}]})).toBeNull();
});

it('男性不能請產假／生理假：送單被規則擋、存摺核對擋；改成女性才可送；陪產假限男性', async () => {
  const cmd = userDb('cmd');
  const draft = {
    personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
    year: 2026, leaveType: 'MATERNITY', startDate: '2026-12-03', endDate: '2026-12-17',
    startAt: '2026-12-02T16:00:00+08:00', endAt: '2026-12-18T07:30:00+08:00', days: 11, fractionalHours: 0,
    reason: '產假', dutyDeputyId: null, dutyDeputyDisplayName: null,
    cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
    trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null,
    ritualName: null, ritualNoticeYear: null, continuousAwayDays: 1, requiresBattalionApproval: false,
  } as const;
  await assertFails(submitLeaveRequest(userDb('m1'), draft, U.m1.uid));
  await assertFails(submitLeaveRequest(userDb('m1'), { ...draft, leaveType: 'MENSTRUAL', days: 1 }, U.m1.uid));
  const male = (await getDoc(doc(cmd, 'lw_personnel/p-m1'))).data() as Personnel;
  expect(await verifyWalletFromServer(cmd, { person: male, year: 2026, allocations: [{ leaveType: 'MATERNITY', days: 1 }] })).toMatch(/產假限女性/);
  await submitLeaveRequest(userDb('m1'), { ...draft, leaveType: 'PATERNITY', days: 1, startDate: '2026-12-21', endDate: '2026-12-21',
    startAt: '2026-12-20T16:00:00+08:00', endAt: '2026-12-22T07:30:00+08:00' }, U.m1.uid);

  await seedDoc(env, 'lw_personnel/p-m1', {
    ...personSeed(U.m1, U.m1.uid), rollcallPersonId: 'rc-m1',
    submittedProfile: profile('王小美', { gender: 'FEMALE' }), approvedProfile: profile('王小美', { gender: 'FEMALE' }),
    createdAt: new Date(), updatedAt: new Date(),
  });
  await submitLeaveRequest(userDb('m1'), { ...draft, startDate: '2026-12-01', endDate: '2026-12-01',
    startAt: '2026-11-30T16:00:00+08:00', endAt: '2026-12-02T07:30:00+08:00', days: 1 }, U.m1.uid);
  await assertFails(submitLeaveRequest(userDb('m1'), { ...draft, leaveType: 'PATERNITY', days: 1 }, U.m1.uid));
});

it('連長整批永久刪除：兩張請假單一次刪掉（原單消失），假參不能刪', async () => {
  const base = {
    personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
    year: 2026, leaveType: 'COMFORT', startDate: '2026-12-22', endDate: '2026-12-22',
    startAt: '2026-12-22T07:30:00+08:00', endAt: '2026-12-22T08:00:00+08:00', days: 0, fractionalHours: 0.5,
    reason: '接小孩', dutyDeputyId: null, dutyDeputyDisplayName: null,
    cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
    trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null,
    ritualName: null, ritualNoticeYear: null, continuousAwayDays: 1, requiresBattalionApproval: false,
  } as const;
  const id1 = await submitLeaveRequest(userDb('m1'), base, U.m1.uid);
  const id2 = await submitLeaveRequest(userDb('m1'), { ...base, startDate: '2026-12-23', endDate: '2026-12-23',
    startAt: '2026-12-23T07:30:00+08:00', endAt: '2026-12-23T08:00:00+08:00' }, U.m1.uid);
  const cmd = userDb('cmd');
  const load = async (id: string) => ({ id, ...(await getDoc(doc(cmd, 'lw_leave_requests/' + id))).data() }) as LeaveRequest;
  const targets = [{ kind: 'R' as const, r: await load(id1) }, { kind: 'R' as const, r: await load(id2) }];
  const hrRes = await deleteTestOrders(userDb('hr'), targets);
  expect(hrRes.ok).toBe(0);
  const res = await deleteTestOrders(cmd, targets);
  expect(res).toEqual({ ok: 2, failed: [] });
  expect((await getDoc(doc(cmd, 'lw_leave_requests/' + id1))).exists()).toBe(false);
  expect((await getDoc(doc(cmd, 'lw_leave_requests/' + id2))).exists()).toBe(false);
});
