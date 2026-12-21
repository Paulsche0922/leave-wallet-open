import { describe, expect, it } from 'vitest';
import { carryInFromProposal, mergeConfirmedCarryover, validateCarryIn, validateProposal } from '../../src/utils/annualRolloverEngine';
import { computeDischarge, canRequestAdvanceLeave } from '../../src/utils/separationAndDischargeEngine';
import { summarizePunishments, validateIssue, buildPunishment, validateLift } from '../../src/utils/punishmentEngine';
import { countRedDaysBetween, currentYearTaipei, normalizeDateInput, resolveYearInput, todayTaipei } from '../../src/utils/taipeiTime';
import type { CarryoverProposal } from '../../src/types/models';

const proposal: CarryoverProposal = { id: 'p1_2026', personId: 'p1', fromYear: 2026, toYear: 2027, proposed: { compensatory: 2, honor: 1, advanceDebt: 0.5 }, basis: '紙本', status: 'PROPOSED' };

describe('跨年結轉：依選定年度帶到下一年，確認後才結轉', () => {
  it('未確認提案不可帶入期初', () => {
    expect(carryInFromProposal(proposal)).toBeNull();
    expect(() => mergeConfirmedCarryover(null, proposal)).toThrow(/尚未經連長確認/);
  });
  it('確認後帶入下一年度期初並標示來源（2026→2027、2027→2028、2028→2029 連續結轉）', () => {
    const o2027 = mergeConfirmedCarryover(null, { ...proposal, status: 'CONFIRMED' });
    expect(o2027.year).toBe(2027);
    expect(o2027.carryIn).toEqual({ compensatory: 2, honor: 1, advanceDebt: 0.5 });
    expect(o2027.carryInSource).toBe('CARRYOVER_CONFIRMED');
    expect(o2027.status).toBe('PENDING');

    const p2027to2028: CarryoverProposal = {
      id: 'p1_2027', personId: 'p1', fromYear: 2027, toYear: 2028,
      proposed: { compensatory: 3.5, honor: 1, advanceDebt: 0 }, basis: '2027 年底結算', status: 'CONFIRMED',
    };
    expect(validateProposal(p2027to2028)).toEqual([]);
    const o2028 = mergeConfirmedCarryover({ ...o2027, year: 2028, comfortQuota: 14, status: 'APPROVED' }, p2027to2028);
    expect(o2028).toMatchObject({ year: 2028, comfortQuota: 14, status: 'APPROVED', carryIn: { compensatory: 3.5, honor: 1, advanceDebt: 0 }, carryInSource: 'CARRYOVER_CONFIRMED' });

    const p2028to2029: CarryoverProposal = {
      id: 'p1_2028', personId: 'p1', fromYear: 2028, toYear: 2029,
      proposed: { compensatory: 1.5, honor: 0.5, advanceDebt: 1 }, basis: '2028 年底結算', status: 'CONFIRMED',
    };
    expect(validateProposal(p2028to2029)).toEqual([]);
    const o2029 = mergeConfirmedCarryover(null, p2028to2029);
    expect(o2029).toMatchObject({ year: 2029, comfortQuota: 0, carryIn: { compensatory: 1.5, honor: 0.5, advanceDebt: 1 }, carryInSource: 'CARRYOVER_CONFIRMED' });
  });
  it('年底歸零的假別（慰假等）不可出現在結轉提案', () => {
    expect(validateCarryIn({ compensatory: 1, honor: 0, advanceDebt: 0, comfort: 3 } as never).join()).toMatch(/年底歸零/);
    expect(validateProposal({ fromYear: 2026, toYear: 2028, proposed: proposal.proposed, basis: 'x' }).join()).toMatch(/下一年度/);
  });
});

describe('退伍前可休假與欠假警告', () => {
  const base = { today: '2027-01-04', comfortRemaining: 3, compensatory: 1, honor: 0, advanceDebt: 0, unexecutedConfinementDays: 0 };
  it('欠預假且距退伍 ≤ 60 日 → 紅燈並鎖預假', () => {
    const r = computeDischarge({ ...base, expectedDischargeDate: '2027-02-28', advanceDebt: 1.5 });
    expect(r.daysUntilDischarge).toBe(55);
    expect(r.hasUnpaidAdvanceDebtWarning).toBe(true);
    expect(r.triggeredBy).toContain('WITHIN_60_DAYS');
    expect(canRequestAdvanceLeave(r).ok).toBe(false);
    expect(r.warningText).toMatch(/2027\/02\/28 退伍，目前尚欠部隊 1.5 日假/);
  });
  it('距退伍很遠但紅字假日不足以還假 → 也警告', () => {
    const r = computeDischarge({ ...base, expectedDischargeDate: '2027-04-30', advanceDebt: 30 });
    expect(r.triggeredBy).toEqual(['RED_DAYS_INSUFFICIENT']);
  });
  it('沒有欠假 → 不警告；國定假日未確認時只計週末並標示試算', () => {
    const r = computeDischarge({ ...base, expectedDischargeDate: '2027-02-28' });
    expect(r.hasUnpaidAdvanceDebtWarning).toBe(false);
    expect(r.notes.join()).toMatch(/試算/);
    expect(r.estimatedRemainingLeave).toBe(3 + 1 + r.redDaysBeforeDischarge);
  });
  it('未執行禁足也觸發', () => {
    const r = computeDischarge({ ...base, expectedDischargeDate: '2027-02-10', unexecutedConfinementDays: 7 });
    expect(r.hasUnpaidAdvanceDebtWarning).toBe(true);
  });
  it('國定假日規則確認後才計入', () => {
    const args = { ...base, expectedDischargeDate: '2027-01-20', holidays: ['2027-01-13'] };
    expect(computeDischarge(args).redDaysBeforeDischarge).toBe(4);
    expect(computeDischarge({ ...args, rules: { PENDING_NATIONAL_HOLIDAYS: true } }).redDaysBeforeDischarge).toBe(5);
  });
});

describe('三級處分', () => {
  it('非連長不可下達；事由必填；天數／次數範圍', () => {
    expect(validateIssue('hr', { personId: 'p', type: 'CONFINEMENT', startDate: '2027-01-01', days: 7, reason: '違規' })).toContain('只有連長可以下達處分');
    expect(validateIssue('commander', { personId: 'p', type: 'CONFINEMENT', startDate: '2027-01-01', days: 7, reason: '' }).join()).toMatch(/事由/);
    expect(validateIssue('commander', { personId: 'p', type: 'CANCEL_EARLY_LEAVE', startDate: '2027-01-01', count: 0, reason: '違規' }).join()).toMatch(/次數/);
  });
  it('禁止外散宿計算區間迄日；彙總剩餘次數與禁足天數', () => {
    const ban = buildPunishment('b', { personId: 'p', type: 'BAN_NIGHTOUT', startDate: '2027-01-01', days: 30, reason: '違規' });
    expect(ban.endDate).toBe('2027-01-30');
    const cancel = buildPunishment('c', { personId: 'p', type: 'CANCEL_EARLY_LEAVE', startDate: '2027-01-01', count: 2, reason: '違規' });
    const conf = { ...buildPunishment('d', { personId: 'p', type: 'CONFINEMENT', startDate: '2027-01-01', days: 7, reason: '違規' }), executedDays: 2 };
    const s = summarizePunishments([ban, cancel, conf], '2027-01-10');
    expect(s.unexecutedConfinementDays).toBe(5);
    expect(s.remainingCancelEarlyLeaveCount).toBe(2);
    expect(s.isNightOutBannedToday).toBe(true);
    expect(validateLift('commander', ban, '').join()).toMatch(/解除事由/);
  });
});

describe('台灣時間', () => {
  it('UTC 16:30 已是台灣隔天', () => {
    expect(todayTaipei(new Date('2026-12-31T16:30:00Z'))).toBe('2027-01-01');
  });
  it('民國年與斜線日期正規化；非法日期拒絕', () => {
    expect(normalizeDateInput('116/1/5')).toBe('2027-01-05');
    expect(normalizeDateInput('2027/2/30')).toBeNull();
  });
  it('紅字假日計數（開區間）', () => {
    expect(countRedDaysBetween('2027-01-01', '2027-01-11')).toBe(4); // 1/2,1/3,1/9,1/10
  });
  it('台灣當年與選填年度解析：未指定時自動用台灣時間當年（含 2028 跨年）', () => {
    const in2028 = new Date('2027-12-31T16:30:00Z'); // 台灣時間 2028-01-01 00:30
    expect(currentYearTaipei(in2028)).toBe(2028);
    expect(resolveYearInput('', in2028)).toEqual({ year: 2028, error: null });
    expect(resolveYearInput(undefined, in2028)).toEqual({ year: 2028, error: null });
    expect(resolveYearInput('2026', in2028)).toEqual({ year: 2026, error: null });
    expect(resolveYearInput(2029, in2028)).toEqual({ year: 2029, error: null });
    expect(resolveYearInput('abc', in2028).error).toMatch(/年度須為/);
  });
});
