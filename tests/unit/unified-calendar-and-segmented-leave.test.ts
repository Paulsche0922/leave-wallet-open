import { describe, expect, it } from 'vitest';
import type { LeaveRecord, LeaveRequest, OpeningBalance, Personnel, PublicRosterEntry, WeeklyScheduleEntry } from '../../src/types/models';
import { groupDraftScheduleBlocks, nextAutoBlockLabel } from '../../src/utils/publicCalendarProjection';
import { allocateScheduleToDays, buildAllDailyLeaveItems } from '../../src/utils/dailyLeaveAllocator';
import { buildDutyDaySnapshot, formatDutyReportText } from '../../src/utils/dutyReportEngine';
import { resolveEffectiveOpening } from '../../src/utils/effectiveProfileResolver';
import {
  classifyRegularHolidaysInRange, getNationalHoliday, getRegularHolidayInfo, isNationalHolidayYmd,
} from '../../src/utils/nationalHolidays';
import {
  defaultNightOutPolicy, evaluateTodayNightOutEligibility, type DutyNightOutBan,
} from '../../src/utils/nightOutEligibilityEngine';
import { intervalsOverlap } from '../../src/utils/overlapAndDeputyChecker';
import { can } from '../../src/utils/rbacGuard';
import { buildInitialSegmentsForRange, evaluateSegmentedLeavePlan } from '../../src/utils/segmentedLeaveEngine';
import {
  buildCalendarSlotEntry, computeRangeFromStartAndDays, computeSelectedRangeDays, previewPersonCalendarSlot,
} from '../../src/utils/unitCalendarEngine';
import { buildWalletYear } from '../../src/utils/walletEngine';

function makePerson(pid: string, name: string, zone: 'LOCAL_COUNTY' | 'NEARBY_COUNTY' | 'FAR_COUNTY' = 'LOCAL_COUNTY'): Personnel {
  const profile = {
    name, rank: '上兵', rankTier: 'ENLISTED' as const, serviceType: 'VOLUNTEER' as const,
    department: '一排', gender: 'MALE' as const, isIndigenous: false, indigenousTribe: null,
    residenceZone: zone, expectedDischargeDate: '2029-12-31', commissionDate: '2023-07-01',
    nightOutTier: 'STAY_ELIGIBLE' as const,
  };
  return {
    personId: pid, rollcallPersonId: `rc-${pid}`, phone: '0911000888', employmentStatus: 'ACTIVE',
    submittedProfile: profile, approvedProfile: profile, approvalStatus: 'APPROVED',
    createdByMode: 'SEED', createdBy: 'seed', accountUid: `u-${pid}`, mustRefillBalancesOnReturn: false,
  };
}

const roster: PublicRosterEntry[] = [
  { personId: 'p-1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true },
  { personId: 'p-2', personDisplayName: '中士 張班長', department: '一排', rankTier: 'NCO', employmentStatus: 'ACTIVE', isApproved: true },
];

function makeWallet(comfortAvailable: number, compensatory: number) {
  const person = makePerson('p-1', '王小明', 'LOCAL_COUNTY'); // 2023-07-01 任官 → 2027 自動計算額度 14 日
  const usedBefore = Math.max(0, 14 - comfortAvailable);
  const priorRecs: LeaveRecord[] = usedBefore > 0
    ? [{ id: 'prior-c', personId: 'p-1', year: 2027, leaveType: 'COMFORT', startAt: '2027-01-05T16:00:00+08:00', endAt: '2027-01-08T07:30:00+08:00', days: usedBefore, status: 'APPROVED', revision: 1 }]
    : [];
  const op: OpeningBalance = {
    personId: 'p-1', year: 2027, comfortQuota: 0,
    carryIn: { compensatory, honor: 0, advanceDebt: 0 }, carryInSource: 'CARRYOVER_CONFIRMED', status: 'APPROVED',
  };
  return buildWalletYear({
    personId: 'p-1', year: 2027, history: [], records: priorRecs, opening: resolveEffectiveOpening(op), isIndigenous: false, rules: {}, person,
  });
}

describe('統一月行事曆：角色權限分流與排週表先選天數', () => {
  it('排週表（SCHEDULE_WEEK）限假參與連長；排留守僅限假參／連長，代填開放假參／管理者／連長', () => {
    expect(can(['hr'], 'SCHEDULE_WEEK')).toBe(true);
    expect(can(['commander'], 'SCHEDULE_WEEK')).toBe(true);
    expect(can(['manager'], 'SCHEDULE_WEEK')).toBe(false);
    expect(can(['sub_manager'], 'SCHEDULE_WEEK')).toBe(false);
    expect(can(['member'], 'SCHEDULE_WEEK')).toBe(false);
    expect(can(['duty_officer'], 'SCHEDULE_WEEK')).toBe(false);

    expect(can(['hr'], 'SCHEDULE_STAYBEHIND')).toBe(true);
    expect(can(['manager'], 'SCHEDULE_STAYBEHIND')).toBe(false); // 排留守僅限假參／連長
    expect(can(['commander'], 'SCHEDULE_STAYBEHIND')).toBe(true);
    expect(can(['sub_manager'], 'SCHEDULE_STAYBEHIND')).toBe(false);
    expect(can(['member'], 'SCHEDULE_STAYBEHIND')).toBe(false);
  });

  it('先選放幾天 → 點月曆起假日期：精準換算起訖區間、尾端 +0.5 日與非例假天數', () => {
    const rHalf = computeRangeFromStartAndDays('2027-02-12', 0.5)!;
    expect(rHalf).toMatchObject({ startDate: '2027-02-12', endDate: '2027-02-12', scheduledDays: 0.5, nonRegularDays: 0.5 });

    const r2 = computeRangeFromStartAndDays('2027-02-13', 2)!;
    expect(r2).toMatchObject({ startDate: '2027-02-13', endDate: '2027-02-14', scheduledDays: 2, weekendDays: 2, nonRegularDays: 0 });

    const r25 = computeRangeFromStartAndDays('2027-02-13', 2.5)!;
    expect(r25).toMatchObject({ startDate: '2027-02-13', endDate: '2027-02-14', scheduledDays: 2.5, plusHalfDay: true, nonRegularDays: 0.5 });

    const r3 = computeRangeFromStartAndDays('2027-02-13', 3)!;
    expect(r3).toMatchObject({ startDate: '2027-02-13', endDate: '2027-02-15', scheduledDays: 3, weekendDays: 2, nonRegularDays: 1 });
  });
});

describe('請假與代填：混用假別分段指定、逐日明細、預計剩餘額度與 7.0 日營長鎖', () => {
  const p1 = makePerson('p-1', '王小明', 'LOCAL_COUNTY');

  it('混用假別分段指定（免重選整段日期）：分段時段無縫銜接不重疊，框到週六自動列為例假不扣額度，精準列出逐日假別與預計剩餘日數', () => {
    const wallet = makeWallet(14, 2);
    // 2027-02-17(三)～2027-02-20(六) 共 4 日，其中 02-20 為週六（自動列為例假不扣慰假），非例假平日為 02-17(三)、02-18(四)、02-19(五)
    const segs = buildInitialSegmentsForRange('2027-02-17', '2027-02-20', 'COMPENSATORY', true);
    expect(segs).toHaveLength(2);
    expect(segs[0]).toMatchObject({ startDate: '2027-02-17', endDate: '2027-02-18', days: 2, leaveType: 'COMPENSATORY' });
    expect(segs[1]).toMatchObject({ startDate: '2027-02-19', endDate: '2027-02-20', days: 2, leaveType: 'COMFORT' });

    const ev = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-02-17', rangeEnd: '2027-02-20', segments: segs,
      reason: '返鄉探親混用假別', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => wallet, lockAdvanceLeave: false,
      allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });

    expect(ev.ok).toBe(true);
    expect(ev.totalDays).toBe(4);
    expect(ev.regularHolidayDays).toBe(1); // 02-20 週六自動列為例假
    expect(ev.deductedDays).toBe(3);       // 補假 2 日 + 慰假 1 日
    expect(ev.overallStartAt).toBe('2027-02-16T16:00:00+08:00');
    expect(ev.overallEndAt).toBe('2027-02-21T07:30:00+08:00');
    expect(ev.dailyItems.map((d) => `${d.date}:${d.tag}:${d.days}:${d.deductsQuota}`)).toEqual([
      '2027-02-17:COMPENSATORY:1:true',
      '2027-02-18:COMPENSATORY:1:true',
      '2027-02-19:COMFORT:1:true',
      '2027-02-20:REGULAR:1:false',
    ]);
    expect(ev.balanceSummaries).toEqual([
      expect.objectContaining({ leaveType: 'COMPENSATORY', currentAvailable: 2, deductDays: 2, projectedRemaining: 0 }),
      expect.objectContaining({ leaveType: 'COMFORT', currentAvailable: 14, deductDays: 1, projectedRemaining: 13 }),
    ]);
    expect(ev.requestDrafts).toHaveLength(2);
    expect(ev.requestDrafts[0].days).toBe(2);
    expect(ev.requestDrafts[1].days).toBe(1);
    expect(intervalsOverlap(
      ev.requestDrafts[0].startAt, ev.requestDrafts[0].endAt,
      ev.requestDrafts[1].startAt, ev.requestDrafts[1].endAt,
    )).toBe(false);
  });

  it('前段已將剩餘慰假與補假全數扣盡時，後段接續使用事假符合請假順位；累計超支或連續 ≥7.0 日皆正確判定', () => {
    const lowWallet = makeWallet(1, 0);
    const okPriority = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-03-03', rangeEnd: '2027-03-04',
      segments: [
        { id: 's1', startDate: '2027-03-03', endDate: '2027-03-03', days: 1, leaveType: 'COMFORT' },
        { id: 's2', startDate: '2027-03-04', endDate: '2027-03-04', days: 1, leaveType: 'PERSONAL' },
      ],
      reason: '慰假用畢接事假', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => lowWallet, lockAdvanceLeave: false,
      allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });
    expect(okPriority.ok).toBe(true);

    const overQuota = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-03-03', rangeEnd: '2027-03-04',
      segments: [
        { id: 's1', startDate: '2027-03-03', endDate: '2027-03-03', days: 1, leaveType: 'COMFORT' },
        { id: 's2', startDate: '2027-03-04', endDate: '2027-03-04', days: 1, leaveType: 'COMFORT' },
      ],
      reason: '返鄉處理家務', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => lowWallet, lockAdvanceLeave: false,
      allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });
    expect(overQuota.errors.some((e) => e.includes('慰勞假剩餘額度不足'))).toBe(false);
    expect(overQuota.warnings.some((e) => e.includes('慰勞假剩餘額度不足') && e.includes('自動改記預假'))).toBe(true);

    const bigWallet = makeWallet(14, 4);
    const sevenDay = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-04-12', rangeEnd: '2027-04-18',
      segments: [
        { id: 's1', startDate: '2027-04-12', endDate: '2027-04-15', days: 4, leaveType: 'COMPENSATORY' },
        { id: 's2', startDate: '2027-04-16', endDate: '2027-04-18', days: 3, leaveType: 'COMFORT' },
      ],
      reason: '跨假別長假', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => bigWallet, lockAdvanceLeave: false,
      allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });
    expect(sevenDay.ok).toBe(true);
    expect(sevenDay.totalDays).toBe(7);
    expect(sevenDay.regularHolidayDays).toBe(2); // 04-17(六)、04-18(日) 例假計入總離營天數但不扣假別額度
    expect(sevenDay.deductedDays).toBe(5);
    expect(sevenDay.continuousAwayDays).toBe(7);
    expect(sevenDay.requiresBattalionApproval).toBe(true);
  });
});

describe('三向衝突提示：排週表 ↔ 請假申請 ↔ 排留守 絕不重複撞期', () => {
  const p1 = makePerson('p-1', '王小明', 'LOCAL_COUNTY');
  const rangeStay = computeSelectedRangeDays('2027-05-15', '2027-05-16', false)!;

  const staySlot: WeeklyScheduleEntry = buildCalendarSlotEntry({
    person: p1, punishments: [], existingSchedules: [], mode: 'STAYBEHIND', range: rangeStay,
    batchLabel: '排定留守', staybehindReason: '戰備留守', submitStatus: 'PENDING_COMMANDER',
    actorUid: 'u-hr', today: '2027-05-01',
  }).entry!;

  it('已排留守時：同一時段申請請假、排週表放假或重複排另一筆留守皆清楚提示衝突', () => {
    const wallet = makeWallet(14, 2);
    const leaveVsStay = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-05-15', rangeEnd: '2027-05-15',
      segments: [{ id: 's1', startDate: '2027-05-15', endDate: '2027-05-15', days: 1, leaveType: 'COMFORT' }],
      reason: '返鄉處理家務', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => wallet, lockAdvanceLeave: false,
      allSchedules: [staySlot], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });
    expect(leaveVsStay.ok).toBe(false);
    expect(leaveVsStay.errors.some((e) => e.includes('留守') && e.includes('衝突'))).toBe(true);

    const schedLeaveVsStay = previewPersonCalendarSlot({
      person: p1, punishments: [], existingSchedules: [staySlot], mode: 'LEAVE', range: rangeStay, today: '2027-05-01',
    });
    expect(schedLeaveVsStay.blockedByOverlap).toBe(true);
    expect(schedLeaveVsStay.blockedReason).toContain('留守');

    const dupStayRange = computeSelectedRangeDays('2027-05-16', '2027-05-17', false)!;
    const dupStay = previewPersonCalendarSlot({
      person: p1, punishments: [], existingSchedules: [staySlot], mode: 'STAYBEHIND', range: dupStayRange, today: '2027-05-01',
    });
    expect(dupStay.blockedByOverlap).toBe(true);
    expect(dupStay.blockedReason).toContain('留守');
  });

  it('已有待審請假申請時：排週表或排留守撞期皆清楚提示衝突', () => {
    const pendingReq = {
      id: 'req-1', personId: 'p-1', startDate: '2027-06-10', endDate: '2027-06-11',
      startAt: '2027-06-09T16:00:00+08:00', endAt: '2027-06-12T07:30:00+08:00',
      status: 'PENDING_HR', leaveType: 'COMFORT',
    } as LeaveRequest;
    const r = computeSelectedRangeDays('2027-06-10', '2027-06-11', false)!;

    const pvLeave = previewPersonCalendarSlot({
      person: p1, punishments: [], existingSchedules: [], existingRequests: [pendingReq],
      mode: 'LEAVE', range: r, today: '2027-06-01',
    });
    expect(pvLeave.blockedByOverlap).toBe(true);
    expect(pvLeave.blockedReason).toContain('請假申請');

    // 排留守只改週末／國定假日：週四、週五請假不受影響；假日已請假者維持原排假
    const weekendReq = { ...pendingReq, id: 'req-2', startDate: '2027-06-12', endDate: '2027-06-13' } as LeaveRequest;
    const pvStay = previewPersonCalendarSlot({
      person: p1, punishments: [], existingSchedules: [], existingRequests: [weekendReq],
      mode: 'STAYBEHIND', range: computeSelectedRangeDays('2027-06-12', '2027-06-13', false)!, today: '2027-06-01',
    });
    expect(pvStay.blockedByOverlap).toBe(false); // 不擋、不略過：標為衝突，交連長決定
    expect(pvStay.staybehind!.conflicts.map((c) => c.date)).toEqual(['2027-06-12', '2027-06-13']);
    expect(pvStay.staybehind!.conflicts[0].label).toContain('請假申請');
  });
});

describe('今日外散／外宿：連長、假參與值星當日勤務禁止權限、本人顯示與值星在營統計（不算已離營）', () => {
  const p1 = makePerson('p-1', '王小明', 'LOCAL_COUNTY');
  const p2 = makePerson('p-2', '張班長', 'LOCAL_COUNTY');

  it('MANAGE_DUTY_NIGHTOUT_BAN 僅開放連長、假參、值星官與值星班長；非值星之一般人員／副管理者／管理者不可操作', () => {
    expect(can(['commander'], 'MANAGE_DUTY_NIGHTOUT_BAN')).toBe(true);
    expect(can(['hr'], 'MANAGE_DUTY_NIGHTOUT_BAN')).toBe(true);
    expect(can(['member', 'duty_officer'], 'MANAGE_DUTY_NIGHTOUT_BAN')).toBe(true);
    expect(can(['member', 'duty_nco'], 'MANAGE_DUTY_NIGHTOUT_BAN')).toBe(true);
    expect(can(['manager', 'duty_officer'], 'MANAGE_DUTY_NIGHTOUT_BAN')).toBe(true);

    expect(can(['member'], 'MANAGE_DUTY_NIGHTOUT_BAN')).toBe(false);
    expect(can(['sub_manager'], 'MANAGE_DUTY_NIGHTOUT_BAN')).toBe(false);
    expect(can(['manager'], 'MANAGE_DUTY_NIGHTOUT_BAN')).toBe(false);
  });

  it('當日勤務禁止生效時：本人畫面變為不可外散、不可外宿並標示勤務原因；未禁止同袍與保留之連長管制均照常運作', () => {
    const today = '2027-04-12';
    const dutyBan: DutyNightOutBan = {
      banId: `${today}_p-1`,
      date: today,
      personId: 'p-1',
      personDisplayName: '上兵 王小明',
      department: '一排',
      active: true,
      dutyReason: '夜哨衛兵',
      setByRoleLabel: '值星官',
    };

    const bannedEval = evaluateTodayNightOutEligibility({
      today, person: p1, punishments: [], dutyBan,
    });
    expect(bannedEval.canNightPass).toBe(false);
    expect(bannedEval.canNightStay).toBe(false);
    expect(bannedEval.blockedByDutyBan).toBe(true);
    expect(bannedEval.reasons.some((r) => r.includes('因勤務禁止外散／外宿') && r.includes('夜哨衛兵') && r.includes('值星官'))).toBe(true);

    // 未被禁止的另一人仍維持原有身分別預設資格，不用另外申請
    const unbannedPeer = evaluateTodayNightOutEligibility({
      today, person: p2, punishments: [], dutyBan: null,
    });
    expect(unbannedPeer.canNightPass).toBe(true);
    expect(unbannedPeer.canNightStay).toBe(true);
    expect(unbannedPeer.blockedByDutyBan).toBe(false);

    // 解除當日勤務禁止（active: false）或非當日紀錄後恢復原資格，且連長管制（如禁止外宿）仍優先保留
    const cmdPolicy = { ...defaultNightOutPolicy(today), unitBanLevel: 'BAN_STAY_ONLY' as const, reason: '裝備保養留宿' };
    const liftedWithCmdStayBan = evaluateTodayNightOutEligibility({
      today, person: p1, punishments: [], policy: cmdPolicy, dutyBan: { ...dutyBan, active: false },
    });
    expect(liftedWithCmdStayBan.blockedByDutyBan).toBe(false);
    expect(liftedWithCmdStayBan.blockedByCommander).toBe(true);
    expect(liftedWithCmdStayBan.canNightPass).toBe(true);
    expect(liftedWithCmdStayBan.canNightStay).toBe(false);
  });

  it('值星看板快照與回報文字：因勤務禁止外散／外宿者明確標示留營執勤，不列入外散宿離營且不扣減在營實到人數', () => {
    const focusDate = '2027-04-12';
    const dutyBan: DutyNightOutBan = {
      banId: `${focusDate}_p-1`,
      date: focusDate,
      personId: 'p-1',
      personDisplayName: '上兵 王小明',
      department: '一排',
      active: true,
      dutyReason: '戰備待命班',
      setByRoleLabel: '假參',
    };
    const oldNightStayRec: LeaveRecord = {
      id: 'rec-ns-1', personId: 'p-1', year: 2027, leaveType: 'NIGHT_STAY',
      startAt: `${focusDate}T18:00:00+08:00`, endAt: '2027-04-13T07:30:00+08:00',
      days: 0, status: 'APPROVED', revision: 1,
    };

    const snap = buildDutyDaySnapshot({
      focusDate, activeRoster: roster, mergedSlots: [],
      nightOutRecords: [oldNightStayRec],
      dutyNightOutBans: [dutyBan],
      rollcallSyncDocs: [], checkoffs: new Map(),
      rules: { minTotalRatioPercent: 33, minOfficer: 0, minNco: 0, minEnlisted: 0 },
    });

    expect(snap.dutyNightOutBans).toHaveLength(1);
    expect(snap.dutyNightOutBans[0].dutyReason).toBe('戰備待命班');
    expect(snap.nightStays).toHaveLength(0);
    expect(snap.manning.inCampTotal).toBe(2);
    expect(snap.inCampList.map((x) => x.person.personId)).toContain('p-1');
    expect(snap.rollcallAlignment.overnightInCampCount).toBe(2);

    const rosterMap = new Map(roster.map((r) => [r.personId, r]));
    const text = formatDutyReportText({ focusDate, dutyRoleLabel: '值星官', snapshot: snap, rosterByPid: rosterMap });
    expect(text).toContain('因勤務禁止外散宿（留營）1 員［上兵 王小明（戰備待命班）］');
    expect(text).toContain('在營留守 2 員');
  });
});

describe('國定假日自動列為例假（免扣額度）與假參分區塊存檔分組', () => {
  const p1 = makePerson('p-1', '王小明', 'LOCAL_COUNTY');
  const p2 = makePerson('p-2', '張班長', 'NEARBY_COUNTY');

  it('行憲紀念日連週末不能產生零日假單，往前多選週四只扣一天', () => {
    for (const [start, days] of [['2026-12-25', 3], ['2026-12-26', 2], ['2026-12-24', 4]] as const) {
      const result = evaluateSegmentedLeavePlan({
        person: p1, rangeStart: start, rangeEnd: '2026-12-27',
        segments: [{ id: 'a', startDate: start, endDate: '2026-12-27', days, leaveType: 'COMFORT' }],
        reason: '回家探親', dutyDeputyId: null, dutyDeputyDisplayName: null, punishmentOffset: null,
        ritualNotices: [], punishments: [], walletForYear: () => makeWallet(14, 2), lockAdvanceLeave: false,
        allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
      });
      expect(result.ok).toBe(days === 4);
      expect(result.requestDrafts.map(x => x.days)).toEqual(days === 4 ? [1] : []);
      if (days < 4) expect(result.errors.join()).toContain('全是例假');
    }
  });

  it('使用者請假框選範圍涵蓋國定假日（如 2027-06-09 端午節、2026-12-25 行憲紀念日）：自動標成「例假」且不扣慰假／補假額度', () => {
    expect(isNationalHolidayYmd('2026-12-25')).toBe(true);
    expect(getNationalHoliday('2026-12-25')?.name).toContain('行憲紀念日');
    expect(isNationalHolidayYmd('2027-06-09')).toBe(true);
    expect(getNationalHoliday('2027-06-09')?.name).toContain('端午節');

    const wallet = makeWallet(14, 2);
    // 框選 2027-06-08(二)～2027-06-10(四) 共 3 日，其中 06-09(三) 為端午節國定假日
    const ev = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-06-08', rangeEnd: '2027-06-10',
      segments: [{ id: 'seg-1', startDate: '2027-06-08', endDate: '2027-06-10', days: 3, leaveType: 'COMFORT' }],
      reason: '端午前後連休', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => wallet, lockAdvanceLeave: false,
      allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });

    expect(ev.ok).toBe(true);
    expect(ev.totalDays).toBe(3);
    expect(ev.regularHolidayDays).toBe(1);
    expect(ev.deductedDays).toBe(2); // 只扣 2 日慰假，06-09 端午節自動列例假扣 0 日！
    expect(ev.dailyItems.map((d) => `${d.date}:${d.tag}:${d.days}:${d.deductsQuota}`)).toEqual([
      '2027-06-08:COMFORT:1:true',
      '2027-06-09:REGULAR:1:false',
      '2027-06-10:COMFORT:1:true',
    ]);
    expect(ev.balanceSummaries).toEqual([
      expect.objectContaining({ leaveType: 'COMFORT', currentAvailable: 14, deductDays: 2, projectedRemaining: 12 }),
    ]);
    expect(ev.requestDrafts[0].days).toBe(2);
  });

  it('假參框選範圍含國定假日自動計入例假，且支援「區塊一（12/12–12/14｜3日）」、「區塊二（12/13–12/15｜3日）」分區塊存檔', () => {
    // 1. 假參框選 2026-12-24(四)～2026-12-25(五・行憲紀念日) 共 2 日 → 12/25 自動算例假 1 日，非例假僅 1 日
    const holRange = computeSelectedRangeDays('2026-12-24', '2026-12-25', false)!;
    expect(holRange.scheduledDays).toBe(2);
    expect(holRange.regularHolidayDays).toBe(1);
    expect(holRange.nonRegularDays).toBe(1);
    expect(holRange.nationalHolidays.map((h) => h.date)).toEqual(['2026-12-25']);

    const holEntry = buildCalendarSlotEntry({
      person: p1, punishments: [], existingSchedules: [], mode: 'LEAVE', range: holRange,
      batchLabel: '區塊一', staybehindReason: '', submitStatus: 'APPROVED' as never,
      actorUid: 'u-hr', today: '2026-12-17',
    }).entry!;
    const daily = allocateScheduleToDays({ ...holEntry, status: 'APPROVED' });
    expect(daily.map((d) => `${d.date}:${d.tag}`)).toEqual([
      '2026-12-24:UNREPORTED',
      '2026-12-25:REGULAR',
    ]);

    // 2. 分區塊存檔：區塊一（12/12–12/14｜3 日｜p1）＋ 區塊二（12/13–12/15｜3 日｜p2）
    expect(nextAutoBlockLabel([])).toBe('區塊一');
    const rBlock1 = computeSelectedRangeDays('2026-12-12', '2026-12-14', false)!;
    const e1 = buildCalendarSlotEntry({
      person: p1, punishments: [], existingSchedules: [], mode: 'LEAVE', range: rBlock1,
      batchLabel: '區塊一', staybehindReason: '', submitStatus: 'DRAFT', actorUid: 'u-hr', today: '2026-12-01',
    }).entry!;

    const after1 = groupDraftScheduleBlocks([e1]);
    expect(after1).toHaveLength(1);
    expect(nextAutoBlockLabel(after1)).toBe('區塊二');

    const rBlock2 = computeSelectedRangeDays('2026-12-13', '2026-12-15', false)!;
    const e2 = buildCalendarSlotEntry({
      person: p2, punishments: [], existingSchedules: [e1], mode: 'LEAVE', range: rBlock2,
      batchLabel: '區塊二', staybehindReason: '', submitStatus: 'DRAFT', actorUid: 'u-hr', today: '2026-12-01',
    }).entry!;

    const blocks = groupDraftScheduleBlocks([e1, e2]);
    expect(blocks.map((b) => `${b.batchLabel}|${b.startDate}~${b.endDate}|${b.scheduledDays}d|${b.entries.length}p`)).toEqual([
      '區塊一|2026-12-12~2026-12-14|3d|1p',
      '區塊二|2026-12-13~2026-12-15|3d|1p',
    ]);
  });

  it('統一例假判定（個人請假與假參排週表完全一致）：跨週末、跨國定假日、同日兼週末與國定假日僅計 1 次，且未選到的週末不自動排假', () => {
    const wallet = makeWallet(14, 4);

    // 案例 A：跨週末（2027-06-11 週五 ～ 2027-06-14 週一，共 4 日；含週六 06/12、週日 06/13 例假 2 日，實扣 2 日）
    const hrWeekend = computeSelectedRangeDays('2027-06-11', '2027-06-14', false)!;
    const memberWeekend = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-06-11', rangeEnd: '2027-06-14',
      segments: [{ id: 'w1', startDate: '2027-06-11', endDate: '2027-06-14', days: 4, leaveType: 'COMFORT' }],
      reason: '跨週末返家', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => wallet, lockAdvanceLeave: false,
      allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });
    expect(hrWeekend.scheduledDays).toBe(4);
    expect(hrWeekend.regularHolidayDays).toBe(2);
    expect(hrWeekend.nonRegularDays).toBe(2);
    expect(memberWeekend.ok).toBe(true);
    expect(memberWeekend.totalDays).toBe(hrWeekend.scheduledDays);
    expect(memberWeekend.regularHolidayDays).toBe(hrWeekend.regularHolidayDays);
    expect(memberWeekend.deductedDays).toBe(hrWeekend.nonRegularDays);
    expect(memberWeekend.dailyItems.map((d) => `${d.date}:${d.tag}:${d.days}:${d.deductsQuota}`)).toEqual([
      '2027-06-11:COMFORT:1:true',
      '2027-06-12:REGULAR:1:false',
      '2027-06-13:REGULAR:1:false',
      '2027-06-14:COMFORT:1:true',
    ]);
    expect(new Set(memberWeekend.dailyItems.map((d) => d.date)).size).toBe(4);
    expect(memberWeekend.balanceSummaries).toEqual([
      expect.objectContaining({ leaveType: 'COMFORT', deductDays: 2, projectedRemaining: 12 }),
    ]);

    // 案例 B：同一天同時是週末與國定假日（2027-10-10 週日兼國慶日，含 10/09 週六與 10/11 國慶日補假）
    // 框選 2027-10-08(五)～2027-10-12(二) 共 5 日：10/09(六)、10/10(日兼國慶日)、10/11(一國慶補假) 共 3 日例假，每個日期只算 1 次，實扣 2 日
    const overlapDay = getRegularHolidayInfo('2027-10-10');
    expect(overlapDay).toMatchObject({
      date: '2027-10-10',
      kind: 'WEEKEND_AND_NATIONAL_HOLIDAY',
      isWeekend: true,
    });
    expect(overlapDay?.nationalHoliday?.name).toBe('國慶日');

    const clsOverlap = classifyRegularHolidaysInRange('2027-10-08', '2027-10-12');
    expect(clsOverlap.dates).toHaveLength(5);
    expect(clsOverlap.regularHolidayDays).toBe(3); // 10/09(週六) + 10/10(週日兼國慶日，只計 1 次) + 10/11(國慶補假)
    expect(clsOverlap.weekendOnlyCount).toBe(1);
    expect(clsOverlap.overlapCount).toBe(1);
    expect(clsOverlap.nationalHolidayOnlyCount).toBe(1);
    expect(clsOverlap.nonRegularDates).toEqual(['2027-10-08', '2027-10-12']);

    const hrOverlap = computeSelectedRangeDays('2027-10-08', '2027-10-12', false)!;
    const memberOverlap = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-10-08', rangeEnd: '2027-10-12',
      segments: [{ id: 'o1', startDate: '2027-10-08', endDate: '2027-10-12', days: 5, leaveType: 'COMPENSATORY' }],
      reason: '國慶連假返鄉', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => wallet, lockAdvanceLeave: false,
      allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });
    expect(hrOverlap.scheduledDays).toBe(5);
    expect(hrOverlap.regularHolidayDays).toBe(3);
    expect(hrOverlap.nonRegularDays).toBe(2);
    expect(memberOverlap.ok).toBe(true);
    expect(memberOverlap.totalDays).toBe(5);
    expect(memberOverlap.regularHolidayDays).toBe(3);
    expect(memberOverlap.deductedDays).toBe(2);
    expect(memberOverlap.dailyItems.map((d) => `${d.date}:${d.tag}:${d.days}:${d.regularHolidayKind ?? 'NONE'}`)).toEqual([
      '2027-10-08:COMPENSATORY:1:NONE',
      '2027-10-09:REGULAR:1:WEEKEND',
      '2027-10-10:REGULAR:1:WEEKEND_AND_NATIONAL_HOLIDAY',
      '2027-10-11:REGULAR:1:NATIONAL_HOLIDAY',
      '2027-10-12:COMPENSATORY:1:NONE',
    ]);
    // 確認每個日期只算一次（5 天恰好 5 筆且日期不重複）
    expect(memberOverlap.dailyItems).toHaveLength(5);
    expect(new Set(memberOverlap.dailyItems.map((d) => d.date)).size).toBe(5);
    expect(memberOverlap.balanceSummaries).toEqual([
      expect.objectContaining({ leaveType: 'COMPENSATORY', deductDays: 2, projectedRemaining: 2 }),
    ]);

    // 單日框選同時為週末與國定假日之 2027-10-10(日・國慶日)：只計 1 日例假、扣 0 日
    const singleOverlapHr = computeSelectedRangeDays('2027-10-10', '2027-10-10', false)!;
    const singleOverlapMember = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-10-10', rangeEnd: '2027-10-10',
      segments: [{ id: 'so1', startDate: '2027-10-10', endDate: '2027-10-10', days: 1, leaveType: 'COMFORT' }],
      reason: '返鄉處理家務', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => wallet, lockAdvanceLeave: false,
      allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });
    expect(singleOverlapHr).toMatchObject({ scheduledDays: 1, regularHolidayDays: 1, nonRegularDays: 0 });
    expect(singleOverlapMember.requestDrafts).toHaveLength(0);
    expect(singleOverlapMember.errors.join()).toContain('全是例假');
    expect(singleOverlapMember).toMatchObject({ ok: false, totalDays: 1, regularHolidayDays: 1, deductedDays: 0 });
    expect(singleOverlapMember.dailyItems).toHaveLength(1);
    expect(singleOverlapMember.balanceSummaries).toHaveLength(0);

    // 案例 C：未選到的週末不要自動排假（只框選週四 2027-06-10 ～ 週五 2027-06-11，緊鄰之 06/12 週六、06/13 週日絕不自動納入）
    const hrWeekdayOnly = computeSelectedRangeDays('2027-06-10', '2027-06-11', false)!;
    const memberWeekdayOnly = evaluateSegmentedLeavePlan({
      person: p1, rangeStart: '2027-06-10', rangeEnd: '2027-06-11',
      segments: [{ id: 'wd1', startDate: '2027-06-10', endDate: '2027-06-11', days: 2, leaveType: 'COMFORT' }],
      reason: '平日返家', dutyDeputyId: 'p-2', dutyDeputyDisplayName: '中士 張班長',
      punishmentOffset: null, ritualNotices: [], punishments: [],
      walletForYear: () => wallet, lockAdvanceLeave: false,
      allSchedules: [], allRecords: [], allRequests: [], publicRoster: roster, publicCalendar: [],
    });
    expect(hrWeekdayOnly.dates).toEqual(['2027-06-10', '2027-06-11']);
    expect(hrWeekdayOnly.scheduledDays).toBe(2);
    expect(hrWeekdayOnly.regularHolidayDays).toBe(0);
    expect(hrWeekdayOnly.nonRegularDays).toBe(2);
    expect(memberWeekdayOnly.dailyItems.map((d) => d.date)).toEqual(['2027-06-10', '2027-06-11']);
    expect(memberWeekdayOnly.regularHolidayDays).toBe(0);
    expect(memberWeekdayOnly.deductedDays).toBe(2);

    // 案例 D：跨週末＋同日重疊之正式假單核准後，逐日展開引擎（buildAllDailyLeaveItems）亦精準將 10/09、10/10、10/11 標為 REGULAR 且每日僅計 1 次
    const approvedOverlapRec: LeaveRecord = {
      id: 'rec-overlap-1', personId: 'p-1', year: 2027, leaveType: 'COMPENSATORY',
      startAt: memberOverlap.overallStartAt, endAt: memberOverlap.overallEndAt,
      days: memberOverlap.requestDrafts[0].days, status: 'APPROVED', revision: 1,
    };
    const expanded = buildAllDailyLeaveItems([], [approvedOverlapRec], []);
    expect(expanded.map((d) => `${d.date}:${d.tag}:${d.days}`)).toEqual([
      '2027-10-08:COMPENSATORY:1',
      '2027-10-09:REGULAR:1',
      '2027-10-10:REGULAR:1',
      '2027-10-11:REGULAR:1',
      '2027-10-12:COMPENSATORY:1',
    ]);
  });
});
