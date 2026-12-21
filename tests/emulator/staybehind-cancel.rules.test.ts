import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import { returnScheduleToHr } from '../../src/services/commanderOverrideService';
import { weeklyScheduleDocData } from '../../src/services/weeklyScheduleService';
import { finalApproveWeeklySchedule, publicCalendarDocData } from '../../src/services/leaveApprovalService';
import { buildCalendarSlotEntry, computeSelectedRangeDays } from '../../src/utils/unitCalendarEngine';
import type { LeaveRecord, Personnel, WeeklyScheduleEntry } from '../../src/types/models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const cmdDb = () => asUser(env, U.cmd.uid, U.cmd.phone);
const REC = (id: string) => `WSR_${id}_2026_COMFORT`;

/** 已核定排休 12/26～12/27：12/26 例假、12/27 扣慰假 1 日；另一張假參送來之留守單兩天都撞到這張排休 */
async function seedLeaveAndStay() {
  let leave!: WeeklyScheduleEntry; let stay!: WeeklyScheduleEntry; let person!: Personnel;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const fs = ctx.firestore();
    person = (await getDoc(doc(fs, 'lw_personnel/p-m1'))).data() as Personnel;
    const base = (mode: 'LEAVE' | 'STAYBEHIND') => buildCalendarSlotEntry({
      person, punishments: [], existingSchedules: [], existingRecords: [], existingRequests: [], mode,
      range: computeSelectedRangeDays('2026-12-26', '2026-12-27', false)!, batchLabel: mode === 'LEAVE' ? '第一梯' : '留守',
      staybehindReason: mode === 'LEAVE' ? '' : '戰備', submitStatus: 'PENDING_COMMANDER', actorUid: U.hr.uid, today: '2026-12-18',
    }).entry!;
    const l = base('LEAVE');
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
    const s = base('STAYBEHIND');
    stay = {
      ...s, id: `${s.id}_SB`, staybehindDates: [], staybehindDays: 0,
      staybehindConflicts: ['2026-12-26', '2026-12-27'].map((date) => ({ date, sourceKind: 'SCHEDULE' as const, sourceId: leave.id, label: '排休 12/26～12/27' })),
    };
    await setDoc(doc(fs, `lw_weekly_schedules/${stay.id}`), weeklyScheduleDocData(stay, U.hr.uid));
  });
  return { leave, stay, person };
}

async function approve(stay: WeeklyScheduleEntry, leave: WeeklyScheduleEntry, person: Personnel, records: LeaveRecord[],
  decisions: Record<string, 'KEEP_LEAVE' | 'CONVERT_TO_STAY'>) {
  return finalApproveWeeklySchedule(cmdDb(), {
    entry: stay, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false, person,
    existingRecords: records, existingPunishments: [], existingSync: null, staybehindDecisions: decisions,
    sourceSchedules: [leave], syncFor: () => null,
  });
}
const read = async (path: string) => (await getDoc(doc(cmdDb(), path))).data()!;

describe('連長把排休日改為留守：扣假退回存摺', () => {
  it('改掉扣假那天 → 慰假假單作廢退回；改判保留 → 恢復', async () => {
    const { leave, stay, person } = await seedLeaveAndStay();
    const rec = { id: REC(leave.id), ...(await read(`lw_leave_records/${REC(leave.id)}`)) } as LeaveRecord;
    await approve(stay, leave, person, [rec], { '2026-12-26': 'KEEP_LEAVE', '2026-12-27': 'CONVERT_TO_STAY' });
    const l1 = await read(`lw_weekly_schedules/${leave.id}`);
    expect(l1.staybehindCancelledDates).toEqual({ '2026-12-27': stay.id });
    expect(l1.status).toBe('APPROVED');
    expect((await read(`lw_leave_records/${REC(leave.id)}`)).status).toBe('CANCELLED');
    expect((await read(`lw_public_calendar/${leave.id}`)).state).toBe('PUBLISHED');

    // 連長改判保留休假 → 被取消日期清除、慰假假單恢復
    const leave1 = { ...leave, ...l1, id: leave.id } as WeeklyScheduleEntry;
    const stay1 = { ...stay, ...(await read(`lw_weekly_schedules/${stay.id}`)), id: stay.id } as WeeklyScheduleEntry;
    const rec1 = { id: REC(leave.id), ...(await read(`lw_leave_records/${REC(leave.id)}`)) } as LeaveRecord;
    await approve(stay1, leave1, person, [rec1], { '2026-12-26': 'KEEP_LEAVE', '2026-12-27': 'KEEP_LEAVE' });
    expect((await read(`lw_weekly_schedules/${leave.id}`)).staybehindCancelledDates).toBeUndefined();
    const back = await read(`lw_leave_records/${REC(leave.id)}`);
    expect(back.status).toBe('APPROVED');
    expect(back.days).toBe(1);
  });

  it('整段都改為留守 → 公開行事曆標示取消', async () => {
    const { leave, stay, person } = await seedLeaveAndStay();
    const rec = { id: REC(leave.id), ...(await read(`lw_leave_records/${REC(leave.id)}`)) } as LeaveRecord;
    await approve(stay, leave, person, [rec], { '2026-12-26': 'CONVERT_TO_STAY', '2026-12-27': 'CONVERT_TO_STAY' });
    expect((await read(`lw_public_calendar/${leave.id}`)).state).toBe('CANCELLED');
    expect((await read(`lw_leave_records/${REC(leave.id)}`)).status).toBe('CANCELLED');
  });

  it('只有連長能寫入被取消日期（假參、管理者皆拒絕）', async () => {
    const { leave } = await seedLeaveAndStay();
    const patch = (uid: string) => ({ staybehindCancelledDates: { '2026-12-27': 'x' }, revision: leave.revision + 1, updatedBy: uid, updatedAt: serverTimestamp() });
    await assertFails(updateDoc(doc(asUser(env, U.hr.uid, U.hr.phone), `lw_weekly_schedules/${leave.id}`), patch(U.hr.uid)));
    await assertFails(updateDoc(doc(asUser(env, U.mgr.uid, U.mgr.phone), `lw_weekly_schedules/${leave.id}`), patch(U.mgr.uid)));
    await assertSucceeds(updateDoc(doc(cmdDb(), `lw_weekly_schedules/${leave.id}`), patch(U.cmd.uid)));
  });
});

it.each(['APPROVED', 'REJECTED_BY_HR'] as const)('12/25 留守退回假參保留原排休狀態 %s', async status => {
  const { leave, stay, person } = await seedLeaveAndStay();
  const source: WeeklyScheduleEntry = {
    ...leave, status, id: 'CAL_LEAVE_dec24', leaveStartDate: '2026-12-24', leaveEndDate: '2026-12-29',
    startAt: '2026-12-23T16:00:00+08:00', endAt: '2026-12-30T07:30:00+08:00',
    scheduledDays: 6, regularHolidayDays: 3, nonRegularDays: 3,
    allocations: [{leaveType: 'COMPENSATORY', days: 2, reason: '自動填'}, {leaveType:'ADVANCE', days:1, reason:'自動填'}],
    staybehindCancelledDates: { '2026-12-25': 'CAL_SB_dec25' },
  };
  const sb: WeeklyScheduleEntry = {
    ...stay, id: 'CAL_SB_dec25', status: 'APPROVED', publishedAt: leave.publishedAt, approvedByUid: U.cmd.uid, approvalMode: 'COMMANDER',
    staybehindDays: 1, staybehindDates: ['2026-12-25'],
    staybehindConflicts: [{ date: '2026-12-25', sourceKind: 'SCHEDULE', sourceId: source.id, label: '原排休' }],
    staybehindConflictDecisions: { '2026-12-25': 'CONVERT_TO_STAY' },
  };
  await env.withSecurityRulesDisabled(async ctx => {
    for (const e of [source,sb]) {
      await setDoc(doc(ctx.firestore(), 'lw_weekly_schedules/'+e.id), weeklyScheduleDocData(e,U.cmd.uid));
      await setDoc(doc(ctx.firestore(), 'lw_public_calendar/'+e.id), publicCalendarDocData(e,e.publishedAt!,e.status === 'APPROVED' ? 'PUBLISHED' : 'CANCELLED',U.cmd.uid));
    }
  });
  const ctx = { actorUid: U.cmd.uid, person, existingRecords: [], schedules: [source,sb], syncFor: () => null };
  for (const actor of [U.hr, U.mgr]) {
    await assertFails(returnScheduleToHr(asUser(env, actor.uid, actor.phone), { ...ctx, actorUid: actor.uid }, sb, '越權測試'));
  }
  await returnScheduleToHr(cmdDb(),ctx,sb,'測試');
  expect((await read('lw_weekly_schedules/'+sb.id)).status).toBe('DRAFT');
  expect((await read('lw_public_calendar/'+sb.id)).state).toBe('CANCELLED');
  expect((await read('lw_weekly_schedules/'+source.id)).staybehindCancelledDates).toBeUndefined();
  expect((await read('lw_weekly_schedules/'+source.id)).status).toBe(status);
  if (status === 'REJECTED_BY_HR') {
    expect((await read('lw_public_calendar/'+source.id)).state).toBe('CANCELLED');
    expect((await getDoc(doc(cmdDb(), 'lw_leave_records/WSR_'+source.id+'_2026_ADVANCE'))).exists()).toBe(false);
    return;
  }
  expect((await read('lw_public_calendar/'+source.id)).state).toBe('PUBLISHED');
  for (const a of source.allocations) expect((await read('lw_leave_records/WSR_'+source.id+'_2026_'+a.leaveType)).days).toBe(a.days);
});
