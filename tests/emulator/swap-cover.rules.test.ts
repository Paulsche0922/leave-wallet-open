import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc } from 'firebase/firestore';
import { asUser, makeEnv, personSeed, profile, seedBase, seedDoc, U } from './helpers';
import { createSwapRequest, respondToSwapRequest } from '../../src/services/swapService';
import { submitSwapToCommander } from '../../src/services/swapTradeService';
import { approveCoverSwapFinal } from '../../src/services/swapCoverService';
import { saveWeeklySchedulesBatch } from '../../src/services/weeklyScheduleService';
import { finalApproveWeeklySchedule } from '../../src/services/leaveApprovalService';
import { buildWeeklyScheduleDraft } from '../../src/utils/weeklyScheduleEngine';
import { slotFromWeeklySchedule } from '../../src/utils/swapEngine';
import { buildCoverDraft, COVER_TARGET_ID, coverScheduleId } from '../../src/utils/swapCoverEngine';
import type { Personnel, PublicCalendarEntry, SwapRequest, WeeklyScheduleEntry } from '../../src/types/models';
import type { RollcallLeaveSyncDoc } from '../../src/services/rollcallSyncContract';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  await seedDoc(env, 'lw_system/config', {
    activationTtlHours: 72, inviteRegistrationOpen: true, commanderDelegating: true, updatedBy: U.cmd.uid, updatedAt: new Date(),
  });
  for (const [k, pid, name, zone] of [['m1', 'p-m1', '王小明', 'LOCAL_COUNTY'], ['m2', 'p-m2', '李大華', 'FAR_COUNTY']] as const) {
    await seedDoc(env, `lw_personnel/${pid}`, {
      ...personSeed(U[k], U[k].uid), rollcallPersonId: `rc-${k}`,
      submittedProfile: profile(name, { residenceZone: zone }), approvedProfile: profile(name, { residenceZone: zone }),
      createdAt: new Date(), updatedAt: new Date(),
    });
  }
});

const userDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const read = async <T>(k: keyof typeof U, path: string) => ({ id: path.split('/').pop()!, ...(await getDoc(doc(userDb(k), path))).data() }) as T;

describe('單向代班：我排了留守，請沒排休也沒留守的同袍代我留守', () => {
  it('雙方確認 -> 假參初審 -> 連長核定：申請人改例假放假、代班者新增已核定留守單，行事曆與點名簿同步', async () => {
    const cmdDb = userDb('cmd');
    const pM1 = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const { entry: d } = buildWeeklyScheduleDraft({
      weekStart: '2027-04-05', person: pM1, punishments: [], mode: 'STAYBEHIND',
      leaveStartDate: '', leaveEndDate: '', scheduledDays: 0,
      regularHolidayDays: 0, staybehindDays: 2, staybehindReason: '戰備留守', today: '2027-04-01',
    });
    const stay: WeeklyScheduleEntry = { ...d!, staybehindDates: ['2027-04-10', '2027-04-11'] };
    await saveWeeklySchedulesBatch(userDb('hr'), [stay], U.hr.uid);
    await finalApproveWeeklySchedule(cmdDb, {
      entry: await read<WeeklyScheduleEntry>('cmd', `lw_weekly_schedules/${stay.id}`),
      actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: true, directOverride: true,
      person: pM1, existingRecords: [], existingPunishments: [], existingSync: null, nowIso: '2027-04-02T09:00:00+08:00',
    });
    const approved = await read<WeeklyScheduleEntry>('cmd', `lw_weekly_schedules/${stay.id}`);
    const pub = await read<PublicCalendarEntry>('m1', `lw_public_calendar/${stay.id}`);

    const draft = buildCoverDraft({
      requesterSlot: slotFromWeeklySchedule(approved),
      target: { personId: 'p-m2', personDisplayName: '上兵 李大華', department: '一排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true },
      requesterPerson: pM1, requesterPunishments: [], publishedEntries: [{ ...pub, entryId: stay.id }], reason: '家中有事請李大華代班',
    });
    expect(draft.errors).toEqual([]);
    expect(draft.requesterAfterPatch).toMatchObject({ mode: 'LEAVE', leaveStartDate: '2027-04-10', leaveEndDate: '2027-04-11', nonRegularDays: 0 });

    await assertSucceeds(createSwapRequest(userDb('m1'), {
      requesterPersonId: 'p-m1', requesterDisplayName: '上兵 王小明', requesterDepartment: '一排',
      requesterScheduleId: stay.id, requesterBeforeSummary: draft.requesterBeforeSummary, requesterAfterPatch: draft.requesterAfterPatch,
      targetPersonId: 'p-m2', targetDisplayName: '上兵 李大華', targetDepartment: '一排',
      targetScheduleId: COVER_TARGET_ID, targetBeforeSummary: draft.targetBeforeSummary, targetAfterPatch: draft.targetAfterPatch,
      reason: '家中有事請李大華代班', manningWarning: draft.manningWarning,
    }, U.m1.uid, 'COVER_TEST_1'));
    await respondToSwapRequest(userDb('m2'), await read<SwapRequest>('m2', 'lw_swap_requests/COVER_TEST_1'), {
      accept: true, actorUid: U.m2.uid, actorPersonId: 'p-m2', nowIso: '2027-04-03T10:00:00+08:00',
    });
    await submitSwapToCommander(userDb('m2'), await read<SwapRequest>('m2', 'lw_swap_requests/COVER_TEST_1'), U.m2.uid);
    const sw = await read<SwapRequest>('cmd', 'lw_swap_requests/COVER_TEST_1');
    const pM2 = (await getDoc(doc(cmdDb, 'lw_personnel/p-m2'))).data() as Personnel;
    const syncId = `WS_${stay.id}`;
    const prevSync = (await getDoc(doc(cmdDb, `rollcall_leave_sync/${syncId}`))).data() as RollcallLeaveSyncDoc | undefined;
    const base = {
      swap: sw, requesterSchedule: approved, requesterPerson: pM1, targetPerson: pM2, targetRoster: null,
      allPunishments: [], existingRecords: [], syncMap: new Map(prevSync ? [[syncId, prevSync]] : []),
      nowIso: '2027-04-03T14:00:00+08:00',
    };

    // 代理管理者不能核定代班（會新增留守單）
    await expect(approveCoverSwapFinal(userDb('mgr'), { ...base, actor: { uid: U.mgr.uid, role: 'manager' } })).rejects.toThrow(/只有連長/);
    await approveCoverSwapFinal(cmdDb, { ...base, actor: { uid: U.cmd.uid, role: 'commander' } });

    const mine = (await getDoc(doc(cmdDb, `lw_weekly_schedules/${stay.id}`))).data() as WeeklyScheduleEntry;
    expect(mine).toMatchObject({ mode: 'LEAVE', status: 'APPROVED', regularHolidayDays: 2, nonRegularDays: 0, startAt: '2027-04-09T15:00:00+08:00' });
    const coverId = coverScheduleId('COVER_TEST_1');
    const cover = (await getDoc(doc(cmdDb, `lw_weekly_schedules/${coverId}`))).data() as WeeklyScheduleEntry;
    expect(cover).toMatchObject({ personId: 'p-m2', mode: 'STAYBEHIND', status: 'APPROVED', staybehindDates: ['2027-04-10', '2027-04-11'], staybehindDays: 2 });
    expect(((await getDoc(doc(userDb('m2'), `lw_public_calendar/${coverId}`))).data() as PublicCalendarEntry).mode).toBe('STAYBEHIND');
    expect(((await getDoc(doc(userDb('m1'), `lw_public_calendar/${stay.id}`))).data() as PublicCalendarEntry).mode).toBe('LEAVE');
    const sync = (await getDoc(doc(cmdDb, `rollcall_leave_sync/${syncId}`))).data() as RollcallLeaveSyncDoc;
    expect(sync.state).toBe('ACTIVE');
    expect(((await getDoc(doc(cmdDb, 'lw_swap_requests/COVER_TEST_1'))).data() as SwapRequest).status).toBe('APPROVED');
  });
});
