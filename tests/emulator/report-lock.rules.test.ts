import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import { submitWeeklyLeaveReport, weeklyScheduleDocData } from '../../src/services/weeklyScheduleService';
import { buildCalendarSlotEntry, computeSelectedRangeDays } from '../../src/utils/unitCalendarEngine';
import type { Personnel, WeeklyScheduleEntry } from '../../src/types/models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const seed = async (patch: Partial<WeeklyScheduleEntry>): Promise<WeeklyScheduleEntry> => {
  let entry!: WeeklyScheduleEntry;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const person = (await getDoc(doc(ctx.firestore(), 'lw_personnel/p-m1'))).data() as Personnel;
    const range = computeSelectedRangeDays('2026-12-24', '2026-12-27', false)!;
    const e = buildCalendarSlotEntry({
      person, punishments: [], existingSchedules: [], existingRecords: [], existingRequests: [], mode: 'LEAVE', range,
      batchLabel: '區塊一', staybehindReason: '', submitStatus: 'DRAFT', actorUid: U.hr.uid, today: '2026-12-18',
    }).entry!;
    entry = { ...e, ...patch };
    await setDoc(doc(ctx.firestore(), `lw_weekly_schedules/${entry.id}`), weeklyScheduleDocData(entry, U.hr.uid));
  });
  return entry;
};
const report = (e: WeeklyScheduleEntry) => submitWeeklyLeaveReport(asUser(env, U.m1.uid, U.m1.phone),
  { ...e, allocations: [{ leaveType: 'COMPENSATORY', days: 1, reason: '' }] }, U.m1.uid, true);

describe('本人回報假別：送審後鎖定，被剔退才可重送', () => {
  it('已核定但尚未回報假別 → 可回報', async () => {
    await assertSucceeds(report(await seed({ status: 'APPROVED', allocations: [] })));
  });
  it('已回報送審中（PENDING_HR／PENDING_COMMANDER）→ 不可再改', async () => {
    const alloc = [{ leaveType: 'COMFORT' as const, days: 1, reason: '' }];
    await assertFails(report(await seed({ status: 'PENDING_HR', allocations: alloc })));
  });
  it('已核定且已有假別 → 不可再改；被剔退 → 可重送', async () => {
    const alloc = [{ leaveType: 'COMFORT' as const, days: 1, reason: '' }];
    await assertFails(report(await seed({ status: 'APPROVED', allocations: alloc })));
    await env.clearFirestore(); await seedBase(env);
    await assertSucceeds(report(await seed({ status: 'REJECTED_BY_HR', allocations: alloc, rejectionReason: '假別錯' })));
  });
});
