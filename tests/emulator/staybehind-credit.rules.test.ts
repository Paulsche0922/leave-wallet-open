import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, seedDoc, U } from './helpers';
import { weeklyScheduleDocData } from '../../src/services/weeklyScheduleService';
import { finalApproveWeeklySchedule } from '../../src/services/leaveApprovalService';
import { buildCalendarSlotEntry, computeSelectedRangeDays } from '../../src/utils/unitCalendarEngine';
import { resolveEffectiveOpening } from '../../src/utils/effectiveProfileResolver';
import { buildWalletYear } from '../../src/utils/walletEngine';
import type { LeaveRecord, OpeningBalance, Personnel, WeeklyScheduleEntry } from '../../src/types/models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

const ts = new Date('2026-12-01T00:00:00+08:00');
beforeEach(async () => {
  await env.clearFirestore();
  await seedBase(env);
  // 王小明（p-m1）2026 年期初未欠預假，11/03 已預支預假 1 日（尚未抵銷）
  await seedDoc(env, 'lw_opening_balances/p-m1_2026', {
    personId: 'p-m1', year: 2026, comfortQuota: 7, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 },
    carryInSource: null, status: 'APPROVED', updatedBy: 'seed', updatedAt: ts,
  });
  await seedDoc(env, 'lw_leave_records/adv-m1-1', {
    personId: 'p-m1', year: 2026, leaveType: 'ADVANCE', startAt: '2026-11-03T00:00:00+08:00', endAt: '2026-11-03T23:59:59+08:00',
    days: 1, status: 'APPROVED', revision: 1, updatedBy: 'seed', updatedAt: ts,
  });
});

const uDb = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

async function memberWallet() {
  const m1Db = uDb('m1');
  const recs = (await getDocs(query(collection(m1Db, 'lw_leave_records'), where('personId', '==', 'p-m1'))))
    .docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRecord);
  const scheds = (await getDocs(query(collection(m1Db, 'lw_weekly_schedules'), where('personId', '==', 'p-m1'),
    where('status', 'in', ['AWAITING_REPORT', 'PENDING_HR', 'REJECTED_BY_HR', 'PENDING_COMMANDER', 'APPROVED']))))
    .docs.map((d) => ({ id: d.id, ...d.data() }) as WeeklyScheduleEntry);
  const op = (await getDoc(doc(m1Db, 'lw_opening_balances/p-m1_2026'))).data() as OpeningBalance;
  const w = buildWalletYear({
    personId: 'p-m1', year: 2026, history: [], records: recs, schedules: scheds,
    opening: resolveEffectiveOpening(op), isIndigenous: false, rules: {},
  });
  const row = (t: string) => w.rows.find((r) => r.leaveType === t)!;
  return { advance: row('ADVANCE').remaining, comp: row('COMPENSATORY').remaining, comfortUsed: row('COMFORT').usedDays, recs };
}

describe('排留守（Firestore Rules）：僅假參／連長可排，核定後補假入帳先抵預假且重複不入帳', () => {
  it('12/24～12/29 只排 12/25～12/27；角色檢查；核定後預假 1→0、補假 0→2；重複儲存／重複核准不再入帳', async () => {
    const hrDb = uDb('hr');
    const cmdDb = uDb('cmd');
    const person = (await getDoc(doc(hrDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const range = computeSelectedRangeDays('2026-12-24', '2026-12-29', false)!;
    const build = (actorUid: string, existing: WeeklyScheduleEntry[] = []) => buildCalendarSlotEntry({
      person, punishments: [], existingSchedules: existing, mode: 'STAYBEHIND', range, batchLabel: '排定留守',
      staybehindReason: '戰備留守', submitStatus: 'PENDING_COMMANDER', actorUid, today: '2026-12-18', advanceGrossByYear: () => 1,
    });
    const slot = build(U.hr.uid).entry!;
    expect(slot.staybehindDates).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
    const path = `lw_weekly_schedules/${slot.id}`;

    // 角色：管理者、副管理者、一般使用者（含值星，帳號角色仍為 member）新建留守一律被後端拒絕
    for (const k of ['mgr', 'sub', 'm1', 'm2'] as const) {
      await assertFails(setDoc(doc(uDb(k), path), weeklyScheduleDocData({ ...slot, reviewedByHrUid: U[k].uid }, U[k].uid)));
    }
    // 後端也擋「留守日數與日期數不符」及「同日重複」
    await assertFails(setDoc(doc(hrDb, path), weeklyScheduleDocData({ ...slot, staybehindDays: 6 }, U.hr.uid)));
    await assertFails(setDoc(doc(hrDb, path), weeklyScheduleDocData({
      ...slot, staybehindDates: ['2026-12-25', '2026-12-25', '2026-12-26'],
    }, U.hr.uid)));
    // 假參可排
    await assertSucceeds(setDoc(doc(hrDb, path), weeklyScheduleDocData(slot, U.hr.uid)));

    // 管理者不可改留守日期內容；副管理者僅能做審核欄位以外的動作亦被擋
    const mgrDb = uDb('mgr');
    await assertFails(updateDoc(doc(mgrDb, path), {
      staybehindDates: ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'], staybehindDays: 4, updatedBy: U.mgr.uid, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(uDb('sub'), path), { staybehindReason: '改原因', updatedBy: U.sub.uid, updatedAt: serverTimestamp() }));

    // 連長也可排留守（另一名人員）
    const p2 = (await getDoc(doc(hrDb, 'lw_personnel/p-m2'))).data() as Personnel;
    const cmdSlot = buildCalendarSlotEntry({
      person: p2, punishments: [], existingSchedules: [], mode: 'STAYBEHIND', range, batchLabel: '排定留守',
      staybehindReason: '警衛班', submitStatus: 'PENDING_COMMANDER', actorUid: U.cmd.uid, today: '2026-12-18',
    }).entry!;
    await assertSucceeds(setDoc(doc(cmdDb, `lw_weekly_schedules/${cmdSlot.id}`), weeklyScheduleDocData(cmdSlot, U.cmd.uid)));

    // 待審期間：存摺不入帳
    const pending = await memberWallet();
    expect(pending.advance).toBe(1);
    expect(pending.comp).toBe(0);

    // 重複儲存：同一區間再存，引擎擋下，不產生第二筆
    const saved = { id: slot.id, ...(await getDoc(doc(hrDb, path))).data() } as WeeklyScheduleEntry;
    const again = build(U.hr.uid, [saved]);
    expect(again.entry).toBeNull();
    expect(again.error).toContain('不重複入帳');

    // 連長核定 → 入帳：抵預假 1 日、新增補假 2 日；留守不寫入任何扣假紀錄
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: saved, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
    }));
    const approved = await memberWallet();
    expect(approved.advance).toBe(0);
    expect(approved.comp).toBe(2);
    expect(approved.comfortUsed).toBe(0);
    expect(approved.recs).toHaveLength(1); // 只有原本那筆預假

    // 已核定後假參再以待審狀態覆寫同一筆 → 後端拒絕
    await assertFails(setDoc(doc(hrDb, path), weeklyScheduleDocData({ ...saved, revision: saved.revision + 5 }, U.hr.uid)));

    // 連長重複核准同一筆 → 存摺仍只入帳一次
    const approvedDoc = { id: slot.id, ...(await getDoc(doc(cmdDb, path))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: approvedDoc, actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
    }));
    const twice = await memberWallet();
    expect(twice.advance).toBe(0);
    expect(twice.comp).toBe(2);

    // 一般使用者看不到別人的留守
    await assertFails(getDoc(doc(uDb('m2'), path)));

    // 連長核定換班／換假：已核定之留守（CAL_SB_*）可整筆換成休假（換班改為休假者不受留守日期規則限制）
    const fresh = { id: slot.id, ...(await getDoc(doc(cmdDb, path))).data() } as WeeklyScheduleEntry;
    await assertSucceeds(setDoc(doc(cmdDb, path), weeklyScheduleDocData({
      ...fresh, mode: 'LEAVE', leaveStartDate: '2026-12-25', leaveEndDate: '2026-12-27', scheduledDays: 3,
      regularHolidayDays: 3, nonRegularDays: 0, staybehindDays: 0, staybehindDates: [], staybehindReason: '',
      startAt: '2026-12-24T16:00:00+08:00', endAt: '2026-12-28T07:30:00+08:00',
      approvedByUid: U.cmd.uid, approvalMode: 'COMMANDER', isCommanderDirectOverride: false, revision: fresh.revision + 1,
    }, U.cmd.uid)));
  });

  // 原排休：王小明 12/26～12/27（排週表、已核定）
  async function seedWeekendLeave() {
    await seedDoc(env, 'lw_leave_records/lv-m1-weekend', {
      personId: 'p-m1', year: 2026, leaveType: 'COMFORT', startAt: '2026-12-26T00:00:00+08:00', endAt: '2026-12-27T23:59:59+08:00',
      days: 1, status: 'APPROVED', revision: 1, updatedBy: 'seed', updatedAt: ts,
    });
  }

  async function hrSubmitWithConflicts() {
    const hrDb = uDb('hr');
    const person = (await getDoc(doc(hrDb, 'lw_personnel/p-m1'))).data() as Personnel;
    const recs = (await getDocs(collection(hrDb, 'lw_leave_records'))).docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRecord);
    const { entry, error } = buildCalendarSlotEntry({
      person, punishments: [], existingSchedules: [], existingRecords: recs, mode: 'STAYBEHIND',
      range: computeSelectedRangeDays('2026-12-24', '2026-12-29', false)!, batchLabel: '排定留守', staybehindReason: '戰備留守',
      submitStatus: 'PENDING_COMMANDER', actorUid: U.hr.uid, today: '2026-12-18', advanceGrossByYear: () => 1,
    });
    expect(error).toBeNull();
    expect(entry!.staybehindDates).toEqual(['2026-12-25']);
    expect(entry!.staybehindConflicts!.map((c) => c.date)).toEqual(['2026-12-26', '2026-12-27']);
    // 假參不可自行寫入衝突決定
    await assertFails(setDoc(doc(hrDb, `lw_weekly_schedules/${entry!.id}`), weeklyScheduleDocData({
      ...entry!, staybehindConflictDecisions: { '2026-12-26': 'CONVERT_TO_STAY', '2026-12-27': 'CONVERT_TO_STAY' },
    }, U.hr.uid)));
    await assertSucceeds(setDoc(doc(hrDb, `lw_weekly_schedules/${entry!.id}`), weeklyScheduleDocData(entry!, U.hr.uid)));
    return { person, id: entry!.id };
  }

  const readEntry = async (k: keyof typeof U, id: string) =>
    ({ id, ...(await getDoc(doc(uDb(k), `lw_weekly_schedules/${id}`))).data() }) as WeeklyScheduleEntry;

  it('衝突：照常送審、待審不改帳；只有連長能決定；改為留守 → 抵預假 1、補假 2，重複核定不重複入帳', async () => {
    await seedWeekendLeave();
    const { person, id } = await hrSubmitWithConflicts();
    const pending = await memberWallet();
    expect(pending.advance).toBe(1);
    expect(pending.comp).toBe(0);
    expect(pending.recs.find((r) => r.id === 'lv-m1-weekend')!.status).toBe('APPROVED');

    // 管理者即使被授權代理複審，也不能決定衝突（服務層與後端皆拒絕）
    await seedDoc(env, 'lw_system/config', { activationTtlHours: 24, inviteRegistrationOpen: true, commanderDelegating: true });
    const mgrDb = uDb('mgr');
    const forMgr = await readEntry('mgr', id);
    await expect(finalApproveWeeklySchedule(mgrDb, {
      entry: forMgr, actor: { uid: U.mgr.uid, role: 'manager' }, commanderDelegating: true,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
      staybehindDecisions: { '2026-12-26': 'CONVERT_TO_STAY', '2026-12-27': 'CONVERT_TO_STAY' },
    })).rejects.toThrow('僅連長');
    await assertFails(updateDoc(doc(mgrDb, `lw_weekly_schedules/${id}`), {
      status: 'APPROVED', approvedByUid: U.mgr.uid, approvalMode: 'DELEGATE_MANAGER', revision: forMgr.revision + 1,
      updatedBy: U.mgr.uid, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(uDb('sub'), `lw_weekly_schedules/${id}`), {
      staybehindConflictDecisions: { '2026-12-26': 'KEEP_LEAVE', '2026-12-27': 'KEEP_LEAVE' }, updatedBy: U.sub.uid, updatedAt: serverTimestamp(),
    }));
    // 連長核定但缺決定 → 拒絕
    const cmdDb = uDb('cmd');
    await expect(finalApproveWeeklySchedule(cmdDb, {
      entry: await readEntry('cmd', id), actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null, staybehindDecisions: { '2026-12-26': 'CONVERT_TO_STAY' },
    })).rejects.toThrow('未決定');
    expect((await memberWallet()).comp).toBe(0);

    // 連長全部改為留守
    const decisions = { '2026-12-26': 'CONVERT_TO_STAY', '2026-12-27': 'CONVERT_TO_STAY' } as const;
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: await readEntry('cmd', id), actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null, staybehindDecisions: decisions,
    }));
    const done = await readEntry('m1', id);
    expect(done.staybehindDates).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
    expect(done.staybehindConflictDecisions).toEqual(decisions);
    const after = await memberWallet();
    expect(after.advance).toBe(0);
    expect(after.comp).toBe(2);

    // 連長重複核定（不重傳決定，沿用已存決定）→ 不重複入帳
    await assertSucceeds(finalApproveWeeklySchedule(cmdDb, {
      entry: await readEntry('cmd', id), actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
    }));
    const again = await memberWallet();
    expect(again.advance).toBe(0);
    expect(again.comp).toBe(2);
  });

  it('衝突：連長決定保留休假 → 原排休不變，只入帳 12/25（抵預假 1、補假 0）', async () => {
    await seedWeekendLeave();
    const { person, id } = await hrSubmitWithConflicts();
    await assertSucceeds(finalApproveWeeklySchedule(uDb('cmd'), {
      entry: await readEntry('cmd', id), actor: { uid: U.cmd.uid, role: 'commander' }, commanderDelegating: false,
      person, existingRecords: [], existingPunishments: [], existingSync: null,
      staybehindDecisions: { '2026-12-26': 'KEEP_LEAVE', '2026-12-27': 'KEEP_LEAVE' },
    }));
    const done = await readEntry('m1', id);
    expect(done.staybehindDates).toEqual(['2026-12-25']);
    const w = await memberWallet();
    expect(w.advance).toBe(0);
    expect(w.comp).toBe(0);
    expect(w.recs.find((r) => r.id === 'lv-m1-weekend')!.status).toBe('APPROVED');
  });
});
