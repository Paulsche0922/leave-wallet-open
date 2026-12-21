import { describe, expect, it } from 'vitest';
import type { LeaveRecord, OpeningBalance, Personnel, Punishment, WeeklyScheduleEntry } from '../../src/types/models';
import { resolveEffectiveOpening } from '../../src/utils/effectiveProfileResolver';
import { can } from '../../src/utils/rbacGuard';
import {
  applyConflictDecisions, collectStaybehindCreditDates, settleStaybehind, staybehindDatesInRange,
} from '../../src/utils/staybehindCreditEngine';
import { buildCalendarSlotEntry, computeSelectedRangeDays, previewPersonCalendarSlot } from '../../src/utils/unitCalendarEngine';
import { buildWalletYear } from '../../src/utils/walletEngine';

function makePerson(pid: string): Personnel {
  const profile = {
    name: `測試${pid}`, rank: '上兵', rankTier: 'ENLISTED' as const, serviceType: 'VOLUNTEER' as const,
    department: '一排', gender: 'MALE' as const, isIndigenous: false, indigenousTribe: null,
    residenceZone: 'LOCAL_COUNTY' as const, expectedDischargeDate: '2029-12-31', commissionDate: '2023-07-01',
    nightOutTier: 'STAY_ELIGIBLE' as const,
  };
  return {
    personId: pid, rollcallPersonId: `rc-${pid}`, phone: '0911000888', employmentStatus: 'ACTIVE',
    submittedProfile: profile, approvedProfile: profile, approvalStatus: 'APPROVED',
    createdByMode: 'SEED', createdBy: 'seed', accountUid: `u-${pid}`, mustRefillBalancesOnReturn: false,
  };
}

const opening = (pid: string, advanceDebt: number, compensatory = 0): OpeningBalance => ({
  personId: pid, year: 2026, comfortQuota: 10, carryIn: { compensatory, honor: 0, advanceDebt },
  carryInSource: null, status: 'APPROVED',
});

const wallet = (pid: string, op: OpeningBalance | null, records: LeaveRecord[], schedules: WeeklyScheduleEntry[]) =>
  buildWalletYear({
    personId: pid, year: 2026, history: [], records, schedules,
    opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: false, rules: {},
  });

const row = (w: ReturnType<typeof wallet>, t: string) => w.rows.find((r) => r.leaveType === t);

const approve = (e: WeeklyScheduleEntry): WeeklyScheduleEntry => ({ ...e, status: 'APPROVED', approvedByUid: 'u-cmd', approvalMode: 'COMMANDER' });

function stay(person: Personnel, start: string, end: string, existing: WeeklyScheduleEntry[], opts: {
  records?: LeaveRecord[]; gross?: number; punishments?: Punishment[];
} = {}) {
  const range = computeSelectedRangeDays(start, end, false)!;
  return buildCalendarSlotEntry({
    person, punishments: opts.punishments ?? [], existingSchedules: existing, existingRecords: opts.records ?? [],
    mode: 'STAYBEHIND', range, batchLabel: '排定留守', staybehindReason: '戰備留守',
    submitStatus: 'PENDING_COMMANDER', actorUid: 'u-hr', today: '2026-12-18',
    advanceGrossByYear: () => opts.gross ?? 0,
  });
}

describe('排留守：只把框選區間內的週末與國定假日改成留守，平日不改', () => {
  const p = makePerson('p-1');

  it('框選 2026/12/24～12/29：只排 12/25（行憲紀念日）、12/26（六）、12/27（日）', () => {
    expect(staybehindDatesInRange('2026-12-24', '2026-12-29')).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
    const { entry, error } = stay(p, '2026-12-24', '2026-12-29', []);
    expect(error).toBeNull();
    expect(entry!.staybehindDates).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
    expect(entry!.staybehindDays).toBe(3);
    expect(entry!.staybehindDates).not.toContain('2026-12-24');
    expect(entry!.staybehindDates).not.toContain('2026-12-28');
    expect(entry!.staybehindDates).not.toContain('2026-12-29');
    expect(entry!.scheduledDays).toBe(0); // 留守不扣任何假別
    expect(entry!.nonRegularDays).toBe(0);
  });

  it('同一天兼週末與國定假日只算一次（2027/10/09 六～10/11 一：10/10 週日兼國慶日）', () => {
    expect(staybehindDatesInRange('2027-10-08', '2027-10-12')).toEqual(['2027-10-09', '2027-10-10', '2027-10-11']);
  });

  it('只選平日：不排留守、明確提示', () => {
    const pv = previewPersonCalendarSlot({
      person: p, punishments: [], existingSchedules: [], mode: 'STAYBEHIND',
      range: computeSelectedRangeDays('2026-12-28', '2026-12-30', false)!, today: '2026-12-18',
    });
    expect(pv.blockedByOverlap).toBe(true);
    expect(pv.blockedReason).toContain('平日不排留守');
  });

  it('不影響原本排假：平日已排假不衝突；假日已排休者標出人員與日期為衝突，不自動改掉也不略過', () => {
    const weekdayLeave = {
      id: 'lv-1', personId: 'p-1', year: 2026, leaveType: 'COMFORT', status: 'APPROVED', revision: 1,
      startAt: '2026-12-28T00:00:00+08:00', endAt: '2026-12-29T23:59:59+08:00', days: 2,
    } as LeaveRecord;
    const r1 = stay(p, '2026-12-24', '2026-12-29', [], { records: [weekdayLeave] });
    expect(r1.error).toBeNull();
    expect(r1.entry!.staybehindDates).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);

    const weekendLeave = { ...weekdayLeave, id: 'lv-2', startAt: '2026-12-27T00:00:00+08:00', endAt: '2026-12-27T23:59:59+08:00', days: 1 } as LeaveRecord;
    const r2 = stay(p, '2026-12-24', '2026-12-29', [], { records: [weekendLeave] });
    expect(r2.error).toBeNull(); // 照常送審
    expect(r2.entry!.staybehindDates).toEqual(['2026-12-25', '2026-12-26']);
    expect(r2.entry!.staybehindConflicts).toEqual([
      { date: '2026-12-27', sourceKind: 'RECORD', sourceId: 'lv-2', label: expect.stringContaining('12/27') },
    ]);
    expect(r2.entry!.staybehindConflictDecisions).toEqual({});
  });
});

describe('留守入帳：1 日留守 = 1 日補假，先抵尚未抵銷的預假', () => {
  it('結算公式：留守 3 日、欠預假 1 日 → 抵 1 日、新增補假 2 日', () => {
    expect(settleStaybehind(3, 1)).toEqual({ staybehindDays: 3, advanceOffsetDays: 1, compensatoryCreditDays: 2 });
    expect(settleStaybehind(3, 0)).toEqual({ staybehindDays: 3, advanceOffsetDays: 0, compensatoryCreditDays: 3 });
    expect(settleStaybehind(2, 5)).toEqual({ staybehindDays: 2, advanceOffsetDays: 2, compensatoryCreditDays: 0 });
  });

  it('送出前試算與核准後存摺一致：預假 1 日歸零、補假由 0 增為 2 日，且其他假別不扣', () => {
    const p = makePerson('p-2');
    const advRec = {
      id: 'adv-1', personId: 'p-2', year: 2026, leaveType: 'ADVANCE', status: 'APPROVED', revision: 1,
      startAt: '2026-11-03T00:00:00+08:00', endAt: '2026-11-03T23:59:59+08:00', days: 1,
    } as LeaveRecord;
    const op = opening('p-2', 0);
    const before = wallet('p-2', op, [advRec], []);
    expect(row(before, 'ADVANCE')!.remaining).toBe(1);

    const pv = previewPersonCalendarSlot({
      person: p, punishments: [], existingSchedules: [], existingRecords: [advRec], mode: 'STAYBEHIND',
      range: computeSelectedRangeDays('2026-12-24', '2026-12-29', false)!, today: '2026-12-18',
      advanceGrossByYear: () => row(before, 'ADVANCE')!.remaining!,
    });
    expect(pv.staybehind!.newDates).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
    expect(pv.staybehind!.totals).toEqual({ staybehindDays: 3, advanceOffsetDays: 1, compensatoryCreditDays: 2 });

    const { entry } = stay(p, '2026-12-24', '2026-12-29', [], { records: [advRec], gross: 1 });
    const pendingWallet = wallet('p-2', op, [advRec], [entry!]);
    expect(row(pendingWallet, 'ADVANCE')!.remaining).toBe(1); // 待連長核定前不入帳

    const after = wallet('p-2', op, [advRec], [approve(entry!)]);
    expect(row(after, 'ADVANCE')!.remaining).toBe(0);
    expect(row(after, 'COMPENSATORY')!.remaining).toBe(2);
    expect(row(after, 'COMPENSATORY')!.usedDays).toBe(0);
    expect(row(after, 'COMFORT')!.usedDays).toBe(0);
    expect(after.totalUsedDays).toBe(before.totalUsedDays);
    expect(after.staybehind).toEqual({ staybehindDays: 3, advanceOffsetDays: 1, compensatoryCreditDays: 2 });
  });

  it('補假用超改記欠預假（截圖情境）：留守 2 日、休補假 2 日、休預假 1 日 → 補假剩 0、預假欠 1，結算 −1', () => {
    const p = makePerson('p-9');
    const mk = (id: string, t: string, d: string) => ({
      id, personId: 'p-9', year: 2026, leaveType: t, status: 'APPROVED', revision: 1,
      startAt: `${d}T00:00:00+08:00`, endAt: `${d}T23:59:59+08:00`, days: 1,
    }) as LeaveRecord;
    const recs = [mk('a1', 'ADVANCE', '2026-11-03'), mk('c1', 'COMPENSATORY', '2026-11-04'), mk('c2', 'COMPENSATORY', '2026-11-05')];
    const { entry } = stay(p, '2026-12-26', '2026-12-27', [], { records: recs, gross: 1 });
    const w = wallet('p-9', opening('p-9', 0), recs, [approve(entry!)]);
    expect(row(w, 'COMPENSATORY')!.remaining).toBe(0);
    expect(row(w, 'ADVANCE')!.remaining).toBe(1);
    expect(w.compAdvance).toMatchObject({ stayDays: 2, compUsed: 2, advUsed: 1, net: -1, foldedDebt: 1 });
  });

  it('留守多於休假：結算為正＝可休補假', () => {
    const p = makePerson('p-10');
    const { entry } = stay(p, '2026-12-24', '2026-12-29', [], { gross: 0 });
    const w = wallet('p-10', opening('p-10', 0), [], [approve(entry!)]);
    expect(w.compAdvance.net).toBe(3);
    expect(w.compAdvance.foldedDebt).toBe(0);
  });

  it('期初補假與欠預假並存：期初補假 1、欠預假 2 → 留守 3 日抵 2 日、補假 1+1=2 日', () => {
    const p = makePerson('p-3');
    const { entry } = stay(p, '2026-12-24', '2026-12-29', [], { gross: 2 });
    const w = wallet('p-3', opening('p-3', 2, 1), [], [approve(entry!)]);
    expect(row(w, 'ADVANCE')!.remaining).toBe(0);
    expect(row(w, 'COMPENSATORY')!.remaining).toBe(2);
  });

  it('禁足管制日留守：照排留守但不產生補假', () => {
    const p = makePerson('p-4');
    const conf = {
      id: 'pun-1', personId: 'p-4', type: 'CONFINEMENT', status: 'ACTIVE', startDate: '2026-12-20', days: 30, executedDays: 0,
    } as unknown as Punishment;
    const { entry } = stay(p, '2026-12-24', '2026-12-29', [], { punishments: [conf] });
    expect(entry!.confinementApplied).toBe(true);
    expect(entry!.staybehindReason).toContain('禁足');
    const w = wallet('p-4', opening('p-4', 0), [], [approve(entry!)]);
    expect(row(w, 'COMPENSATORY')!.remaining).toBe(0);
  });
});

describe('重複儲存不重複入帳', () => {
  const p = makePerson('p-5');
  const op = opening('p-5', 1);

  it('同一區間再存一次：被擋下，不產生第二筆', () => {
    const first = stay(p, '2026-12-24', '2026-12-29', []).entry!;
    const again = stay(p, '2026-12-24', '2026-12-29', [first]);
    expect(again.entry).toBeNull();
    expect(again.error).toContain('不重複入帳');
  });

  it('重疊區間再存：只排尚未排過的假日', () => {
    const first = stay(p, '2026-12-24', '2026-12-26', []).entry!;
    expect(first.staybehindDates).toEqual(['2026-12-25', '2026-12-26']);
    const second = stay(p, '2026-12-26', '2026-12-29', [first]).entry!;
    expect(second.staybehindDates).toEqual(['2026-12-27']);
  });

  it('同一筆重複核准（同 id 寫兩次）或兩筆含同日：存摺只計 1 次', () => {
    const e = approve(stay(p, '2026-12-24', '2026-12-29', []).entry!);
    const dupSameId = { ...e, revision: e.revision + 1 };
    const overlapOther = { ...e, id: 'CAL_SB_legacy_dup', staybehindDates: ['2026-12-26', '2026-12-27'], staybehindDays: 2 };
    expect(collectStaybehindCreditDates([e, dupSameId, overlapOther], 'p-5', 2026)).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
    const once = wallet('p-5', op, [], [e]);
    const twice = wallet('p-5', op, [], [e, dupSameId, overlapOther]);
    expect(row(twice, 'ADVANCE')!.remaining).toBe(row(once, 'ADVANCE')!.remaining);
    expect(row(twice, 'COMPENSATORY')!.remaining).toBe(row(once, 'COMPENSATORY')!.remaining);
    expect(row(once, 'ADVANCE')!.remaining).toBe(0);
    expect(row(once, 'COMPENSATORY')!.remaining).toBe(2);
  });

  it('待審中的留守也計入試算：送出第二批時不再拿同一筆預假重複抵銷', () => {
    const first = stay(p, '2026-12-24', '2026-12-26', [], { gross: 1 }).entry!; // 待審：抵 1、補 1
    const pv = previewPersonCalendarSlot({
      person: p, punishments: [], existingSchedules: [first], mode: 'STAYBEHIND',
      range: computeSelectedRangeDays('2026-12-27', '2026-12-27', false)!, today: '2026-12-18',
      advanceGrossByYear: () => 1,
    });
    expect(pv.staybehind!.totals).toEqual({ staybehindDays: 1, advanceOffsetDays: 0, compensatoryCreditDays: 1 });
  });
});

describe('角色權限：只有假參和連長可以排留守', () => {
  it('畫面能力表', () => {
    expect(can(['hr'], 'SCHEDULE_STAYBEHIND')).toBe(true);
    expect(can(['commander'], 'SCHEDULE_STAYBEHIND')).toBe(true);
    for (const r of ['manager', 'sub_manager', 'duty_officer', 'duty_nco', 'member'] as const) {
      expect(can([r], 'SCHEDULE_STAYBEHIND')).toBe(false);
    }
    expect(can(['member', 'duty_officer'], 'SCHEDULE_STAYBEHIND')).toBe(false);
  });
});

describe('排休與留守衝突：連長逐筆決定保留休假或改為留守', () => {
  const p = makePerson('p-6');
  const op = opening('p-6', 1); // 欠預假 1 日
  // 原排休：12/26（六）～12/27（日）兩日例假
  const leaveRec = {
    id: 'lv-6', personId: 'p-6', year: 2026, leaveType: 'COMFORT', status: 'APPROVED', revision: 1,
    startAt: '2026-12-26T00:00:00+08:00', endAt: '2026-12-27T23:59:59+08:00', days: 1,
  } as LeaveRecord;
  const pending = () => stay(p, '2026-12-24', '2026-12-29', [], { records: [leaveRec], gross: 1 }).entry!;

  it('送出前：12/25 直接排留守，12/26、12/27 標為衝突；試算列出全部改留守時的抵銷與補假', () => {
    const pv = previewPersonCalendarSlot({
      person: p, punishments: [], existingSchedules: [], existingRecords: [leaveRec], mode: 'STAYBEHIND',
      range: computeSelectedRangeDays('2026-12-24', '2026-12-29', false)!, today: '2026-12-18', advanceGrossByYear: () => 1,
    });
    expect(pv.blockedByOverlap).toBe(false);
    expect(pv.staybehind!.newDates).toEqual(['2026-12-25']);
    expect(pv.staybehind!.conflicts.map((c) => c.date)).toEqual(['2026-12-26', '2026-12-27']);
    expect(pv.staybehind!.totals).toEqual({ staybehindDays: 1, advanceOffsetDays: 1, compensatoryCreditDays: 0 });
    expect(pv.staybehind!.totalsIfAllConverted).toEqual({ staybehindDays: 3, advanceOffsetDays: 1, compensatoryCreditDays: 2 });
  });

  it('待審（含衝突）：原排休與存摺都不變', () => {
    const before = wallet('p-6', op, [leaveRec], []);
    const during = wallet('p-6', op, [leaveRec], [pending()]);
    expect(row(during, 'ADVANCE')!.remaining).toBe(row(before, 'ADVANCE')!.remaining);
    expect(row(during, 'COMPENSATORY')!.remaining).toBe(row(before, 'COMPENSATORY')!.remaining);
    expect(row(during, 'COMFORT')!.usedDays).toBe(row(before, 'COMFORT')!.usedDays);
  });

  it('未逐筆決定不能核定', () => {
    expect(() => applyConflictDecisions(pending(), { '2026-12-26': 'KEEP_LEAVE' })).toThrow('未決定');
  });

  it('決定一：全部保留休假 → 只入帳 12/25（抵預假 1、補假 0），原排休不變', () => {
    const e = approve(applyConflictDecisions(pending(), { '2026-12-26': 'KEEP_LEAVE', '2026-12-27': 'KEEP_LEAVE' }));
    expect(e.staybehindDates).toEqual(['2026-12-25']);
    const w = wallet('p-6', op, [leaveRec], [e]);
    expect(row(w, 'ADVANCE')!.remaining).toBe(0);
    expect(row(w, 'COMPENSATORY')!.remaining).toBe(0);
    expect(row(w, 'COMFORT')!.usedDays).toBe(1);
  });

  it('決定二：改為留守 → 3 日留守先抵預假 1、補假 2', () => {
    const e = approve(applyConflictDecisions(pending(), { '2026-12-26': 'CONVERT_TO_STAY', '2026-12-27': 'CONVERT_TO_STAY' }));
    expect(e.staybehindDates).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
    expect(e.staybehindDays).toBe(3);
    const w = wallet('p-6', op, [leaveRec], [e]);
    expect(row(w, 'ADVANCE')!.remaining).toBe(0);
    expect(row(w, 'COMPENSATORY')!.remaining).toBe(2);
  });

  it('混合決定：12/26 改留守、12/27 保留休假 → 留守 2 日（抵 1、補 1）', () => {
    const e = approve(applyConflictDecisions(pending(), { '2026-12-26': 'CONVERT_TO_STAY', '2026-12-27': 'KEEP_LEAVE' }));
    expect(e.staybehindDates).toEqual(['2026-12-25', '2026-12-26']);
    const w = wallet('p-6', op, [leaveRec], [e]);
    expect(row(w, 'COMPENSATORY')!.remaining).toBe(1);
  });

  it('重複核定同一決定不重複入帳；連長改判時依新決定重算', () => {
    const d = { '2026-12-26': 'CONVERT_TO_STAY', '2026-12-27': 'CONVERT_TO_STAY' } as const;
    const once = approve(applyConflictDecisions(pending(), d));
    const twice = approve(applyConflictDecisions(once, d));
    expect(twice.staybehindDates).toEqual(once.staybehindDates);
    expect(row(wallet('p-6', op, [leaveRec], [once, twice]), 'COMPENSATORY')!.remaining).toBe(2);
    const revised = approve(applyConflictDecisions(once, { '2026-12-26': 'KEEP_LEAVE', '2026-12-27': 'KEEP_LEAVE' }));
    expect(revised.staybehindDates).toEqual(['2026-12-25']);
  });

  it('同一衝突日再排一次留守：不再產生第二筆衝突', () => {
    const again = stay(p, '2026-12-26', '2026-12-27', [pending()], { records: [leaveRec], gross: 1 });
    expect(again.entry).toBeNull();
    expect(again.error).toContain('不重複入帳');
  });

  it('禁足期間改為留守：照排留守但不給補假', () => {
    const conf = {
      id: 'pun-6', personId: 'p-6', type: 'CONFINEMENT', status: 'ACTIVE', startDate: '2026-12-20', days: 30, executedDays: 0,
    } as unknown as Punishment;
    const e0 = stay(p, '2026-12-24', '2026-12-29', [], { records: [leaveRec], gross: 1, punishments: [conf] }).entry!;
    const e = approve(applyConflictDecisions(e0, { '2026-12-26': 'CONVERT_TO_STAY', '2026-12-27': 'CONVERT_TO_STAY' }));
    const w = wallet('p-6', op, [leaveRec], [e]);
    expect(row(w, 'ADVANCE')!.remaining).toBe(1);
    expect(row(w, 'COMPENSATORY')!.remaining).toBe(0);
  });
});
