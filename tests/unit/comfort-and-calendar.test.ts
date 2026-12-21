import { describe, expect, it } from 'vitest';
import {
  ckDayRule, ckHalfDayRound, ckTravelSubsidyNtd, computeComfortLeaveCKPage,
} from '../../src/utils/comfortLeaveEngine';
import { computeDailyManningRange, detectDutyConflicts } from '../../src/utils/manningCalculator';
import {
  buildCalendarSlotEntry, computeSelectedRangeDays, groupDayClockBatches,
  previewPersonCalendarSlot, toPublicCalendarEntry,
} from '../../src/utils/unitCalendarEngine';
import type { Personnel, Punishment, WeeklyScheduleEntry } from '../../src/types/models';

function makePerson(pid: string, name: string, rankTier: 'OFFICER' | 'NCO' | 'ENLISTED', zone: 'LOCAL_COUNTY' | 'NEARBY_COUNTY' | 'FAR_COUNTY'): Personnel {
  const profile = {
    name,
    rank: rankTier === 'OFFICER' ? '中尉' : rankTier === 'NCO' ? '中士' : '上兵',
    rankTier,
    serviceType: 'VOLUNTEER' as const,
    department: '一排',
    gender: 'MALE' as const,
    isIndigenous: false,
    indigenousTribe: null,
    residenceZone: zone,
    expectedDischargeDate: '2029-06-30',
    commissionDate: '2022-07-01',
    nightOutTier: 'STAY_ELIGIBLE' as const,
  };
  return {
    personId: pid,
    rollcallPersonId: `rc-${pid}`,
    phone: '0911000999',
    employmentStatus: 'ACTIVE',
    submittedProfile: profile,
    approvedProfile: profile,
    approvalStatus: 'APPROVED',
    createdByMode: 'SEED',
    createdBy: 'seed',
    accountUid: `u-${pid}`,
    mustRefillBalancesOnReturn: false,
  };
}

describe('慰假計算機（CKPage 標準公式：基數、1日掛責在職月、半日／一日進位、國旅卡補助費）', () => {
  it('年資五級基數（<3年7日、滿3年14日、滿6年21日、滿9年28日、滿14年30日）與初任當年 0 日', () => {
    expect(ckDayRule(0).baseDays).toBe(7);
    expect(ckDayRule(35).baseDays).toBe(7);
    expect(ckDayRule(36).baseDays).toBe(14);
    expect(ckDayRule(72).baseDays).toBe(21);
    expect(ckDayRule(108).baseDays).toBe(28);
    expect(ckDayRule(168).baseDays).toBe(30);

    const firstYear = computeComfortLeaveCKPage({ targetYear: 2027, commissionDate: '2027-05-10' });
    expect(firstYear.eligible).toBe(false);
    expect(firstYear.finalDays).toBe(0);
    expect(firstYear.estimatedSubsidyNtd).toBe(0);
  });

  it('初任次年比例折算：2026-07-15 任官 → 2027 慰假（7月有17天掛責算在職月，共6個月 → 7×6/12 = 3.5日、補助 4,000 元）', () => {
    const res = computeComfortLeaveCKPage({ targetYear: 2027, commissionDate: '2026-07-15' });
    expect(res.seniorityMonths).toBe(5); // (2026 - 2026)*12 + (12 - 7) = 5 個月
    expect(res.baseDays).toBe(7);
    expect(res.activeMonths).toBe(6); // 7～12 月皆在職
    expect(res.finalDays).toBe(3.5);
    expect(res.estimatedSubsidyNtd).toBe(4000);
  });

  it('該月只要有 1 天掛責即算在職月 vs 整月長訓才算不在職月（逾 6 個月長訓試算）', () => {
    // 3月1日～3月30日受訓，3月31日有 1 天掛責 → 3月仍為在職月（全年 12/12）
    const oneDayLeft = computeComfortLeaveCKPage({
      targetYear: 2027,
      commissionDate: '2022-07-01', // 截至 2026/12/31 為 53 個月（滿 4 年 5 個月 → 14 日基數）
      absencePeriods: [{ id: 't1', kind: 'TRAINING', startDate: '2026-03-01', endDate: '2026-03-30', note: '3/31回部掛責1天' }],
    });
    expect(oneDayLeft.months[2].activeDays).toBe(1);
    expect(oneDayLeft.months[2].isActiveMonth).toBe(true);
    expect(oneDayLeft.activeMonths).toBe(12);
    expect(oneDayLeft.finalDays).toBe(14);
    expect(oneDayLeft.estimatedSubsidyNtd).toBe(16000);

    // 3月1日～9月30日逾 6 個月長訓（7 個完整月不在職 → 在職 5 個月：14 × 5/12 = 5.8333 → 進位 6 日，補助 round(6×1143)=6858 元）
    const longTrain = computeComfortLeaveCKPage({
      targetYear: 2027,
      commissionDate: '2022-07-01',
      absencePeriods: [{ id: 't2', kind: 'TRAINING', startDate: '2026-03-01', endDate: '2026-09-30', note: '正規班長訓7個月' }],
    });
    expect(longTrain.seniorityMonths).toBe(53); // 受訓不扣累計年資
    expect(longTrain.activeMonths).toBe(5);
    expect(longTrain.finalDays).toBe(6);
    expect(longTrain.estimatedSubsidyNtd).toBe(6858);
  });

  it('育嬰留職停薪（對齊 CKPage 範例：2016/06 任官、2020/03～2021/04 育嬰、2021/05 復職 → 2024 年資 76 個月＝21 日基數）', () => {
    const res = computeComfortLeaveCKPage({
      targetYear: 2024,
      commissionDate: '2016-06-10',
      absencePeriods: [{
        id: 'p1',
        kind: 'PARENTAL_LEAVE',
        startDate: '2020-03-01',
        endDate: '2021-04-30',
        returnDate: '2021-05-01',
        note: '育嬰留停',
      }],
    });
    expect(res.seniorityMonths).toBe(76); // 90 - 14 = 76 個月（6 年 4 個月）
    expect(res.baseDays).toBe(21);
    expect(res.finalDays).toBe(21);
    expect(res.estimatedSubsidyNtd).toBe(16000);
  });

  it('halfday 進位與 showmethemoney 國旅卡補助費基準表完全對齊 CKPage，且沙盤試算不改動輸入資料', () => {
    expect(ckHalfDayRound(4.0)).toBe(4);
    expect(ckHalfDayRound(4.01)).toBe(4.5);
    expect(ckHalfDayRound(4.5)).toBe(4.5);
    expect(ckHalfDayRound(4.51)).toBe(5);

    expect(ckTravelSubsidyNtd(3.5).amount).toBe(4000);
    expect(ckTravelSubsidyNtd(7).amount).toBe(8000);
    expect(ckTravelSubsidyNtd(10.5).amount).toBe(12000);
    expect(ckTravelSubsidyNtd(14).amount).toBe(16000);
    expect(ckTravelSubsidyNtd(28).amount).toBe(16000);
    expect(ckTravelSubsidyNtd(4.5).amount).toBe(Math.round(4.5 * 1143));

    const frozenAbsences = Object.freeze([]);
    const sim2030 = computeComfortLeaveCKPage({
      targetYear: 2030,
      commissionDate: '2023-07-01',
      absencePeriods: frozenAbsences,
      simulatedDischargeDate: '2030-06-30',
    });
    expect(sim2030.baseDays).toBe(21); // 截至 2029/12/31 滿 6 年 5 個月 → 跨級 21 日
    expect(sim2030.dischargeSimulation?.inServiceMonthsInTargetYear).toBe(6);
    expect(sim2030.dischargeSimulation?.recommendedProratedDays).toBe(21); // 退伍當年可休滿，不折算
    expect(sim2030.dischargeSimulation?.recommendedProratedSubsidyNtd).toBe(ckTravelSubsidyNtd(21).amount);
  });
});

describe('全連共用放假行事曆：跨週選日、逐人放收假鐘點、禁足與重疊防呆、留守底線與資料遮罩投影', () => {
  it('月表跨週選日 + 0.5 日計算，以及駐地縣市／鄰近縣市／其他縣市（含+0.5日順延18:00）／08:00取消提早假／禁足阻擋', () => {
    const range = computeSelectedRangeDays('2027-01-16', '2027-01-18', true)!;
    expect(range.calendarDays).toBe(3);
    expect(range.scheduledDays).toBe(3.5);
    expect(range.weekendDays).toBe(2);
    expect(range.nonRegularDays).toBe(1.5);

    const pHualien = makePerson('p-hl', '王駐地縣市', 'ENLISTED', 'LOCAL_COUNTY');
    const pYilan = makePerson('p-yl', '張鄰近縣市', 'NCO', 'NEARBY_COUNTY');
    const pNorth = makePerson('p-ns', '吳北南', 'NCO', 'FAR_COUNTY');
    const r2 = computeSelectedRangeDays('2027-01-16', '2027-01-17', false)!;

    // 1. 駐地縣市 2 日：前一日 16:00 放 ～ 翌日 07:30 收
    const pvHl = previewPersonCalendarSlot({ person: pHualien, punishments: [], existingSchedules: [], mode: 'LEAVE', range: r2, today: '2027-01-10' });
    expect(pvHl.startAt).toBe('2027-01-15T16:00:00+08:00');
    expect(pvHl.endAt).toBe('2027-01-18T07:30:00+08:00');

    // 2. 鄰近縣市 2 日：前一日 15:00 放 ～ 翌日 09:00 收
    const pvYl = previewPersonCalendarSlot({ person: pYilan, punishments: [], existingSchedules: [], mode: 'LEAVE', range: r2, today: '2027-01-10' });
    expect(pvYl.startAt).toBe('2027-01-15T15:00:00+08:00');
    expect(pvYl.endAt).toBe('2027-01-18T09:00:00+08:00');

    // 3. 其他縣市 3 日 + 0.5 日：前一日 12:00 放 ～ 翌日 18:00 收
    const pvNsHalf = previewPersonCalendarSlot({ person: pNorth, punishments: [], existingSchedules: [], mode: 'LEAVE', range, today: '2027-01-10' });
    expect(pvNsHalf.startAt).toBe('2027-01-15T12:00:00+08:00');
    expect(pvNsHalf.endAt).toBe('2027-01-19T16:00:00+08:00');

    // 4. 取消提早假：改首日 08:00 放、原居住地時段 12:00 收
    const celPun: Punishment = {
      id: 'cel-1', personId: 'p-ns', type: 'CANCEL_EARLY_LEAVE', status: 'ACTIVE',
      reason: '內務缺失', startDate: '2027-01-05', days: null, endDate: null, count: 1, remainingCount: 1, executedDays: 0, liftReason: null,
    };
    const pvCel = previewPersonCalendarSlot({ person: pNorth, punishments: [celPun], existingSchedules: [], mode: 'LEAVE', range: r2, today: '2027-01-10' });
    expect(pvCel.startAt).toBe('2027-01-16T08:00:00+08:00');
    expect(pvCel.endAt).toBe('2027-01-18T12:00:00+08:00');
    expect(pvCel.earlyLeaveCutTo0800).toBe(true);

    // 5. 禁足日不可排假
    const confPun: Punishment = {
      id: 'conf-1', personId: 'p-hl', type: 'CONFINEMENT', status: 'ACTIVE',
      reason: '違紀禁足', startDate: '2027-01-12', days: 7, endDate: null, count: null, remainingCount: null, executedDays: 0, liftReason: null,
    };
    const pvConf = previewPersonCalendarSlot({ person: pHualien, punishments: [confPun], existingSchedules: [], mode: 'LEAVE', range: r2, today: '2027-01-10' });
    expect(pvConf.blockedByConfinement).toBe(true);

    // 6. 重疊時段不能重複排
    const firstSlot = buildCalendarSlotEntry({
      person: pYilan, punishments: [], existingSchedules: [], mode: 'LEAVE', range: r2,
      batchLabel: '第一梯', staybehindReason: '', submitStatus: 'DRAFT', actorUid: 'u-hr', today: '2027-01-10',
    }).entry!;
    const overlapRange = computeSelectedRangeDays('2027-01-17', '2027-01-19', false)!;
    const pvOverlap = previewPersonCalendarSlot({
      person: pYilan, punishments: [], existingSchedules: [firstSlot], mode: 'LEAVE', range: overlapRange, today: '2027-01-10',
    });
    expect(pvOverlap.blockedByOverlap).toBe(true);
  });

  it('每日官士兵留守底線提示、職務／代理人衝突偵測、單日鐘點梯次與公開遮罩投影白名單', () => {
    const pOff = makePerson('p-off', '林連長', 'OFFICER', 'LOCAL_COUNTY');
    const pNco = makePerson('p-nco', '吳班長', 'NCO', 'FAR_COUNTY');
    const pEnl = makePerson('p-enl', '王二兵', 'ENLISTED', 'LOCAL_COUNTY');
    const r = computeSelectedRangeDays('2027-01-16', '2027-01-17', false)!;

    const sOff = {
      ...buildCalendarSlotEntry({
        person: pOff, punishments: [], existingSchedules: [], mode: 'LEAVE', range: r,
        batchLabel: '第一梯', staybehindReason: '', submitStatus: 'PENDING_COMMANDER', actorUid: 'u-hr', today: '2027-01-10',
      }).entry!,
      dutyDeputyId: 'p-nco',
      status: 'APPROVED' as const,
      allocations: [{ leaveType: 'SICK' as const, days: 1, reason: '發燒就醫' }],
    };
    const sNco = {
      ...buildCalendarSlotEntry({
        person: pNco, punishments: [], existingSchedules: [], mode: 'LEAVE', range: r,
        batchLabel: '第一梯', staybehindReason: '', submitStatus: 'PENDING_COMMANDER', actorUid: 'u-hr', today: '2027-01-10',
      }).entry!,
      status: 'APPROVED' as const,
    };

    const manning = computeDailyManningRange({
      rangeStart: '2027-01-16',
      rangeEnd: '2027-01-16',
      activeRoster: [pOff, pNco, pEnl].map((p) => ({ personId: p.personId, rankTier: p.approvedProfile!.rankTier, employmentStatus: 'ACTIVE' as const })),
      slots: [sOff, sNco],
      rules: { minTotalRatioPercent: 50, minOfficer: 1, minNco: 1, minEnlisted: 1 },
    });
    expect(manning[0].inCampTotal).toBe(1);
    expect(manning[0].alerts.some((a) => a.includes('軍官在營 0 人'))).toBe(true);
    expect(manning[0].alerts.some((a) => a.includes('士官在營 0 人'))).toBe(true);

    const conflicts = detectDutyConflicts({
      slots: [sOff, sNco] as WeeklyScheduleEntry[],
      duty: {
        dutyOfficerUids: ['u-p-nco'], dutyOfficerPersonIds: ['p-nco'],
        dutyNcoUids: [], dutyNcoPersonIds: [],
        validFromMs: Date.parse('2027-01-14T00:00:00+08:00'),
        validUntilMs: Date.parse('2027-01-20T00:00:00+08:00'),
      },
      nameOf: (id) => id,
    });
    expect(conflicts.some((c) => c.kind === 'DUTY_OFFICER_LEAVE')).toBe(false); // 值星固定身分：本人休假不再提醒
    expect(conflicts.some((c) => c.kind === 'DEPUTY_ALSO_ON_LEAVE')).toBe(true);

    // 公開行事曆投影：絕不含 allocations（病假事由）、staybehindReason、confinementApplied、phone
    const pub = toPublicCalendarEntry(sOff, '2027-01-12T09:00:00+08:00');
    expect('allocations' in pub).toBe(false);
    expect('staybehindReason' in pub).toBe(false);
    expect('confinementApplied' in pub).toBe(false);
    expect(JSON.stringify(pub)).not.toContain('SICK');
    expect(JSON.stringify(pub)).not.toContain('發燒就醫');

    // 單日鐘點梯次：2027-01-15 有 12:00（其他縣市）與 16:00（駐地縣市）兩梯放假
    const batches = groupDayClockBatches('2027-01-15', [sOff, sNco]);
    expect(batches.departBatches.map((b) => b.clock)).toEqual(['12:00', '16:00']);
  });
});
