import { describe, expect, it } from 'vitest';
import { computeResidenceWindow, resolveDepartIdentity, type DepartIdentity } from '../../src/utils/residenceTimeEngine';
import {
  buildWeeklyScheduleDraft, buildYearMonthlySummaries, validateAndApplyLeaveReport,
} from '../../src/utils/weeklyScheduleEngine';
import { allocateScheduleToDays, buildAllDailyLeaveItems, summarizeItemsByTag } from '../../src/utils/dailyLeaveAllocator';
import { buildWalletYear } from '../../src/utils/walletEngine';
import { resolveEffectiveOpening } from '../../src/utils/effectiveProfileResolver';
import { toEntry } from '../../src/utils/historyLedgerEngine';
import type { LeaveRecord, Personnel, PersonProfile, Punishment } from '../../src/types/models';

function mkPerson(id: string, over: Partial<PersonProfile> = {}, approved = true): Personnel {
  const p: PersonProfile = {
    name: '測試兵', rank: '上兵', rankTier: 'ENLISTED', serviceType: 'VOLUNTEER', department: '一排',
    gender: 'MALE', isIndigenous: false, indigenousTribe: null, residenceZone: 'LOCAL_COUNTY',
    expectedDischargeDate: '2029-06-30', commissionDate: null, nightOutTier: 'PASS_ONLY', ...over,
  };
  return {
    personId: id, rollcallPersonId: `rc-${id}`, phone: '0911222333', employmentStatus: 'ACTIVE',
    submittedProfile: p, approvedProfile: approved ? p : null, approvalStatus: approved ? 'APPROVED' : 'PENDING',
    createdByMode: 'SEED', createdBy: 'seed', accountUid: `u-${id}`, mustRefillBalancesOnReturn: false,
  };
}

describe('三級居住地時段與取消提早假覆寫／還原引擎', () => {
  it('駐地縣市(16:00~07:30)、鄰近縣市(15:00~09:00)、其他縣市(12:00~12:00，加 0.5 日順延至 18:00)', () => {
    const hl = computeResidenceWindow({
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-20', scheduledDays: 2,
      residenceZone: 'LOCAL_COUNTY', cancelEarlyLeaveApplied: false, restoredEarlyLeave: false,
    });
    expect(hl.startAt).toBe('2026-12-18T16:00:00+08:00');
    expect(hl.endAt).toBe('2026-12-21T07:30:00+08:00');

    // 起假時間依身分別：義務役一律 16:00（不管住哪裡）；志願役僅外散住駐地縣市 15:00；志願役外宿住駐地縣市 16:00；收假照居住地；取消提早假仍 08:00
    const win = (zone: 'LOCAL_COUNTY' | 'NEARBY_COUNTY' | 'FAR_COUNTY', departIdentity: DepartIdentity | null, cancel = false) => computeResidenceWindow({
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-20', scheduledDays: 2,
      residenceZone: zone, cancelEarlyLeaveApplied: cancel, restoredEarlyLeave: false, departIdentity,
    });
    expect(win('LOCAL_COUNTY', 'VOLUNTEER_PASS_ONLY').startAt).toBe('2026-12-18T15:00:00+08:00');
    expect(win('LOCAL_COUNTY', 'VOLUNTEER_PASS_ONLY').endAt).toBe('2026-12-21T07:30:00+08:00');
    expect(win('LOCAL_COUNTY', 'VOLUNTEER_STAY').startAt).toBe('2026-12-18T16:00:00+08:00');
    expect(win('FAR_COUNTY', 'VOLUNTEER_PASS_ONLY').startAt).toBe('2026-12-18T12:00:00+08:00');
    expect(win('FAR_COUNTY', 'CONSCRIPT').startAt).toBe('2026-12-18T16:00:00+08:00');
    expect(win('FAR_COUNTY', 'CONSCRIPT').endAt).toBe('2026-12-21T12:00:00+08:00');
    expect(win('NEARBY_COUNTY', 'CONSCRIPT').startAt).toBe('2026-12-18T16:00:00+08:00');
    expect(win('LOCAL_COUNTY', null).startAt).toBe('2026-12-18T16:00:00+08:00');
    expect(win('LOCAL_COUNTY', 'VOLUNTEER_PASS_ONLY', true).startAt).toBe('2026-12-19T08:00:00+08:00');
    expect(resolveDepartIdentity({ serviceType: 'CONSCRIPT', nightOutTier: 'STAY_ELIGIBLE', isApproved: true })).toBe('CONSCRIPT');
    expect(resolveDepartIdentity({ serviceType: 'VOLUNTEER', nightOutTier: 'PASS_ONLY', isApproved: true })).toBe('VOLUNTEER_PASS_ONLY');
    expect(resolveDepartIdentity({ serviceType: 'VOLUNTEER', nightOutTier: 'STAY_ELIGIBLE', isApproved: true })).toBe('VOLUNTEER_STAY');
    expect(resolveDepartIdentity({ serviceType: 'CONSCRIPT', nightOutTier: 'PASS_ONLY', isApproved: false })).toBeNull();

    const yt = computeResidenceWindow({
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-20', scheduledDays: 2,
      residenceZone: 'NEARBY_COUNTY', cancelEarlyLeaveApplied: false, restoredEarlyLeave: false,
    });
    expect(yt.startAt).toBe('2026-12-18T15:00:00+08:00');
    expect(yt.endAt).toBe('2026-12-21T09:00:00+08:00');

    const ns = computeResidenceWindow({
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-20', scheduledDays: 2,
      residenceZone: 'FAR_COUNTY', cancelEarlyLeaveApplied: false, restoredEarlyLeave: false,
    });
    expect(ns.startAt).toBe('2026-12-18T12:00:00+08:00');
    expect(ns.endAt).toBe('2026-12-21T12:00:00+08:00');

    const nsTail = computeResidenceWindow({
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-20', scheduledDays: 2.5,
      residenceZone: 'FAR_COUNTY', cancelEarlyLeaveApplied: false, restoredEarlyLeave: false,
    });
    expect(nsTail.tailHalfDayExtended).toBe(true);
    expect(nsTail.endAt).toBe('2026-12-21T16:00:00+08:00');
  });

  it('放假／收假多請半天：07:30、09:00 收改 12:00，其他縣市 12:00 收改 16:00；16:00、15:00 放改 12:00，其他縣市 12:00 放改 08:00', () => {
    const w = (zone: 'LOCAL_COUNTY' | 'NEARBY_COUNTY' | 'FAR_COUNTY', head: boolean, tail: boolean) => computeResidenceWindow({
      leaveStartDate: '2027-01-05', leaveEndDate: '2027-01-06', scheduledDays: 2 + (head ? 0.5 : 0) + (tail ? 0.5 : 0),
      residenceZone: zone, cancelEarlyLeaveApplied: false, restoredEarlyLeave: false, headHalfDay: head, departIdentity: 'VOLUNTEER_STAY',
    });
    expect(w('LOCAL_COUNTY', false, true)).toMatchObject({ startAt: '2027-01-04T16:00:00+08:00', endAt: '2027-01-07T12:00:00+08:00' });
    expect(w('NEARBY_COUNTY', false, true).endAt).toBe('2027-01-07T12:00:00+08:00');
    expect(w('FAR_COUNTY', false, true).endAt).toBe('2027-01-07T16:00:00+08:00');
    expect(w('LOCAL_COUNTY', true, false)).toMatchObject({ startAt: '2027-01-04T12:00:00+08:00', endAt: '2027-01-07T07:30:00+08:00', tailHalfDayExtended: false });
    expect(w('NEARBY_COUNTY', true, true)).toMatchObject({ startAt: '2027-01-04T12:00:00+08:00', endAt: '2027-01-07T12:00:00+08:00' });
    expect(w('FAR_COUNTY', true, false).startAt).toBe('2027-01-04T08:00:00+08:00');
    // 取消提早假期間不套用放假多請半天
    expect(computeResidenceWindow({ leaveStartDate: '2027-01-05', leaveEndDate: '2027-01-06', scheduledDays: 2.5, residenceZone: 'LOCAL_COUNTY',
      cancelEarlyLeaveApplied: true, restoredEarlyLeave: false, headHalfDay: true }).startAt).toBe('2027-01-05T08:00:00+08:00');
  });

  it('取消提早假改休假首日 08:00 放假；扣 0.5 日恢復則還原前一日提早假', () => {
    const cut = computeResidenceWindow({
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-20', scheduledDays: 2,
      residenceZone: 'FAR_COUNTY', cancelEarlyLeaveApplied: true, restoredEarlyLeave: false,
    });
    expect(cut.earlyLeaveCutTo0800).toBe(true);
    expect(cut.startAt).toBe('2026-12-19T08:00:00+08:00');
    expect(cut.endAt).toBe('2026-12-21T12:00:00+08:00');

    const restored = computeResidenceWindow({
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-20', scheduledDays: 2,
      residenceZone: 'FAR_COUNTY', cancelEarlyLeaveApplied: true, restoredEarlyLeave: true,
    });
    expect(restored.earlyLeaveCutTo0800).toBe(false);
    expect(restored.startAt).toBe('2026-12-18T12:00:00+08:00');
  });
});

describe('假參排週表、未核定保底、處罰套用與弟兄回報防洗假', () => {
  it('未核定人員排休一律套用駐地縣市保底時段（16:00~07:30）', () => {
    const unapproved = mkPerson('p-un', { residenceZone: 'FAR_COUNTY' }, false);
    const { entry, errors } = buildWeeklyScheduleDraft({
      weekStart: '2026-12-14', person: unapproved, punishments: [], mode: 'LEAVE',
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-20', scheduledDays: 2,
      regularHolidayDays: 2, staybehindDays: 0, staybehindReason: '', today: '2026-12-17',
    });
    expect(errors).toEqual([]);
    expect(entry!.startAt).toBe('2026-12-18T16:00:00+08:00');
    expect(entry!.endAt).toBe('2026-12-21T07:30:00+08:00');
  });

  it('禁足期間不可排一般例假休假；取消提早假自動套用 08:00 起假並可用補假 0.5 日免事由恢復', () => {
    const person = mkPerson('p1', { residenceZone: 'NEARBY_COUNTY' });
    const conf: Punishment = {
      id: 'c1', personId: 'p1', type: 'CONFINEMENT', status: 'ACTIVE', reason: '違規',
      startDate: '2026-12-15', days: 7, endDate: null, count: null, remainingCount: null, executedDays: 0, liftReason: null,
    };
    const bad = buildWeeklyScheduleDraft({
      weekStart: '2026-12-14', person, punishments: [conf], mode: 'LEAVE',
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-20', scheduledDays: 2,
      regularHolidayDays: 2, staybehindDays: 0, staybehindReason: '', today: '2026-12-17',
    });
    expect(bad.errors.join()).toMatch(/未執行禁足/);

    const cel: Punishment = {
      id: 'cel1', personId: 'p1', type: 'CANCEL_EARLY_LEAVE', status: 'ACTIVE', reason: '內務不整',
      startDate: '2026-12-15', days: null, endDate: null, count: 2, remainingCount: 2, executedDays: 0, liftReason: null,
    };
    const draft = buildWeeklyScheduleDraft({
      weekStart: '2026-12-14', person, punishments: [cel], mode: 'LEAVE',
      leaveStartDate: '2026-12-19', leaveEndDate: '2026-12-21', scheduledDays: 3,
      regularHolidayDays: 2, staybehindDays: 0, staybehindReason: '', today: '2026-12-17',
    });
    expect(draft.entry!.status).toBe('AWAITING_REPORT');
    expect(draft.entry!.nonRegularDays).toBe(1);
    expect(draft.entry!.startAt).toBe('2026-12-19T08:00:00+08:00');

    const wallet = buildWalletYear({
      personId: 'p1', year: 2026, history: [], records: [],
      opening: resolveEffectiveOpening({
        personId: 'p1', year: 2026, comfortQuota: 7,
        carryIn: { compensatory: 1, honor: 0, advanceDebt: 0 }, carryInSource: 'TRANSFER_IN', status: 'APPROVED',
      }),
      isIndigenous: false,
    });

    // 防洗假：應核銷 1 日卻只報 0.5 日 → 擋下
    const wash = validateAndApplyLeaveReport({
      entry: draft.entry!, person, allocations: [{ leaveType: 'COMFORT', days: 0.5, reason: '' }],
      restoreEarlyLeave: null, wallet, lockAdvanceLeave: false,
    });
    expect(wash.errors.join()).toMatch(/嚴格等於非例假天數/);

    // 動用預假未填事由或觸發退伍欠假鎖定 → 擋下
    const lockedAdv = validateAndApplyLeaveReport({
      entry: draft.entry!, person, allocations: [{ leaveType: 'ADVANCE', days: 1, reason: '家中有事' }],
      restoreEarlyLeave: null, wallet, lockAdvanceLeave: true,
    });
    expect(lockedAdv.errors.join()).toMatch(/預假申請已鎖定/);

    // 總帳守恆（慰假 1 日）＋補假扣 0.5 日免事由恢復提早假 → 通過並還原前一日 15:00 起假
    const ok = validateAndApplyLeaveReport({
      entry: draft.entry!, person, allocations: [{ leaveType: 'COMFORT', days: 1, reason: '' }],
      restoreEarlyLeave: { leaveType: 'COMPENSATORY', days: 0.5, reason: '' }, wallet, lockAdvanceLeave: false,
    });
    expect(ok.errors).toEqual([]);
    expect(ok.updated!.status).toBe('PENDING_HR');
    expect(ok.updated!.startAt).toBe('2026-12-18T15:00:00+08:00');
  });

  it('[年] 視角月份摘要卡與跨週／跨月／跨年逐日拆分：按實際休假日期分到各週、各月、各年，不整筆算在首日', () => {
    const hSummary = toEntry({ personId: 'p1', year: 2026, leaveType: 'COMFORT', kind: 'SUMMARY', days: 8, startDate: null, endDate: null, note: '' }, 'IMPORT');
    const hCrossMonth = toEntry({ personId: 'p1', year: 2026, leaveType: 'COMPENSATORY', kind: 'DETAIL', days: 3, startDate: '2026-01-30', endDate: '2026-02-01', note: '跨月請3天' }, 'IMPORT');
    const person = mkPerson('p1');

    // 跨週且跨月、跨年排假：2026-12-26(六) ～ 2027-01-01(五) 共 7 日（週末例假 2 日＋慰假 3 日＋補假 2 日）
    const crossSched = {
      ...buildWeeklyScheduleDraft({
        weekStart: '2026-12-21', person, punishments: [], mode: 'LEAVE',
        leaveStartDate: '2026-12-26', leaveEndDate: '2027-01-01', scheduledDays: 7,
        regularHolidayDays: 2, staybehindDays: 0, staybehindReason: '', today: '2026-12-17',
      }).entry!,
      status: 'APPROVED' as const,
      allocations: [
        { leaveType: 'COMFORT' as const, days: 3, reason: '' },
        { leaveType: 'COMPENSATORY' as const, days: 2, reason: '' },
      ],
    };

    const perDay = allocateScheduleToDays(crossSched);
    expect(perDay.map((d) => `${d.date}:${d.tag}:${d.days}`)).toEqual([
      '2026-12-26:REGULAR:1',
      '2026-12-27:REGULAR:1',
      '2026-12-28:COMFORT:1',
      '2026-12-29:COMFORT:1',
      '2026-12-30:COMFORT:1',
      '2026-12-31:COMPENSATORY:1',
      '2027-01-01:COMPENSATORY:1',
    ]);

    // 跨週拆分：12/21~12/27 週僅計 2 日（例假 2 日）；12/28~01/03 週計 5 日（慰假 3 日＋補假 2 日）
    const allItems = buildAllDailyLeaveItems([crossSched], [], [hSummary, hCrossMonth]);
    const week1 = allItems.filter((i) => i.date >= '2026-12-21' && i.date <= '2026-12-27');
    const week2 = allItems.filter((i) => i.date >= '2026-12-28' && i.date <= '2027-01-03');
    expect(summarizeItemsByTag(week1)).toEqual([{ tag: 'REGULAR', label: '例假', days: 2 }]);
    expect(summarizeItemsByTag(week2)).toEqual([
      { tag: 'COMFORT', label: '慰勞假', days: 3 },
      { tag: 'COMPENSATORY', label: '補假', days: 2 },
    ]);

    const linkedRec2026: LeaveRecord = {
      id: 'WSR_2026', personId: 'p1', year: 2026, leaveType: 'COMFORT',
      startAt: '2026-12-28T00:00:00+08:00', endAt: '2026-12-30T23:59:59+08:00', days: 3,
      status: 'APPROVED', revision: 1, sourceScheduleId: crossSched.id,
    };
    const cards2026 = buildYearMonthlySummaries(2026, [crossSched], [linkedRec2026], [hSummary, hCrossMonth]);
    expect(cards2026).toHaveLength(12);
    // 2026/01/30~02/01 共 3 日拆分：1月計 2 日、2月計 1 日（無日期之年度合計 hSummary 不虛構月份）
    expect(cards2026[0].leaveDays).toBe(2);
    expect(cards2026[1].leaveDays).toBe(1);
    // 2026/12/26~2027/01/01 共 7 日拆分：2026 年 12 月僅計 6 日（例假2＋慰假3＋補假1），2027 年 1 月計 1 日（補假1）
    expect(cards2026[11].leaveDays).toBe(6);
    const cards2027 = buildYearMonthlySummaries(2027, [crossSched], [linkedRec2026], [hSummary, hCrossMonth]);
    expect(cards2027[0].leaveDays).toBe(1);
    expect(cards2027[0].byTag).toEqual([{ tag: 'COMPENSATORY', label: '補假', days: 1 }]);
  });
});
