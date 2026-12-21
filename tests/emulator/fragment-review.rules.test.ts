import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import { reviewFragments } from '../../src/services/fragmentReviewService';
import { cancelOwnLeaveRequest, submitLeaveRequestsBatch } from '../../src/services/leaveRequestService';
import type { LeaveRequest, Personnel } from '../../src/types/models';
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const db = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const read = async (path: string) => (await getDoc(doc(db('cmd'), path))).data()!;

async function setup() {
  const person = (await read('lw_personnel/p-m1')) as Personnel;
  const ids = await submitLeaveRequestsBatch(db('m1'), ['2026-12-18','2026-12-21','2026-12-23'].map(date => ({
      personId: 'p-m1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
      year: 2026, leaveType: 'COMFORT', startDate: date, endDate: date,
      startAt: date+'T07:30:00+08:00', endAt: date+'T08:00:00+08:00', days: 0, fractionalHours: 0.5,
      reason: '接送', dutyDeputyId: null, dutyDeputyDisplayName: null,
      cancelEarlyLeaveApplied: false, confinementUnexecutedWarning: false, punishmentOffset: null,
      trainingEndDate: null, eatenHolidayDays: 0, ritualRelation: null, ritualTribe: null,
      ritualName: null, ritualNoticeYear: null, continuousAwayDays: 1, requiresBattalionApproval: false,

  } as const)), U.m1.uid);
  const load = () => Promise.all(ids.map(async id => ({ id, ...await read('lw_leave_requests/'+id) } as LeaveRequest)));
  const ctx = { person, records: [], commanderDelegating: false, syncFor: () => null };
  return { load, hr: { ...ctx, actor: { role:'hr', uid:U.hr.uid } }, cmd: { ...ctx, actor: { role:'commander', uid:U.cmd.uid } } } as const;
}

it('整組初審複審並防止重複核准', async () => {
  const { load, hr, cmd } = await setup();
  await reviewFragments(db('hr'), await load(), hr, 'pass');
  const pending = await load();
  expect(pending.every(r => r.status === 'PENDING_COMMANDER')).toBe(true);
  await expect(reviewFragments(db('hr'), pending, hr, 'approve')).rejects.toThrow();
  await reviewFragments(db('cmd'), pending, cmd, 'approve');
  await expect(reviewFragments(db('cmd'), pending, cmd, 'approve')).rejects.toThrow();
  for (const r of await load()) {
    expect(r.approvalMode).toBe('COMMANDER');
    expect((await read('lw_leave_records/LRR_'+r.id)).fractionalHours).toBe(0.5);
  }
});
it('撤回時整組不寫入，其餘可直批或退回', async () => {
  const { load, hr, cmd } = await setup();
  const rows = await load();
  await cancelOwnLeaveRequest(db('m1'), rows[1], U.m1.uid);
  await expect(reviewFragments(db('cmd'), rows, cmd, 'approve')).rejects.toThrow();
  expect((await load()).map(r => r.status)).toEqual(['PENDING_HR','CANCELLED','PENDING_HR']);
  await reviewFragments(db('cmd'), [rows[0]], cmd, 'approve');
  await reviewFragments(db('hr'), [rows[2]], hr, 'reject', '請補正');
  const after = await load();
  expect(after[0].approvalMode).toBe('COMMANDER_DIRECT_OVERRIDE');
  expect(after[2].rejectionReason).toBe('請補正');
});
