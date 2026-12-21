import { describe, expect, it } from 'vitest';
import { aggregateHistoryYear, checkHistoryConflict, toEntry, validateHistoryInput, type HistoryInput } from '../../src/utils/historyLedgerEngine';
import { buildWalletYear, availableYears, buildWalletThreeYearSlots } from '../../src/utils/walletEngine';
import { parseHttpDateHeader } from '../../src/hooks/useNetworkTaipeiClock';
import { currentYearTaipei, todayTaipei } from '../../src/utils/taipeiTime';
import { resolveEffectiveOpening } from '../../src/utils/effectiveProfileResolver';
import type { HistoryEntry, LeaveRecord, Personnel, PersonSeniorityRecord } from '../../src/types/models';

function mkPerson(
  pid: string,
  opts: {
    serviceType?: 'VOLUNTEER' | 'CONSCRIPT';
    commissionDate?: string | null;
    approved?: boolean;
  } = {},
): Personnel {
  const profile = {
    name: '測試員',
    rank: '上兵',
    rankTier: 'ENLISTED' as const,
    serviceType: opts.serviceType ?? 'VOLUNTEER',
    department: '一排',
    gender: 'MALE' as const,
    isIndigenous: false,
    indigenousTribe: null,
    residenceZone: 'LOCAL_COUNTY' as const,
    expectedDischargeDate: '2030-06-30',
    commissionDate: opts.commissionDate === undefined ? '2023-07-01' : opts.commissionDate,
    nightOutTier: 'STAY_ELIGIBLE' as const,
  };
  const approved = opts.approved ?? true;
  return {
    personId: pid,
    rollcallPersonId: `rc-${pid}`,
    phone: '0911000088',
    employmentStatus: 'ACTIVE',
    submittedProfile: profile,
    approvedProfile: approved ? profile : null,
    approvalStatus: approved ? 'APPROVED' : 'PENDING',
    createdByMode: 'SEED',
    createdBy: 'seed',
    accountUid: `u-${pid}`,
    mustRefillBalancesOnReturn: false,
  };
}

const base: HistoryInput = { personId: 'p1', year: 2026, leaveType: 'PERSONAL', kind: 'SUMMARY', days: 3, startDate: null, endDate: null, note: '' };

describe('2026 歷史補登（只計日數，不計次數）', () => {
  it('請 3 天即記 3 日：年度合計與有起訖日期明細皆以日數登錄，無起訖不補猜日期', () => {
    expect(validateHistoryInput(base, 2026)).toEqual([]);
    const e = toEntry(base, 'MANUAL');
    expect(e.id).toBe('S_p1_2026_PERSONAL');
    expect(e.days).toBe(3);
    const agg = aggregateHistoryYear([e], 'p1', 2026).get('PERSONAL')!;
    expect(agg.days).toBe(3);

    // 明細留白天數時自動依起訖日數計算（請 3 天記 3 日）
    const detail3 = toEntry({
      personId: 'p1', year: 2026, leaveType: 'COMFORT', kind: 'DETAIL',
      days: null, startDate: '2026-05-01', endDate: '2026-05-03', note: '',
    }, 'MANUAL');
    expect(detail3.days).toBe(3);
  });

  it('合計紀錄不可帶日期；明細一定要有實際日期（不補猜）', () => {
    expect(validateHistoryInput({ ...base, startDate: '2026-01-01', endDate: '2026-01-02' }, 2026).join()).toMatch(/年度合計不可填日期/);
    expect(validateHistoryInput({ ...base, kind: 'DETAIL', days: null }, 2026).join()).toMatch(/實際起訖日/);
  });

  it('明細起日年份須與年度一致、迄日不可早於起日', () => {
    const d: HistoryInput = { ...base, kind: 'DETAIL', days: null };
    expect(validateHistoryInput({ ...d, startDate: '2025-12-31', endDate: '2026-01-01' }, 2026).join()).toMatch(/年份/);
    expect(validateHistoryInput({ ...d, startDate: '2026-03-05', endDate: '2026-03-01' }, 2026).join()).toMatch(/迄日/);
  });

  it('同年同假別：合計與明細不可並存（避免重複加總）', () => {
    const summary = toEntry(base, 'MANUAL');
    const detail = toEntry({ ...base, kind: 'DETAIL', days: 1, startDate: '2026-04-01', endDate: '2026-04-01' }, 'MANUAL');
    expect(checkHistoryConflict(detail, [summary]).ok).toBe(false);
    expect(checkHistoryConflict(summary, [detail]).ok).toBe(false);
    expect(checkHistoryConflict(summary, [summary]).ok).toBe(false);
  });

  it('即使資料庫中意外並存，彙總也以合計為準，明細不再相加', () => {
    const summary: HistoryEntry = { ...toEntry({ ...base, days: 3 }, 'MANUAL') };
    const detail = toEntry({ ...base, kind: 'DETAIL', days: 1, startDate: '2026-04-01', endDate: '2026-04-01' }, 'MANUAL');
    const agg = aggregateHistoryYear([summary, detail], 'p1', 2026).get('PERSONAL')!;
    expect(agg.days).toBe(3);
    expect(agg.ignoredDetails).toBe(1);
  });

  it('跨年日期明細按實際休假日期切分至各年度（不整筆算到起假首日）', () => {
    const crossYear = toEntry({
      personId: 'p1', year: 2026, leaveType: 'COMFORT', kind: 'DETAIL',
      days: 3, startDate: '2026-12-30', endDate: '2027-01-01', note: '跨年請 3 天',
    }, 'MANUAL');
    expect(aggregateHistoryYear([crossYear], 'p1', 2026).get('COMFORT')?.days).toBe(2);
    expect(aggregateHistoryYear([crossYear], 'p1', 2027).get('COMFORT')?.days).toBe(1);
  });
});

describe('存摺年度切換與已用／剩餘日數', () => {
  const hist = [toEntry({ ...base, leaveType: 'COMFORT', days: 10 }, 'IMPORT')];
  const rec: LeaveRecord = { id: 'r1', personId: 'p1', year: 2027, leaveType: 'COMFORT', startAt: '2027-01-08T16:00:00+08:00', endAt: '2027-01-11T07:30:00+08:00', days: 2, status: 'APPROVED', revision: 1 };
  const pending: LeaveRecord = { ...rec, id: 'r2', status: 'PENDING', days: 3 };

  it('2026：無期初額度時，慰假仍清楚顯示已用 10 日、剩餘為 null；事假依法定 7 日顯示已用與剩餘', () => {
    const hPersonal = toEntry({ ...base, leaveType: 'PERSONAL', days: 3 }, 'MANUAL');
    const w = buildWalletYear({ personId: 'p1', year: 2026, history: [...hist, hPersonal], records: [rec], opening: null, isIndigenous: false });
    const comfort = w.rows.find((r) => r.leaveType === 'COMFORT')!;
    expect(comfort.usedDays).toBe(10);
    expect(comfort.remaining).toBeNull();
    expect('count' in comfort).toBe(false);
    const personal = w.rows.find((r) => r.leaveType === 'PERSONAL')!;
    expect(personal.opening).toBe(7);
    expect(personal.usedDays).toBe(3);
    expect(personal.remaining).toBe(4);
    expect(w.totalUsedDays).toBe(13);
  });

  it('2027 起：共用慰假計算機依基本資料自動核算額度，忽略手動期初慰假且不結轉上年度餘額；剩餘 = 當年度額度 − 已核准假單', () => {
    const p1 = mkPerson('p1', { commissionDate: '2023-07-01' }); // 截至 2026/12/31 滿 3 年 5 個月 → 2027 慰假 14 日
    const opening = resolveEffectiveOpening({ personId: 'p1', year: 2027, comfortQuota: 99, carryIn: { compensatory: 2, honor: 1, advanceDebt: 0 }, carryInSource: 'CARRYOVER_CONFIRMED', status: 'APPROVED' });
    const w = buildWalletYear({ personId: 'p1', year: 2027, history: hist, records: [rec, pending], opening, isIndigenous: false, person: p1 });
    const comfort = w.rows.find((r) => r.leaveType === 'COMFORT')!;
    expect(comfort.opening).toBe(14);
    expect(comfort.usedDays).toBe(2);
    expect(comfort.remaining).toBe(12);
    expect(w.rows.find((r) => r.leaveType === 'COMPENSATORY')!.remaining).toBe(2);
  });

  it('2026 保留手動設定期初慰假；2027 與 2028 各自逐年計算（含跨級與前一年不在職折算）且絕不沿用上年度額度或剩餘日數', () => {
    const person = mkPerson('p-tier', { commissionDate: '2021-07-01' });
    const seniorityRecord: PersonSeniorityRecord = {
      personId: 'p-tier',
      priorSegments: [],
      absencePeriods: [{ id: 'tr-2026', kind: 'TRAINING', startDate: '2026-03-01', endDate: '2026-04-30', note: '2026 專長訓 2 個月' }],
    };
    const op2026 = resolveEffectiveOpening({
      personId: 'p-tier', year: 2026, comfortQuota: 16,
      carryIn: { compensatory: 1, honor: 0, advanceDebt: 0 }, carryInSource: null, status: 'APPROVED',
    });
    const rec2026: LeaveRecord = { id: 'r26', personId: 'p-tier', year: 2026, leaveType: 'COMFORT', startAt: '2026-05-01T16:00:00+08:00', endAt: '2026-05-11T07:30:00+08:00', days: 10, status: 'APPROVED', revision: 1 };
    const rec2027: LeaveRecord = { id: 'r27', personId: 'p-tier', year: 2027, leaveType: 'COMFORT', startAt: '2027-06-01T16:00:00+08:00', endAt: '2027-06-05T07:30:00+08:00', days: 3.5, status: 'APPROVED', revision: 1 };
    const rec2028: LeaveRecord = { id: 'r28', personId: 'p-tier', year: 2028, leaveType: 'COMFORT', startAt: '2028-08-01T16:00:00+08:00', endAt: '2028-08-06T07:30:00+08:00', days: 5, status: 'APPROVED', revision: 1 };

    const w2026 = buildWalletYear({ personId: 'p-tier', year: 2026, history: [], records: [rec2026, rec2027, rec2028], opening: op2026, isIndigenous: false, person, seniorityRecord });
    const w2027 = buildWalletYear({ personId: 'p-tier', year: 2027, history: [], records: [rec2026, rec2027, rec2028], opening: null, isIndigenous: false, person, seniorityRecord });
    const w2028 = buildWalletYear({ personId: 'p-tier', year: 2028, history: [], records: [rec2026, rec2027, rec2028], opening: null, isIndigenous: false, person, seniorityRecord });

    expect(w2026.rows.find((r) => r.leaveType === 'COMFORT')).toMatchObject({ opening: 16, usedDays: 10, remaining: 6 });
    expect(w2027.rows.find((r) => r.leaveType === 'COMFORT')).toMatchObject({ opening: 12, usedDays: 3.5, remaining: 8.5 });
    expect(w2028.rows.find((r) => r.leaveType === 'COMFORT')).toMatchObject({ opening: 21, usedDays: 5, remaining: 16 });
  });

  it('2027 起基本資料不足（如志願役未填任官／生效日）時，顯示「基本資料未齊，暫無法計算」，絕不當成 0 日，且不影響其他假別', () => {
    const incompletePerson = mkPerson('p-inc', { serviceType: 'VOLUNTEER', commissionDate: null });
    const op2027 = resolveEffectiveOpening({
      personId: 'p-inc', year: 2027, comfortQuota: 0,
      carryIn: { compensatory: 3, honor: 1, advanceDebt: 0.5 }, carryInSource: 'CARRYOVER_CONFIRMED', status: 'APPROVED',
    });
    const w = buildWalletYear({
      personId: 'p-inc', year: 2027, history: [], records: [], opening: op2027, isIndigenous: false, person: incompletePerson,
    });
    const comfort = w.rows.find((r) => r.leaveType === 'COMFORT')!;
    expect(comfort.opening).toBeNull();
    expect(comfort.remaining).toBeNull();
    expect(comfort.insufficientProfile).toBe(true);
    expect(comfort.note).toBe('基本資料未齊，暫無法計算');

    expect(w.rows.find((r) => r.leaveType === 'COMPENSATORY')).toMatchObject({ opening: 3, usedDays: 0, remaining: 3 });
    expect(w.rows.find((r) => r.leaveType === 'HONOR')).toMatchObject({ opening: 1, usedDays: 0, remaining: 1 });
    expect(w.rows.find((r) => r.leaveType === 'ADVANCE')).toMatchObject({ opening: 0.5, usedDays: 0, remaining: 0.5 });
    expect(w.rows.find((r) => r.leaveType === 'PERSONAL')).toMatchObject({ opening: 7, usedDays: 0, remaining: 7 });
  });

  it('期初未核定 → 慰假以 0 日計（保底），欠假照列', () => {
    const opening = resolveEffectiveOpening({ personId: 'p1', year: 2027, comfortQuota: 14, carryIn: { compensatory: 0, honor: 0, advanceDebt: 1.5 }, carryInSource: null, status: 'PENDING' });
    expect(opening.comfortQuota).toBe(0);
    expect(opening.advanceDebt).toBe(1.5);
    expect(opening.pending?.comfortQuota).toBe(14);
  });

  it('期初慰假待核定，但連長已確認的結轉額度照常採計', () => {
    const opening = resolveEffectiveOpening({ personId: 'p1', year: 2027, comfortQuota: 21, carryIn: { compensatory: 3, honor: 0, advanceDebt: 0 }, carryInSource: 'CARRYOVER_CONFIRMED', status: 'PENDING' });
    expect(opening.comfortQuota).toBe(0);
    expect(opening.compensatory).toBe(3);
  });

  it('病假等人事總處假別：後台沒設定額度就不出現；連長設定 28 日後才顯示剩餘', () => {
    const w = buildWalletYear({ personId: 'p1', year: 2027, history: [], records: [], opening: null, isIndigenous: false });
    expect(w.rows.find((r) => r.leaveType === 'SICK')).toBeUndefined();
    const w2 = buildWalletYear({ personId: 'p1', year: 2027, history: [], records: [], opening: null, isIndigenous: false, rules: { QUOTA_SICK: 28 } });
    expect(w2.rows.find((r) => r.leaveType === 'SICK')!.remaining).toBe(28);
  });

  it('個別年度額度覆寫預設：2027 病假 30 日、2028 停用、其他年度沿用預設 28；事假可依年度改', () => {
    const rules = { QUOTA_SICK: 28, QUOTA_SICK_2027: 30, QUOTA_SICK_2028: 0, QUOTA_PERSONAL_2029: 10, STATUTE_PERSONAL_QUOTA: true };
    const sick = (y: number) => buildWalletYear({ personId: 'p1', year: y, history: [], records: [], opening: null, isIndigenous: false, rules }).rows.find((r) => r.leaveType === 'SICK');
    expect(sick(2026)!.remaining).toBe(28);
    expect(sick(2027)!.remaining).toBe(30);
    expect(sick(2028)).toBeUndefined();
    const personal = (y: number) => buildWalletYear({ personId: 'p1', year: y, history: [], records: [], opening: null, isIndigenous: false, rules }).rows.find((r) => r.leaveType === 'PERSONAL')!.remaining;
    expect(personal(2028)).toBe(7);
    expect(personal(2029)).toBe(10);
  });

  it('身心調適假用了一起扣事假 7 日', () => {
    const rec = { id: 'mh', personId: 'p1', year: 2027, leaveType: 'MENTAL_HEALTH', startAt: '2027-03-01T08:00:00+08:00', endAt: '2027-03-01T17:00:00+08:00', days: 1, status: 'APPROVED', revision: 1 } as LeaveRecord;
    const w = buildWalletYear({ personId: 'p1', year: 2027, history: [], records: [rec], opening: null, isIndigenous: false, rules: { QUOTA_MENTAL_HEALTH: 3 } });
    expect(w.rows.find((r) => r.leaveType === 'PERSONAL')!.remaining).toBe(6);
    expect(w.rows.find((r) => r.leaveType === 'MENTAL_HEALTH')!.remaining).toBe(2);
  });

  it('年度清單：以台灣當年為基準，保留往年（含 2026）與已結轉之未來年度', () => {
    expect(availableYears([2025, 2026], 2027)).toEqual([2025, 2026, 2027]);
    expect(availableYears([], 2028)).toEqual([2026, 2027, 2028]);
    expect(availableYears([2026, 2027, 2028, 2029], 2028)).toEqual([2026, 2027, 2028, 2029]);
  });

  it('我的存摺三格年度列（去年｜今年｜明年）：2024/2025 不列入選項、2026 左格留空，並依網路 UTC 時間精準換算台灣時間跨年推進', () => {
    const beforeNewYearUtc = parseHttpDateHeader('Thu, 31 Dec 2026 15:59:59 GMT')!;
    expect(todayTaipei(beforeNewYearUtc)).toBe('2026-12-31');
    expect(currentYearTaipei(beforeNewYearUtc)).toBe(2026);
    expect(buildWalletThreeYearSlots(currentYearTaipei(beforeNewYearUtc))).toEqual([
      { position: 'PREV', relativeLabel: '去年', year: null, displayLabel: '' },
      { position: 'CURRENT', relativeLabel: '今年', year: 2026, displayLabel: '2026 今年' },
      { position: 'NEXT', relativeLabel: '明年', year: 2027, displayLabel: '2027 明年' },
    ]);

    const taipei2027NewYearUtc = parseHttpDateHeader('Thu, 31 Dec 2026 16:00:00 GMT')!;
    expect(todayTaipei(taipei2027NewYearUtc)).toBe('2027-01-01');
    expect(currentYearTaipei(taipei2027NewYearUtc)).toBe(2027);
    expect(buildWalletThreeYearSlots(currentYearTaipei(taipei2027NewYearUtc)).map((s) => s.displayLabel)).toEqual([
      '2026 去年',
      '2027 今年',
      '2028 明年',
    ]);

    expect(buildWalletThreeYearSlots(2028).map((s) => s.displayLabel)).toEqual(['2027 去年', '2028 今年', '2029 明年']);
    expect(buildWalletThreeYearSlots(2032).map((s) => s.displayLabel)).toEqual(['2031 去年', '2032 今年', '2033 明年']);
  });
});
