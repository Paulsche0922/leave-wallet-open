import { inspectTestOrder } from '../../src/services/testOrderCleanup';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import { submitWeeklyLeaveReport, weeklyScheduleDocData } from '../../src/services/weeklyScheduleService';
import { publicCalendarDocData, rejectWeeklySchedule } from '../../src/services/leaveApprovalService';
import {
  finalApproveLeaveRequest, leaveRequestPrimaryRecordId, passHrLeaveRequest, rejectLeaveRequest, submitLeaveRequestsBatch,
} from '../../src/services/leaveRequestService';
import { returnScheduleToHr, revertLeaveRequest, revertSchedule, voidLeaveRequest, voidSchedule, type OverrideCtx } from '../../src/services/commanderOverrideService';
import { buildCalendarSlotEntry, computeSelectedRangeDays } from '../../src/utils/unitCalendarEngine';
import type { LeaveRecord, Personnel, WeeklyScheduleEntry } from '../../src/types/models';
import type { LeaveRequest } from '../../src/types/phase3Models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const db = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const read = async (path: string) => (await getDoc(doc(db('cmd'), path))).data()!;
const REC = (id: string) => `WSR_${id}_2026_COMFORT`;

async function seedApprovedLeave(): Promise<{ leave: WeeklyScheduleEntry; person: Personnel }> {
  let leave!: WeeklyScheduleEntry; let person!: Personnel;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const fs = ctx.firestore();
    person = (await getDoc(doc(fs, 'lw_personnel/p-m1'))).data() as Personnel;
    const l = buildCalendarSlotEntry({
      person, punishments: [], existingSchedules: [], existingRecords: [], existingRequests: [], mode: 'LEAVE',
      range: computeSelectedRangeDays('2026-12-26', '2026-12-27', false)!, batchLabel: '第一梯', staybehindReason: '',
      submitStatus: 'PENDING_COMMANDER', actorUid: U.hr.uid, today: '2026-12-18',
    }).entry!;
    leave = {
      ...l, scheduledDays: 2, regularHolidayDays: 1, nonRegularDays: 1, status: 'APPROVED', publishedAt: '2026-12-18T10:00:00+08:00',
      allocations: [{ leaveType: 'COMFORT', days: 1, reason: '' }], approvedByUid: U.cmd.uid, approvalMode: 'COMMANDER',
    };
    await setDoc(doc(fs, `lw_weekly_schedules/${leave.id}`), weeklyScheduleDocData(leave, U.cmd.uid));
    await setDoc(doc(fs, `lw_public_calendar/${leave.id}`), publicCalendarDocData(leave, leave.publishedAt!, 'PUBLISHED', U.cmd.uid));
    await setDoc(doc(fs, `lw_leave_records/${REC(leave.id)}`), {
      personId: 'p-m1', year: 2026, leaveType: 'COMFORT', startAt: '2026-12-27T00:00:00+08:00', endAt: '2026-12-27T23:59:59+08:00',
      days: 1, status: 'APPROVED', revision: 1, sourceScheduleId: leave.id, ritualNoticeYear: null, ritualRelation: null,
      ritualTribe: null, ritualName: null, updatedBy: 'seed', updatedAt: serverTimestamp(),
    });
  });
  return { leave, person };
}
const ctxFor = async (person: Personnel, recIds: string[], schedules: WeeklyScheduleEntry[] = []): Promise<OverrideCtx> => ({
  actorUid: U.cmd.uid, person, syncFor: () => null, schedules,
  existingRecords: await Promise.all(recIds.map(async (id) => ({ id, ...(await read(`lw_leave_records/${id}`)) }) as LeaveRecord)),
});

describe('連長最高權限：排表整張作廢／退回上一動', () => {
  it('已核定排表整張作廢 → 扣假退回、行事曆取消；使用者不能再重送；假參不能作廢', async () => {
    const { leave, person } = await seedApprovedLeave();
    await expect(voidSchedule(db('hr'), { ...(await ctxFor(person, [REC(leave.id)])), actorUid: U.hr.uid }, leave, '假參不能作廢')).rejects.toThrow();
    await voidSchedule(db('cmd'), await ctxFor(person, [REC(leave.id)]), leave, '任務需要全員留營');
    const v = await read(`lw_weekly_schedules/${leave.id}`);
    expect(v.status).toBe('REJECTED_BY_HR');
    expect(v.voidedByCommander).toBe(true);
    expect((await read(`lw_leave_records/${REC(leave.id)}`)).status).toBe('CANCELLED');
    expect((await read(`lw_public_calendar/${leave.id}`)).state).toBe('CANCELLED');
    const voided = { ...leave, ...v, id: leave.id } as WeeklyScheduleEntry;
    await assertFails(submitWeeklyLeaveReport(db('m1'), { ...voided, allocations: [{ leaveType: 'COMPENSATORY', days: 1, reason: '' }] }, U.m1.uid, true));
  });

  it('退回上一動：已核定 → 待連長複審（扣假收回）→ 待假參初審；假參不能把已核定退回', async () => {
    const { leave, person } = await seedApprovedLeave();
    await assertFails(updateDoc(doc(db('hr'), `lw_weekly_schedules/${leave.id}`), {
      status: 'PENDING_COMMANDER', approvedByUid: null, approvalMode: null, revision: leave.revision + 1, updatedBy: U.hr.uid, updatedAt: serverTimestamp(),
    }));
    expect(await revertSchedule(db('cmd'), await ctxFor(person, [REC(leave.id)]), leave)).toBe('待連長複審');
    const r1 = { ...leave, ...(await read(`lw_weekly_schedules/${leave.id}`)), id: leave.id } as WeeklyScheduleEntry;
    expect(r1.status).toBe('PENDING_COMMANDER');
    expect((await read(`lw_leave_records/${REC(leave.id)}`)).status).toBe('CANCELLED');
    expect(await revertSchedule(db('cmd'), await ctxFor(person, []), r1)).toBe('待假參初審');
    expect((await read(`lw_weekly_schedules/${leave.id}`)).status).toBe('PENDING_HR');
  });

  it('退回假參重排：已核定 → 假參草稿（附原因、扣假收回、行事曆取消），假參可再呈報', async () => {
    const { leave, person } = await seedApprovedLeave();
    await returnScheduleToHr(db('cmd'), await ctxFor(person, [REC(leave.id)]), leave, '日期排錯，請重排');
    const d = await read(`lw_weekly_schedules/${leave.id}`);
    expect(d.status).toBe('DRAFT');
    expect(d.rejectionReason).toBe('日期排錯，請重排');
    expect((await read(`lw_leave_records/${REC(leave.id)}`)).status).toBe('CANCELLED');
    expect((await read(`lw_public_calendar/${leave.id}`)).state).toBe('CANCELLED');
    const draft = { ...leave, ...d, id: leave.id } as WeeklyScheduleEntry;
    await setDoc(doc(db('hr'), `lw_weekly_schedules/${leave.id}`), weeklyScheduleDocData({
      ...draft, status: 'PENDING_COMMANDER', reviewedByHrUid: U.hr.uid, rejectionReason: null, revision: draft.revision + 1,
    }, U.hr.uid));
    expect((await read(`lw_weekly_schedules/${leave.id}`)).status).toBe('PENDING_COMMANDER');
  });

  it('已核定只有連長能退：假參踢退、改回待回報、直接作廢假單都被擋；連長可以踢退', async () => {
    const { leave, person } = await seedApprovedLeave();
    const recs = (await ctxFor(person, [REC(leave.id)])).existingRecords;
    await assertFails(rejectWeeklySchedule(db('hr'), { entry: leave, reason: '假參想退', actorUid: U.hr.uid, person, existingRecords: [], existingSync: null }));
    await assertFails(setDoc(doc(db('hr'), `lw_weekly_schedules/${leave.id}`), weeklyScheduleDocData({
      ...leave, status: 'PENDING_HR', approvedByUid: null, approvalMode: null, allocations: [{ leaveType: 'COMPENSATORY', days: 1, reason: '' }], revision: leave.revision + 1,
    }, U.hr.uid)));
    await assertFails(updateDoc(doc(db('hr'), `lw_leave_records/${REC(leave.id)}`), { status: 'CANCELLED', revision: 2, updatedBy: U.hr.uid, updatedAt: serverTimestamp() }));
    await rejectWeeklySchedule(db('cmd'), { entry: leave, reason: '連長退回重填', actorUid: U.cmd.uid, person, existingRecords: recs, existingSync: null });
    expect((await read(`lw_weekly_schedules/${leave.id}`)).status).toBe('REJECTED_BY_HR');
  });

  it('假參仍可代填「已核定但逾期未回報假別」的單（無假別 → 送初審）', async () => {
    const { leave } = await seedApprovedLeave();
    const bare = { ...leave, allocations: [] };
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), `lw_weekly_schedules/${leave.id}`), weeklyScheduleDocData(bare, U.cmd.uid)); });
    await assertSucceeds(setDoc(doc(db('hr'), `lw_weekly_schedules/${leave.id}`), weeklyScheduleDocData({
      ...bare, status: 'PENDING_HR', approvedByUid: null, approvalMode: null, proxyFilledByUid: U.hr.uid,
      allocations: [{ leaveType: 'COMFORT', days: 1, reason: '' }], revision: leave.revision + 1,
    }, U.hr.uid)));
  });
});

describe('連長最高權限：請假單整張作廢／退回上一動', () => {
  it('已作廢的請假單與扣假、憑證一併清除', async () => {
    const { req, person } = await approvedRequest();
    const rid = leaveRequestPrimaryRecordId(req.id);
    await voidLeaveRequest(db('cmd'), await ctxFor(person, [rid]), req, '測試');
    const target = { kind: 'R' as const, r: { ...req, ...await read('lw_leave_requests/' + req.id) } };
    const { token } = await inspectTestOrder(db('cmd'), target);
    await inspectTestOrder(db('cmd'), target, token);
    expect(await read('lw_leave_requests/' + req.id)).toBeUndefined();
    expect(await read('lw_leave_records/' + rid)).toBeUndefined();
    expect(await read('lw_public_calendar/LR_' + req.id)).toBeUndefined();
  });

  async function approvedRequest(): Promise<{ req: LeaveRequest; person: Personnel }> {
    const person = (await getDoc(doc(db('cmd'), 'lw_personnel/p-m1'))).data() as Personnel;
    const [id] = await submitLeaveRequestsBatch(db('m1'), [{
      personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
      year: 2026, leaveType: 'COMFORT', startDate: '2026-12-22', endDate: '2026-12-22',
      startAt: '2026-12-21T16:00:00+08:00', endAt: '2026-12-23T07:30:00+08:00', days: 1, fractionalHours: 0,
      reason: '', dutyDeputyId: null, dutyDeputyDisplayName: null,
      cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
      trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null,
      ritualName: null, ritualNoticeYear: null, continuousAwayDays: 1, requiresBattalionApproval: false,
    } as never], U.m1.uid);
    await passHrLeaveRequest(db('hr'), { id, ...(await read(`lw_leave_requests/${id}`)) } as never, { actorUid: U.hr.uid, battalionMemoChecked: false });
    await finalApproveLeaveRequest(db('cmd'), {
      req: { id, ...(await read(`lw_leave_requests/${id}`)) } as never, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
    });
    return { req: { id, ...(await read(`lw_leave_requests/${id}`)) } as LeaveRequest, person };
  }

  it('已核准請假單：假參不能踢退，連長可以', async () => {
    const { req, person } = await approvedRequest();
    await assertFails(rejectLeaveRequest(db('hr'), { req, reason: '假參想退', actorUid: U.hr.uid, person, existingRecords: [], existingSync: null }));
    const rid = leaveRequestPrimaryRecordId(req.id);
    await rejectLeaveRequest(db('cmd'), { req, reason: '連長退回', actorUid: U.cmd.uid, person, existingRecords: (await ctxFor(person, [rid])).existingRecords, existingSync: null });
    expect((await read(`lw_leave_requests/${req.id}`)).status).toBe('REJECTED_BY_HR');
  });

  it('已核准請假單整張作廢 → 假單取消、扣假退回', async () => {
    const { req, person } = await approvedRequest();
    const rid = leaveRequestPrimaryRecordId(req.id);
    await voidLeaveRequest(db('cmd'), await ctxFor(person, [rid]), req, '當週戰備');
    expect((await read(`lw_leave_requests/${req.id}`)).status).toBe('CANCELLED');
    expect((await read(`lw_leave_records/${rid}`)).status).toBe('CANCELLED');
    expect((await read(`lw_public_calendar/LR_${req.id}`)).state).toBe('CANCELLED');
  });

  it('退回上一動：已核准 → 待連長複審 → 待假參初審', async () => {
    const { req, person } = await approvedRequest();
    const rid = leaveRequestPrimaryRecordId(req.id);
    expect(await revertLeaveRequest(db('cmd'), await ctxFor(person, [rid]), req)).toBe('待連長複審');
    expect((await read(`lw_leave_records/${rid}`)).status).toBe('CANCELLED');
    const r1 = { id: req.id, ...(await read(`lw_leave_requests/${req.id}`)) } as LeaveRequest;
    expect(await revertLeaveRequest(db('cmd'), await ctxFor(person, []), r1)).toBe('待假參初審');
    expect((await read(`lw_leave_requests/${req.id}`)).status).toBe('PENDING_HR');
  });
});

it('整筆清除限定連長、同來源及同人，不能單獨刪投影或補登', async () => {
  const { leave } = await seedApprovedLeave();
  const id = leave.id;
  const paths = ['lw_weekly_schedules/' + id, 'lw_public_calendar/' + id, 'rollcall_leave_sync/WS_' + id, 'lw_leave_records/' + REC(id)];
  await env.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), paths[2]), { syncId: 'WS_' + id, walletPersonId: leave.personId });
    await setDoc(doc(ctx.firestore(), 'lw_leave_records/manual'), { personId: leave.personId });
  });
  const target = { kind: 'S' as const, s: leave };
  const preview = await inspectTestOrder(db('cmd'), target);
  expect(preview).toMatchObject({ calendar: true, sync: true, records: 1 });
  for (const path of [...paths, 'lw_leave_records/manual']) await assertFails(deleteDoc(doc(db('cmd'), path)));
  for (const role of ['mgr', 'hr', 'm1']) await expect(inspectTestOrder(db(role), target, preview.token)).rejects.toThrow();
  await expect(inspectTestOrder(db('cmd'), target, 'stale')).rejects.toThrow('變動');
  await inspectTestOrder(db('cmd'), target, preview.token);
  for (const path of paths) expect(await read(path)).toBeUndefined();
  expect(await read('lw_leave_records/manual')).toBeDefined();
});

it('退回假參的草稿及取消的扣假可以清除', async () => {
  const { leave, person } = await seedApprovedLeave();
  await returnScheduleToHr(db('cmd'), await ctxFor(person, [REC(leave.id)]), leave, '測試');
  await assertFails(deleteDoc(doc(db('hr'), 'lw_weekly_schedules/' + leave.id)));
  const target = { kind: 'S' as const, s: { ...leave, ...await read('lw_weekly_schedules/' + leave.id) } };
  const preview = await inspectTestOrder(db('cmd'), target);
  await inspectTestOrder(db('cmd'), target, preview.token);
  expect(await read('lw_leave_records/' + REC(leave.id))).toBeUndefined();
});

it('已退回的測試單即使沒有同步或公開資料也能清除，非連長不能刪', async () => {
  const { leave } = await seedApprovedLeave();
  const s = { ...leave, id: 'returned-only', status: 'REJECTED_BY_HR' as const };
  const path = 'lw_weekly_schedules/' + s.id;
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), path), weeklyScheduleDocData(s, U.cmd.uid)));
  for (const role of ['hr', 'mgr', 'sub', 'm1']) await assertFails(deleteDoc(doc(db(role), path)));
  const target = { kind: 'S' as const, s };
  const { token } = await inspectTestOrder(db('cmd'), target);
  await inspectTestOrder(db('cmd'), target, token);
  expect(await read(path)).toBeUndefined();
  expect(await read('lw_weekly_schedules/' + leave.id)).toBeDefined();
});

it('連長永久刪除單據會同步建立 lw_activity_notices 通知本人（草稿不發）；他人不可讀、非連長不可寫 DELETE、不可改刪', async () => {
  const { leave } = await seedApprovedLeave();
  const target = { kind: 'S' as const, s: leave };
  const preview = await inspectTestOrder(db('cmd'), target);
  await inspectTestOrder(db('cmd'), target, preview.token, U.cmd.uid);

  const ownSnap = await assertSucceeds(getDocs(query(collection(db('m1'), 'lw_activity_notices'), where('personId', '==', U.m1.personId))));
  expect(ownSnap.docs).toHaveLength(1);
  expect(ownSnap.docs[0].data().category).toBe('DELETE');
  expect(ownSnap.docs[0].data().title).toContain('永久刪除');
  const nid = ownSnap.docs[0].id;
  await assertSucceeds(getDoc(doc(db('hr'), 'lw_activity_notices/' + nid)));
  await assertFails(getDoc(doc(db('m2'), 'lw_activity_notices/' + nid)));
  await assertFails(updateDoc(doc(db('cmd'), 'lw_activity_notices/' + nid), { title: 'x' }));
  await assertFails(deleteDoc(doc(db('cmd'), 'lw_activity_notices/' + nid)));
  await assertFails(setDoc(doc(db('hr'), 'lw_activity_notices/fake'), {
    personId: U.m1.personId, personDisplayName: '上兵 測試', category: 'DELETE', title: 'fake', detail: '',
    createdBy: U.hr.uid, updatedBy: U.hr.uid, updatedAt: serverTimestamp(),
  }));

  const draft = { ...leave, id: 'draft-only', status: 'DRAFT' as const };
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), 'lw_weekly_schedules/draft-only'), weeklyScheduleDocData(draft, U.hr.uid)));
  const dp = await inspectTestOrder(db('cmd'), { kind: 'S', s: draft });
  await inspectTestOrder(db('cmd'), { kind: 'S', s: draft }, dp.token, U.cmd.uid);
  const afterDraft = await getDocs(query(collection(db('m1'), 'lw_activity_notices'), where('personId', '==', U.m1.personId)));
  expect(afterDraft.docs).toHaveLength(1);
});
