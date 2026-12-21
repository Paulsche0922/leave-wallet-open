import { describe, expect, it } from 'vitest';
import { buildWalletYear } from '../../src/utils/walletEngine';
import { toEntry } from '../../src/utils/historyLedgerEngine';
import { resolveEffectiveOpening, type EffectiveOpening } from '../../src/utils/effectiveProfileResolver';
import { currentRemaining, entryState, otherTypesFor, planEntry, solveOpening, usedToHistory } from '../../src/utils/openingEntryEngine';
import type { CarryoverProposal, OpeningBalance } from '../../src/types/models';

const used = (leaveType: 'COMFORT' | 'COMPENSATORY' | 'ADVANCE', days: number) =>
  toEntry({ personId: 'p1', year: 2026, leaveType, kind: 'SUMMARY', days, startDate: null, endDate: null, note: '' }, 'IMPORT');
const history = [used('COMFORT', 2), used('COMPENSATORY', 3), used('ADVANCE', 1)];
const grants = [{ personId: 'p1', year: 2026, days: 1, status: 'ACTIVE' }];
const build = (op: EffectiveOpening | null) => buildWalletYear({ personId: 'p1', year: 2026, history, records: [], isIndigenous: false, opening: op, honorGrants: grants });
const zero = { compensatory: 0, honor: 0, advanceDebt: 0 };
const opening = (o: Partial<OpeningBalance>): OpeningBalance => ({ personId: 'p1', year: 2026, comfortQuota: 0, carryIn: zero, carryInSource: null, status: 'APPROVED', ...o });
const proposal = (o: Partial<CarryoverProposal>): CarryoverProposal => ({ id: 'p1_2025', personId: 'p1', fromYear: 2025, toYear: 2026, proposed: zero, basis: 'x', status: 'PROPOSED', ...o });

describe('期初假數填報：照紙本假卡「目前剩餘」反推期初', () => {
  it('期初 = 剩餘 + App 已用 − 連長核給；寫回後存摺剩餘等於輸入', () => {
    const v = solveOpening(build, 2026, { comfort: 5, compensatory: 17, honor: 0, advanceDebt: 2 });
    expect(v.comfortQuota).toBe(7);
    expect(v.carry).toEqual({ compensatory: 20, honor: 0, advanceDebt: 1 });
    const op = resolveEffectiveOpening(opening({ comfortQuota: v.comfortQuota!, carryIn: v.carry }));
    expect(currentRemaining(build, op)).toEqual({ comfort: 5, compensatory: 17, honor: 1, advanceDebt: 2 });
  });
  it('2027 年起慰假自動計算，不產生慰假期初', () => {
    expect(solveOpening(build, 2027, { comfort: 5, compensatory: 0, honor: 0, advanceDebt: 0 }).comfortQuota).toBeNull();
  });
});

describe('期初假數填報：寫入計畫', () => {
  const ctx = (o: OpeningBalance | null, p: CarryoverProposal | null, year = 2026) => ({ personId: 'p1', year, opening: o, proposal: p });
  const vals = { comfortQuota: 5, carry: { compensatory: 17, honor: 0, advanceDebt: 0 } };

  it('假參：沒有任何資料 ➔ 新增結轉提案＋慰假 PENDING 期初，等連長核定', () => {
    const plan = planEntry(ctx(null, null), vals, false);
    expect(plan.propose).toBe('create');
    expect(plan.confirm).toBe(false);
    expect(plan.opening).toMatchObject({ status: 'PENDING', comfortQuota: 5, carryIn: zero, carryInSource: null });
    expect(plan.openingMode).toBe('set');
    expect(entryState(2026, null, null)).toBe('NONE');
  });
  it('假參：被退回的提案可重送；已核定的結轉不能由假參改', () => {
    expect(planEntry(ctx(null, proposal({ status: 'REJECTED' })), vals, false).propose).toBe('reopen');
    const locked = planEntry(ctx(opening({ carryIn: zero, carryInSource: 'CARRYOVER_CONFIRMED' }), proposal({ status: 'CONFIRMED' })), vals, false);
    expect(locked.error).toMatch(/連長/);
  });
  it('假參：只改慰假 ➔ 只更新 comfortQuota/status', () => {
    const o = opening({ comfortQuota: 3, carryIn: vals.carry });
    const plan = planEntry(ctx(o, null), vals, false);
    expect(plan.propose).toBeNull();
    expect(plan.openingMode).toBe('comfortOnly');
  });
  it('連長：送提案並同批確認，期初直接 APPROVED', () => {
    const plan = planEntry(ctx(null, null), vals, true);
    expect(plan).toMatchObject({ propose: 'create', confirm: true, openingMode: 'set' });
    expect(plan.opening).toMatchObject({ status: 'APPROVED', carryInSource: 'CARRYOVER_CONFIRMED', comfortQuota: 5, carryIn: vals.carry });
  });
  it('連長核定假參送來的同數字 ➔ 不重送提案、只確認', () => {
    const plan = planEntry(ctx(opening({ status: 'PENDING', comfortQuota: 5 }), proposal({ proposed: vals.carry })), vals, true);
    expect(plan.propose).toBeNull();
    expect(plan.confirm).toBe(true);
    expect(entryState(2026, opening({ status: 'PENDING' }), null)).toBe('PENDING');
  });
  it('連長更正已核定的 2026 結轉 ➔ 直接改期初（不走提案）；2027 則擋下', () => {
    const o = opening({ carryIn: { compensatory: 3, honor: 0, advanceDebt: 0 }, carryInSource: 'CARRYOVER_CONFIRMED' });
    const p = proposal({ status: 'CONFIRMED', proposed: o.carryIn });
    expect(planEntry(ctx(o, p), vals, true).opening).toMatchObject({ carryInSource: null, status: 'APPROVED', carryIn: vals.carry });
    const p27 = { ...p, fromYear: 2026, toYear: 2027 };
    expect(planEntry(ctx({ ...o, year: 2027 }, p27, 2027), { comfortQuota: null, carry: vals.carry }, true).error).toMatch(/不能再改/);
  });
  it('數字沒變 ➔ 不送', () => {
    const o = opening({ comfortQuota: 5, carryIn: vals.carry });
    expect(planEntry(ctx(o, null), vals, true).error).toMatch(/一樣/);
    expect(planEntry(ctx(o, null), vals, false).error).toMatch(/一樣/);
  });
});

describe('期初假數填報：其他人事總處假別（今年已請幾天）', () => {
  it('依性別／原民列出假別', () => {
    const male = otherTypesFor({ gender: 'MALE', isIndigenous: false }).map((o) => o.type);
    expect(male).toEqual(expect.arrayContaining(['PERSONAL', 'SICK', 'MARRIAGE', 'BEREAVEMENT', 'PATERNITY', 'OFFICIAL']));
    expect(male).not.toContain('MATERNITY');
    expect(male).not.toContain('INDIGENOUS');
    const female = otherTypesFor({ gender: 'FEMALE', isIndigenous: true }).map((o) => o.type);
    expect(female).toEqual(expect.arrayContaining(['MATERNITY', 'MENSTRUAL', 'INDIGENOUS']));
    expect(female).not.toContain('PATERNITY');
  });
  it('年度合計 = 已請 − App 正式假單；沒改的不送，帶原補登日數', () => {
    const sets = usedToHistory('p1', 2026, { BEREAVEMENT: 5, PERSONAL: 2, SICK: 1 }, { PERSONAL: 1 }, { PERSONAL: 2, SICK: 0 }, { SICK: 3 });
    expect(sets.map((s) => [s.leaveType, s.days, s.prevDays])).toEqual([['BEREAVEMENT', 5, null], ['SICK', 1, 3]]);
    expect(sets[0]).toMatchObject({ id: 'S_p1_2026_BEREAVEMENT', kind: 'SUMMARY', source: 'MANUAL' });
  });
});

describe('慰勞假年底歸零提醒（第 4 季）', () => {
  it('10～12 月且還有剩才提醒', async () => {
    const { comfortYearEndReminder } = await import('../../src/utils/comfortYearEnd');
    expect(comfortYearEndReminder(2026, 5, '2026-12-20')).toEqual({ remaining: 5, daysLeft: 12 });
    expect(comfortYearEndReminder(2026, 5, '2026-10-01')?.daysLeft).toBe(92);
    expect(comfortYearEndReminder(2026, 5, '2026-09-30')).toBeNull();
    expect(comfortYearEndReminder(2026, 0, '2026-12-20')).toBeNull();
    expect(comfortYearEndReminder(2025, 5, '2026-12-20')).toBeNull();
  });
});
