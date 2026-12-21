import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import { saveWeeklySchedulesBatch, weeklyScheduleDocData } from '../../src/services/weeklyScheduleService';
import { buildCalendarSlotEntry, computeSelectedRangeDays } from '../../src/utils/unitCalendarEngine';
import type { Personnel, WeeklyScheduleEntry } from '../../src/types/models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const uDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

async function slot(start: string, end: string): Promise<WeeklyScheduleEntry> {
  const person = (await getDoc(doc(uDb('hr'), 'lw_personnel/p-m1'))).data() as Personnel;
  const { entry, error } = buildCalendarSlotEntry({
    person, punishments: [], existingSchedules: [], existingRecords: [], mode: 'LEAVE',
    range: computeSelectedRangeDays(start, end, false)!, batchLabel: '區塊一', staybehindReason: '',
    submitStatus: 'DRAFT', actorUid: U.hr.uid, today: '2026-12-18',
  });
  expect(error).toBeNull();
  return entry!;
}

describe('假參排週表：全是例假的排休', () => {
  it('不能存草稿、不能送連長、不能核准；可退回；含平日可以排', async () => {
    const hrDb = uDb('hr');
    const cmdDb = uDb('cmd');
    const rest = await slot('2026-12-25', '2026-12-27');
    expect(rest.nonRegularDays).toBe(0);
    const path = `lw_weekly_schedules/${rest.id}`;
    // 存草稿由畫面與服務擋下（規則只把關送連長與核定）
    await expect(saveWeeklySchedulesBatch(hrDb, [rest], U.hr.uid)).rejects.toThrow(/全是例假/);
    await assertFails(setDoc(doc(hrDb, path), weeklyScheduleDocData({ ...rest, status: 'PENDING_COMMANDER', reviewedByHrUid: U.hr.uid }, U.hr.uid)));

    const mixed = await slot('2026-12-24', '2026-12-27');
    expect(mixed.nonRegularDays).toBe(1);
    await assertSucceeds(setDoc(doc(hrDb, `lw_weekly_schedules/${mixed.id}`), weeklyScheduleDocData(mixed, U.hr.uid)));

    // 舊版已送出的純例假排休（正式站既有資料）：連長不能核定，只能退回
    const legacy = { ...rest, status: 'PENDING_COMMANDER' as const, reviewedByHrUid: U.hr.uid };
    await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), path), weeklyScheduleDocData(legacy, U.hr.uid)));
    await assertFails(setDoc(doc(cmdDb, path), weeklyScheduleDocData({
      ...legacy, status: 'APPROVED', approvedByUid: U.cmd.uid, approvalMode: 'COMMANDER', revision: legacy.revision + 1,
    }, U.cmd.uid)));
    await assertSucceeds(setDoc(doc(cmdDb, path), weeklyScheduleDocData({
      ...legacy, status: 'REJECTED_BY_HR', rejectionReason: '全是例假，不用排', revision: legacy.revision + 1,
    }, U.cmd.uid)));
  });
});
