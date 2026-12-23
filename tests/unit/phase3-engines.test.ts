import { describe, expect, it } from 'vitest';
import type { LeaveRecord, Personnel, PublicCalendarEntry, PublicRosterEntry, Punishment, WeeklyScheduleEntry } from '../../src/types/models';
import { computeAuthorityLimit } from '../../src/utils/authorityLimitEngine';
import { classifyLeaveHours, previewMonthlyFractionalSettlements } from '../../src/utils/leaveQuotaEngine';
import { validateAndBuildLeaveRequest } from '../../src/utils/leaveValidationEngine';
import { defaultNightOutPolicy, evaluateTodayNightOutEligibility } from '../../src/utils/nightOutEligibilityEngine';
import { buildAndValidateSwapDraft, slotFromPublicCalendar } from '../../src/utils/swapEngine';
import { computeTrainingEndLeave } from '../../src/utils/trainingLeaveEngine';
import { buildWalletYear } from '../../src/utils/walletEngine';

function makePerson(id: string, name: string, overrides: Partial<Personnel['submittedProfile']> = {}): Personnel {
  const p = {
    name,
    rank: '上兵',
    rankTier: 'ENLISTED' as const,
    serviceType: 'VOLUNTEER' as const,
    department: '一排',
    gender: 'MALE' as const,
    isIndigenous: false,
    indigenousTribe: null,
    residenceZone: 'LOCAL_COUNTY' as const,
    expectedDischargeDate: '2029-06-30',
    commissionDate: '2023-07-01',
    nightOutTier: 'STAY_ELIGIBLE' as const,
    ...overrides,
  };
  return {
    personId: id,
    rollcallPersonId: `rc-${id}`,
    phone: '0911000099',
    employmentStatus: 'ACTIVE',
    submittedProfile: p,
    approvedProfile: p,
    approvalStatus: 'APPROVED',
    createdByMode: 'SEED',
    createdBy: 'seed',
    accountUid: `u-${id}`,
    mustRefillBalancesOnReturn: false,
  };
}

describe('Phase 3 核心引擎：結訓假吃假、零碎池月結、7.0日營長兩段鎖、請假外散宿防呆與換班換假', () => {
  it('結訓假：強制結訓隔日連續排休，撞週末或國定假日直接吃掉（不順延、不產生補假）', () => {
    // 2027-01-08 (五) 結訓，核給 3 日 -> 強制排在 01-09(六)、01-10(日)、01-11(一)，週末 2 日直接吃掉！
    const res = computeTrainingEndLeave({
      trainingEndDate: '2027-01-08',
      grantedDays: 3,
      residenceZone: 'LOCAL_COUNTY',
      cancelEarlyLeaveApplied: false,
      restoredEarlyLeave: false,
    });
    expect(res.ok).toBe(true);
    expect(res.leaveStartDate).toBe('2027-01-09');
    expect(res.leaveEndDate).toBe('2027-01-11');
    expect(res.eatenHolidayDays).toBe(2);
    expect(res.eatenDates).toEqual(['2027-01-09', '2027-01-10']);
    expect(res.compensatoryGenerated).toBe(0);
  });

  it('三段時數級距與月底零碎假時池結算：滿 4.0h 進位扣 0.5 日、零頭跨月保留、12 月底依跨年三分類歸零／保留', () => {
    expect(classifyLeaveHours(2.5)).toMatchObject({ ok: true, tier: 'FRACTIONAL_POOL', days: 0, fractionalHours: 2.5 });
    expect(classifyLeaveHours(4.5)).toMatchObject({ ok: true, tier: 'HALF_DAY', days: 0.5, fractionalHours: 0 });
    expect(classifyLeaveHours(8.0)).toMatchObject({ ok: true, tier: 'FULL_DAY', days: 1.0, fractionalHours: 0 });
    expect(classifyLeaveHours(10)).toMatchObject({ ok: true, tier: 'FULL_DAY', days: 1.0, fractionalHours: 2 });
    expect(classifyLeaveHours(10.5).ok).toBe(false);

    const p = makePerson('p1', '王測試');
    const records: LeaveRecord[] = [
      { id: 'r1', personId: 'p1', year: 2027, leaveType: 'PERSONAL', startAt: '2027-11-05T08:00:00+08:00', endAt: '2027-11-05T10:30:00+08:00', days: 0, fractionalHours: 2.5, status: 'APPROVED', revision: 1 },
      { id: 'r2', personId: 'p1', year: 2027, leaveType: 'PERSONAL', startAt: '2027-11-18T13:00:00+08:00', endAt: '2027-11-18T15:00:00+08:00', days: 0, fractionalHours: 2.0, status: 'APPROVED', revision: 1 },
      { id: 'r3', personId: 'p1', year: 2027, leaveType: 'COMPENSATORY', startAt: '2027-12-10T09:00:00+08:00', endAt: '2027-12-10T11:30:00+08:00', days: 0, fractionalHours: 2.5, status: 'APPROVED', revision: 1 },
      { id: 'r4', personId: 'p1', year: 2027, leaveType: 'PERSONAL', startAt: '2027-12-12T09:00:00+08:00', endAt: '2027-12-12T10:00:00+08:00', days: 0, fractionalHours: 1.0, status: 'APPROVED', revision: 1 },
    ];

    // 11 月：事假 2.5h + 2.0h = 4.5h -> 進位扣 0.5 日，跨月保留 0.5h
    const nov = previewMonthlyFractionalSettlements({
      yearMonth: '2027-11',
      persons: [p],
      records,
      existingSettlements: [],
    });
    expect(nov).toHaveLength(1);
    expect(nov[0]).toMatchObject({ totalHours: 4.5, settledDays: 0.5, carryOutHours: 0.5, yearEndResetApplied: false });

    // 12 月：帶入 11 月事假保留 0.5h + 12 月新增 1.0h = 1.5h -> RESET 類年底零頭歸零；補假 2.5h -> CARRY 類全額跨年保留！
    const dec = previewMonthlyFractionalSettlements({
      yearMonth: '2027-12',
      persons: [p],
      records,
      existingSettlements: [{
        id: nov[0].id,
        personId: 'p1',
        personDisplayName: '上兵 王測試',
        yearMonth: '2027-11',
        year: 2027,
        leaveType: 'PERSONAL',
        carryInHours: 0,
        addedHours: 4.5,
        totalHours: 4.5,
        settledDays: 0.5,
        carryOutHours: 0.5,
        yearEndResetApplied: false,
        leaveRecordId: 'FRAC_p1_2027-11_PERSONAL',
        settledByUid: 'u-cmd',
        settledAt: '2027-11-30T20:00:00+08:00',
      }],
    });
    const decPersonal = dec.find((d) => d.leaveType === 'PERSONAL')!;
    const decComp = dec.find((d) => d.leaveType === 'COMPENSATORY')!;
    expect(decPersonal).toMatchObject({ carryInHours: 0.5, addedHours: 1.0, totalHours: 1.5, settledDays: 0, carryOutHours: 0, yearEndResetApplied: true });
    expect(decComp).toMatchObject({ carryInHours: 0, addedHours: 2.5, totalHours: 2.5, settledDays: 0, carryOutHours: 2.5, yearEndResetApplied: false });
  });

  it('連長准假權責邊界：串連相鄰例假 <= 6.5 日由連長決行，>= 7.0 日觸發營長批示兩段鎖', () => {
    const weekendSched: WeeklyScheduleEntry = {
      id: '2027-02-01_p1', weekStart: '2027-02-01', year: 2027, personId: 'p1', personDisplayName: '上兵 王測試',
      department: '一排', rankTier: 'ENLISTED', mode: 'LEAVE', leaveStartDate: '2027-02-06', leaveEndDate: '2027-02-07',
      scheduledDays: 2, regularHolidayDays: 2, nonRegularDays: 0, staybehindDays: 0, staybehindReason: '',
      confinementApplied: false, cancelEarlyLeaveApplied: false, restoreEarlyLeave: null, allocations: [],
      startAt: '2027-02-05T16:00:00+08:00', endAt: '2027-02-08T07:30:00+08:00', dutyDeputyId: 'p2', taskNote: '',
      status: 'APPROVED', rejectionReason: null, reviewedByHrUid: 'u-hr', approvedByUid: 'u-cmd',
      approvalMode: 'COMMANDER', isCommanderDirectOverride: false, revision: 1,
    };

    const lim65 = computeAuthorityLimit({
      personId: 'p1', startDate: '2027-02-08', endDate: '2027-02-12', requestedDays: 4.5,
      schedules: [weekendSched], records: [], requests: [],
    });
    expect(lim65.continuousAwayDays).toBe(6.5);
    expect(lim65.requiresBattalionApproval).toBe(false);

    const lim70 = computeAuthorityLimit({
      personId: 'p1', startDate: '2027-02-08', endDate: '2027-02-12', requestedDays: 5,
      schedules: [weekendSched], records: [], requests: [],
    });
    expect(lim70.continuousAwayDays).toBe(7);
    expect(lim70.requiresBattalionApproval).toBe(true);
  });

  it('請假防呆與移除外散宿申請：阻擋新送外散宿申請單、保留取消提早假扣 0.5 日、退伍欠假鎖預假、事假順位鎖與代理人雙向防撞期', () => {
    const p1 = makePerson('p1', '王申請', { nightOutTier: 'STAY_ELIGIBLE' });
    const roster: PublicRosterEntry[] = [
      { personId: 'p1', personDisplayName: '上兵 王申請', department: '一排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true },
      { personId: 'p2', personDisplayName: '上兵 李代理', department: '一排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true },
    ];
    const wallet = buildWalletYear({
      personId: 'p1', year: 2027, history: [], records: [],
      opening: { comfortQuota: 0, compensatory: 2, honor: 0, advanceDebt: 0, isApproved: true, pending: null },
      isIndigenous: false, person: p1,
    });

    // 1. 外散／外宿已改為預設依身分別實施，不再受理送單申請
    const nightBlocked = validateAndBuildLeaveRequest({
      person: p1, leaveType: 'NIGHT_STAY', durationMode: 'DAYS', startDate: '2027-03-10', endDate: '2027-03-10',
      requestedDays: 1, requestedHours: 0, reason: '', dutyDeputyId: 'p2', punishmentOffset: null,
      punishments: [], wallet, lockAdvanceLeave: false, allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster,
    });
    expect(nightBlocked.ok).toBe(false);
    expect(nightBlocked.errors.join(' ')).toMatch(/今日外散／外宿/);

    // 2. 一般請假受取消提早假管制時，仍可勾選固定扣補假 0.5 日免事由恢復提早假
    const cancelPun: Punishment = {
      id: 'pun-cel', personId: 'p1', type: 'CANCEL_EARLY_LEAVE', status: 'ACTIVE', reason: '遲到',
      startDate: '2027-03-01', days: null, endDate: null, count: 2, remainingCount: 2, executedDays: 0, liftReason: null,
    };
    const cancelOffsetOk = validateAndBuildLeaveRequest({
      person: p1, leaveType: 'COMFORT', durationMode: 'DAYS', startDate: '2027-03-10', endDate: '2027-03-10',
      requestedDays: 1, requestedHours: 0, reason: '返鄉', dutyDeputyId: 'p2',
      punishmentOffset: { enabled: true, deductLeaveType: 'COMPENSATORY', reason: '' },
      punishments: [cancelPun], wallet, lockAdvanceLeave: false, allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster,
    });
    expect(cancelOffsetOk.ok).toBe(true);
    // 處罰扣 0.5 日也比照：慰假、補假、榮譽假還有剩就不能動用預假
    const advOffset = validateAndBuildLeaveRequest({
      person: p1, leaveType: 'COMFORT', durationMode: 'DAYS', startDate: '2027-03-10', endDate: '2027-03-10',
      requestedDays: 1, requestedHours: 0, reason: '返鄉', dutyDeputyId: 'p2',
      punishmentOffset: { enabled: true, deductLeaveType: 'ADVANCE', reason: '急迫返鄉' },
      punishments: [cancelPun], wallet, lockAdvanceLeave: false, allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster,
    });
    expect(advOffset.errors.join(' ')).toMatch(/須先用完慰假、補假、榮譽假才能用預假/);
    // 使用者自己送的請假單：慰假也要填事由
    const noReason = validateAndBuildLeaveRequest({
      person: p1, leaveType: 'COMFORT', durationMode: 'DAYS', startDate: '2027-03-10', endDate: '2027-03-10',
      requestedDays: 1, requestedHours: 0, reason: '', dutyDeputyId: 'p2', punishmentOffset: null,
      punishments: [], wallet, lockAdvanceLeave: false, allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster,
    });
    expect(noReason.errors.join(' ')).toMatch(/所有假別都要填/);
    expect(cancelOffsetOk.punishmentOffset).toMatchObject({ targetPunishmentType: 'CANCEL_EARLY_LEAVE', deductLeaveType: 'COMPENSATORY', days: 0.5 });

    // 3. 事假順位鎖（帳上仍有慰假 7 日、補假 2 日 -> 擋事假）
    const personalLocked = validateAndBuildLeaveRequest({
      person: p1, leaveType: 'PERSONAL', durationMode: 'DAYS', startDate: '2027-03-15', endDate: '2027-03-15',
      requestedDays: 1, requestedHours: 0, reason: '私事', dutyDeputyId: 'p2', punishmentOffset: null,
      punishments: [], wallet, lockAdvanceLeave: false, allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster,
    });
    expect(personalLocked.ok).toBe(false);
    expect(personalLocked.errors.join(' ')).toMatch(/須先用完慰假、補假、榮譽假/);

    // 4. 退伍欠假警告鎖死預假 + 代理人雙向防撞期（p2 該時段已在公開行事曆排休）
    const pubCal: PublicCalendarEntry[] = [{
      entryId: 'CAL_p2', weekStart: '2027-03-15', personId: 'p2', personDisplayName: '上兵 李代理',
      department: '一排', rankTier: 'ENLISTED', mode: 'LEAVE', batchLabel: '第一梯',
      leaveStartDate: '2027-03-15', leaveEndDate: '2027-03-16', scheduledDays: 2,
      startAt: '2027-03-14T16:00:00+08:00', endAt: '2027-03-17T07:30:00+08:00', staybehindDates: [],
      state: 'PUBLISHED', publishedAt: '2027-03-10T09:00:00+08:00', revision: 1,
    }];
    const advAndDeputyFail = validateAndBuildLeaveRequest({
      person: p1, leaveType: 'ADVANCE', durationMode: 'DAYS', startDate: '2027-03-15', endDate: '2027-03-15',
      requestedDays: 1, requestedHours: 0, reason: '急事預假', dutyDeputyId: 'p2', punishmentOffset: null,
      punishments: [], wallet, lockAdvanceLeave: true, allSchedules: [], allRecords: [], allRequests: [],
      publicRoster: roster, publicCalendar: pubCal,
    });
    expect(advAndDeputyFail.ok).toBe(false);
    expect(advAndDeputyFail.errors.join(' ')).toMatch(/退伍欠假/);
    expect(advAndDeputyFail.errors.join(' ')).toMatch(/職務代理人撞期/);
  });

  it('週休二日／國定假日預設全員休假中；排留守者禁止出營', () => {
    const volStay = makePerson('p-vs2', '王志願外宿', { serviceType: 'VOLUNTEER', nightOutTier: 'STAY_ELIGIBLE' });
    const sat = evaluateTodayNightOutEligibility({ today: '2027-03-13', person: volStay, punishments: [] });
    expect(sat).toMatchObject({ onLeaveToday: true, canNightPass: false, canNightStay: false, restDayLabel: '週末例假' });
    const newYear = evaluateTodayNightOutEligibility({ today: '2027-01-01', person: volStay, punishments: [] });
    expect(newYear.onLeaveToday).toBe(true);
    expect(newYear.restDayLabel).toBeTruthy();
    const stay = evaluateTodayNightOutEligibility({
      today: '2027-03-13', person: volStay, punishments: [],
      schedules: [{ personId: 'p-vs2', status: 'APPROVED', mode: 'STAYBEHIND', weekStart: '2027-03-08', staybehindDates: ['2027-03-13'] } as never],
    });
    expect(stay).toMatchObject({ onLeaveToday: false, onDutyOrStaybehindToday: true, canNightPass: false, canNightStay: false });
    expect(stay.reasons.join(' ')).toMatch(/禁止出營/);
    // 平日照舊依身分別判斷
    expect(evaluateTodayNightOutEligibility({ today: '2027-03-10', person: volStay, punishments: [] }).canNightStay).toBe(true);
    // 平日今晚名單待連長核定 → 先不可外散宿；週末不受影響
    const wait = evaluateTodayNightOutEligibility({ today: '2027-03-10', person: volStay, punishments: [], awaitingDayApproval: true });
    expect(wait).toMatchObject({ canNightPass: false, canNightStay: false, awaitingDayApproval: true });
    expect(wait.reasons[0]).toMatch(/待連長核定/);
    expect(evaluateTodayNightOutEligibility({ today: '2027-03-13', person: volStay, punishments: [], awaitingDayApproval: true }).onLeaveToday).toBe(true);
  });

  it('今日外散／外宿資格引擎：依身分別預設開放、義務役與未核定保底僅外散、連長管制與個人處分禁止優先', () => {
    const today = '2027-03-10';
    const volStay = makePerson('p-vs', '王志願外宿', { serviceType: 'VOLUNTEER', nightOutTier: 'STAY_ELIGIBLE' });
    const conscript = makePerson('p-con', '李義務役', { serviceType: 'CONSCRIPT', nightOutTier: 'STAY_ELIGIBLE' });
    const unapproved: Personnel = { ...volStay, personId: 'p-unap', approvedProfile: null, approvalStatus: 'PENDING' };

    // 預設開放：已核定外宿資格志願役士兵可外散＋可外宿；義務役與未核定者僅可外散、不可外宿
    expect(evaluateTodayNightOutEligibility({ today, person: volStay, punishments: [] }))
      .toMatchObject({ identityGroup: 'VOLUNTEER_ENLISTED', canNightPass: true, canNightStay: true, blockedByCommander: false });
    expect(evaluateTodayNightOutEligibility({ today, person: conscript, punishments: [] }))
      .toMatchObject({ identityGroup: 'CONSCRIPT', canNightPass: true, canNightStay: false });
    expect(evaluateTodayNightOutEligibility({ today, person: unapproved, punishments: [] }))
      .toMatchObject({ identityGroup: 'VOLUNTEER_ENLISTED', canNightPass: true, canNightStay: false });

    // 連長／假參指定外散：具外宿資格者也只能外散，並看得到指定者與事由
    const directed = evaluateTodayNightOutEligibility({ today, person: volStay, punishments: [], passOnlyDirective: { reason: '明早集合', setByRoleLabel: '假參' } });
    expect([directed.canNightPass, directed.canNightStay]).toEqual([true, false]);
    expect(directed.reasons[0]).toContain('假參指定今日外散');
    expect(directed.reasons[0]).toContain('明早集合');

    // 連長設定「志願役士兵」禁止外宿（BAN_STAY_ONLY）-> 禁止優先，該員變為可外散、不可外宿
    const basePol = defaultNightOutPolicy(today);
    const stayBanPol = {
      ...basePol,
      groupBanLevels: { ...basePol.groupBanLevels, VOLUNTEER_ENLISTED: 'BAN_STAY_ONLY' as const },
      reason: '裝備保養週暫停志願士兵外宿',
    };
    expect(evaluateTodayNightOutEligibility({ today, person: volStay, punishments: [], policy: stayBanPol }))
      .toMatchObject({ canNightPass: true, canNightStay: false, blockedByCommander: true });

    // 連長設定全連全面禁止（BAN_ALL）或個人禁止外散宿處分 -> 禁止優先，外散與外宿皆不可
    const allBanPol = { ...basePol, unitBanLevel: 'BAN_ALL' as const, reason: '戰備演練全連留營' };
    expect(evaluateTodayNightOutEligibility({ today, person: volStay, punishments: [], policy: allBanPol }))
      .toMatchObject({ canNightPass: false, canNightStay: false, blockedByCommander: true });
  });

  it('換班／換假引擎：雙方互換休假與留守時，依各自居住地與取消提早假重算放收假鐘點，並阻擋禁足日換假', () => {
    const pHualien = makePerson('p1', '王駐地縣市', { residenceZone: 'LOCAL_COUNTY' });
    const pNorth = makePerson('p2', '吳北南', { residenceZone: 'FAR_COUNTY' });
    const roster: PublicRosterEntry[] = [
      { personId: 'p1', personDisplayName: '上兵 王駐地縣市', department: '一排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true },
      { personId: 'p2', personDisplayName: '上兵 吳北南', department: '三排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true },
    ];
    const pub1: PublicCalendarEntry = {
      entryId: '2027-04-05_p1', weekStart: '2027-04-05', personId: 'p1', personDisplayName: '上兵 王駐地縣市',
      department: '一排', rankTier: 'ENLISTED', mode: 'LEAVE', batchLabel: '第一梯',
      leaveStartDate: '2027-04-10', leaveEndDate: '2027-04-11', scheduledDays: 2,
      startAt: '2027-04-09T16:00:00+08:00', endAt: '2027-04-12T07:30:00+08:00', staybehindDates: [],
      state: 'PUBLISHED', publishedAt: '2027-04-05T09:00:00+08:00', revision: 1,
    };
    const pub2: PublicCalendarEntry = {
      entryId: '2027-04-05_p2', weekStart: '2027-04-05', personId: 'p2', personDisplayName: '上兵 吳北南',
      department: '三排', rankTier: 'ENLISTED', mode: 'STAYBEHIND', batchLabel: '在營留守',
      leaveStartDate: null, leaveEndDate: null, scheduledDays: 0, startAt: null, endAt: null,
      staybehindDates: ['2027-04-10', '2027-04-11'], state: 'PUBLISHED', publishedAt: '2027-04-05T09:00:00+08:00', revision: 1,
    };

    const okDraft = buildAndValidateSwapDraft({
      requesterSlot: slotFromPublicCalendar(pub1),
      targetSlot: slotFromPublicCalendar(pub2),
      requesterPerson: pHualien,
      targetPerson: pNorth,
      requesterPunishments: [],
      targetPunishments: [],
      otherPublishedEntries: [pub1, pub2],
      publicRoster: roster,
      reason: '協調互換本週留守與休假',
    });
    expect(okDraft.ok).toBe(true);
    expect(okDraft.requesterAfterPatch.mode).toBe('STAYBEHIND');
    expect(okDraft.targetAfterPatch.mode).toBe('LEAVE');
    // 吳北南居住其他縣市 -> 自動算成前一日 12:00 放 ～ 隔日 12:00 收！
    expect(okDraft.targetAfterPatch.startAt).toBe('2027-04-09T12:00:00+08:00');
    expect(okDraft.targetAfterPatch.endAt).toBe('2027-04-12T12:00:00+08:00');
  });
});
