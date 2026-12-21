import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import { weeklyScheduleDocData } from '../../src/services/weeklyScheduleService';
import { submitCalendarDraftsToCommander } from '../../src/services/unitCalendarService';
import { finalApproveWeeklySchedule, rejectWeeklySchedule } from '../../src/services/leaveApprovalService';
import { buildCalendarSlotEntry, computeSelectedRangeDays } from '../../src/utils/unitCalendarEngine';
import type { LeaveRecord, Personnel, WeeklyScheduleEntry } from '../../src/types/models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const uDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

describe('假參批次代填（Firestore Rules）：代填≠核定，連長核定／剔退', () => {
  it('假參代填草稿並呈報；只有連長能核定或剔退；代填標記不可冒名或竄改', async () => {
    const hrDb = uDb('hr');
    const cmdDb = uDb('cmd');
    const range = computeSelectedRangeDays('2026-12-24', '2026-12-27', false)!; // 12/25～27 例假，12/24 非例假 1 日
    expect(range.nonRegularDays).toBe(1);
    const mk = async (pid: string): Promise<WeeklyScheduleEntry> => {
      const person = (await getDoc(doc(hrDb, `lw_personnel/${pid}`))).data() as Personnel;
      const e = buildCalendarSlotEntry({
        person, punishments: [], existingSchedules: [], existingRecords: [], existingRequests: [], mode: 'LEAVE', range,
        batchLabel: '區塊一', staybehindReason: '', submitStatus: 'DRAFT', actorUid: U.hr.uid, today: '2026-12-18',
      }).entry!;
      return { ...e, allocations: [{ leaveType: 'COMPENSATORY', days: 1, reason: '假參批次代填' }], proxyFilledByUid: U.hr.uid };
    };
    const a = await mk('p-m1');
    const b: WeeklyScheduleEntry = { ...(await mk('p-m2')), headHalfDay: true }; // 放假多請半天也能建、呈報、剔退

    // 一般使用者不能替別人建；假參不能冒用他人 uid 當代填者
    await assertFails(setDoc(doc(uDb('m1'), `lw_weekly_schedules/${a.id}`), weeklyScheduleDocData(a, U.m1.uid)));
    await assertFails(setDoc(doc(hrDb, `lw_weekly_schedules/${a.id}`), weeklyScheduleDocData({ ...a, proxyFilledByUid: U.cmd.uid }, U.hr.uid)));

    // 放假多請半天：只能是是／否，且只有排休能有（留守不行）
    const raw = weeklyScheduleDocData(a, U.hr.uid);
    await assertFails(setDoc(doc(hrDb, `lw_weekly_schedules/${a.id}`), { ...raw, headHalfDay: 'yes' }));
    await assertFails(setDoc(doc(hrDb, `lw_weekly_schedules/${a.id}`), { ...raw, headHalfDay: true, mode: 'STAYBEHIND' }));
    expect(weeklyScheduleDocData({ ...a, headHalfDay: true }, U.hr.uid)).toMatchObject({ headHalfDay: true });

    for (const e of [a, b]) await assertSucceeds(setDoc(doc(hrDb, `lw_weekly_schedules/${e.id}`), weeklyScheduleDocData(e, U.hr.uid)));
    // 假參直接核定草稿 → 拒絕
    await assertFails(setDoc(doc(hrDb, `lw_weekly_schedules/${a.id}`), weeklyScheduleDocData({
      ...a, status: 'APPROVED', approvedByUid: U.hr.uid, approvalMode: 'COMMANDER', revision: 2,
    }, U.hr.uid)));
    // 假參竄改代填標記 → 拒絕
    await assertFails(setDoc(doc(hrDb, `lw_weekly_schedules/${a.id}`), weeklyScheduleDocData({ ...a, proxyFilledByUid: 'u-other', revision: 2 }, U.hr.uid)));

    const rep = await submitCalendarDraftsToCommander(hrDb, [a, b], U.hr.uid);
    expect(rep.successCount).toBe(2);
    const pa = { id: a.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${a.id}`))).data() } as WeeklyScheduleEntry;
    const pb = { id: b.id, ...(await getDoc(doc(cmdDb, `lw_weekly_schedules/${b.id}`))).data() } as WeeklyScheduleEntry;
    expect(pa.status).toBe('PENDING_COMMANDER');
    expect(pa.proxyFilledByUid).toBe(U.hr.uid);

    // 待審期間：沒有任何正式假單（不扣假），一般使用者行事曆看不到公告
    expect((await getDocs(query(collection(cmdDb, 'lw_leave_records'), where('sourceScheduleId', '==', a.id)))).size).toBe(0);
    expect((await getDoc(doc(cmdDb, `lw_public_calendar/${a.id}`))).exists()).toBe(false);

    // 假參、副管理者不能核定：畫面／服務層擋下，後端規則也擋下直接寫入
    await expect(finalApproveWeeklySchedule(hrDb, {
      entry: pa, actor: { uid: U.hr.uid, role: 'hr' }, commanderDelegating: false,
      person: null, existingRecords: [], existingPunishments: [], existingSync: null,
    })).rejects.toThrow('最終複審准假權限');
    for (const k of ['hr', 'sub'] as const) {
      await assertFails(setDoc(doc(uDb(k), `lw_weekly_schedules/${a.id}`), weeklyScheduleDocData({
        ...pa, status: 'APPROVED', approvedByUid: U[k].uid, approvalMode: 'COMMANDER', revision: pa.revision + 1,
      }, U[k].uid)));
    }

    // 連長核定 a → 產生補假 1 日正式假單；剔退 b
    const person = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: pa, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
    }));
    const recs = (await getDocs(query(collection(cmdDb, 'lw_leave_records'), where('sourceScheduleId', '==', a.id)))).docs.map((d) => d.data() as LeaveRecord);
    expect(recs.map((r) => [r.leaveType, r.days])).toEqual([['COMPENSATORY', 1]]);

    await assertSucceeds(rejectWeeklySchedule(cmdDb, { entry: pb, reason: '本梯人數過多，請改下週', actorUid: U.cmd.uid, person: null }));
    expect(((await getDoc(doc(cmdDb, `lw_weekly_schedules/${b.id}`))).data() as WeeklyScheduleEntry).status).toBe('REJECTED_BY_HR');
  });

  it('選人群組：假參／連長可建、改、刪；其他幹部只能看；一般使用者看不到', async () => {
    const g = (k: keyof typeof U) => doc(uDb(k), 'lw_people_groups/g1');
    const data = (k: keyof typeof U) => ({ name: '一排週末組', personIds: ['p-m1', 'p-m2'], updatedBy: U[k].uid, updatedAt: serverTimestamp() });
    await assertSucceeds(setDoc(g('hr'), data('hr')));
    await assertSucceeds(setDoc(g('cmd'), data('cmd')));
    for (const k of ['mgr', 'sub', 'm1'] as const) await assertFails(setDoc(g(k), data(k)));
    await assertSucceeds(getDoc(g('sub')));
    await assertFails(getDoc(g('m1')));
    await assertFails(setDoc(g('hr'), { ...data('hr'), personIds: [] }));
    await assertFails(setDoc(g('hr'), { ...data('hr'), phone: '0911000001' }));
    await assertFails(deleteDoc(g('sub')));
    await assertSucceeds(deleteDoc(g('hr')));
  });

  it('連長擁有假參權限：可批次代填排假草稿、刪除自己草稿；管理者仍不行', async () => {
    const cmdDb = uDb('cmd');
    const person = (await getDoc(doc(cmdDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const range = computeSelectedRangeDays('2026-12-24', '2026-12-27', false)!;
    const e = buildCalendarSlotEntry({
      person, punishments: [], existingSchedules: [], existingRecords: [], existingRequests: [], mode: 'LEAVE', range,
      batchLabel: '區塊一', staybehindReason: '', submitStatus: 'DRAFT', actorUid: U.cmd.uid, today: '2026-12-18',
    }).entry!;
    const withAlloc = { ...e, allocations: [{ leaveType: 'COMPENSATORY' as const, days: 1, reason: '連長代填' }], proxyFilledByUid: U.cmd.uid };
    await assertFails(setDoc(doc(uDb('mgr'), `lw_weekly_schedules/${e.id}`), weeklyScheduleDocData({ ...withAlloc, proxyFilledByUid: U.mgr.uid }, U.mgr.uid)));
    await assertSucceeds(setDoc(doc(cmdDb, `lw_weekly_schedules/${e.id}`), weeklyScheduleDocData(withAlloc, U.cmd.uid)));
    await assertSucceeds(deleteDoc(doc(cmdDb, `lw_weekly_schedules/${e.id}`)));
  });
});
