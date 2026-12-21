import type { CarryIn, CarryoverProposal, HistoryEntry, LeaveType, OpeningBalance } from '../types/models';
import { toEntry } from './historyLedgerEngine';
import type { EffectiveOpening } from './effectiveProfileResolver';
import type { WalletYear } from './walletEngine';
import { MANUAL_OPENING_COMFORT_MAX_YEAR } from './annualComfortQuotaResolver';

/**
 * 期初假數填報：假參／連長只要照紙本假卡輸入「目前剩餘」，系統自動換算成期初額度
 * （期初 = 目前剩餘 + App 內本年度已用 − 留守／連長核給等其他加項），不必重匯整份名冊。
 */
export interface RemainingInput { comfort: number | null; compensatory: number; honor: number; advanceDebt: number }
export interface OpeningPlanValues { comfortQuota: number | null; carry: CarryIn }

export const OPENING_ENTRY_BASIS = '期初假數填報（依紙本假卡）';
const BIG = 1000;
const half = (n: number) => Math.max(0, Math.round(n * 2) / 2);
const rem = (w: WalletYear, t: string) => w.rows.find((r) => r.leaveType === t)?.remaining ?? 0;

export const comfortEditable = (year: number) => year <= MANUAL_OPENING_COMFORT_MAX_YEAR;

function trialOpening(o: Partial<EffectiveOpening>): EffectiveOpening {
  return { comfortQuota: 0, compensatory: 0, honor: 0, advanceDebt: 0, isApproved: true, pending: null, ...o };
}

/** 目前存摺剩餘（照現有期初計算） */
export function currentRemaining(build: (op: EffectiveOpening | null) => WalletYear, effective: EffectiveOpening | null): RemainingInput {
  const w = build(effective);
  return { comfort: rem(w, 'COMFORT'), compensatory: rem(w, 'COMPENSATORY'), honor: rem(w, 'HONOR'), advanceDebt: rem(w, 'ADVANCE') };
}

/**
 * 由「紙本假卡目前剩餘」反推期初：用很大的試算期初避開「補假用超轉欠假」「榮譽假不顯示負數」等折算，
 * 得到每個假別的 App 內淨變動，再用輸入的剩餘扣回去。
 */
export function solveOpening(build: (op: EffectiveOpening | null) => WalletYear, year: number, typed: RemainingInput): OpeningPlanValues {
  const a = build(trialOpening({ comfortQuota: BIG, compensatory: BIG, honor: BIG }));
  const b = build(trialOpening({ comfortQuota: BIG, compensatory: BIG, honor: BIG, advanceDebt: BIG })); // 各假別都給足，避免用超改記預假干擾反推
  const delta = (w: WalletYear, t: string) => rem(w, t) - BIG;
  return {
    comfortQuota: comfortEditable(year) && typed.comfort !== null ? half(typed.comfort - delta(a, 'COMFORT')) : null,
    carry: {
      compensatory: half(typed.compensatory - delta(a, 'COMPENSATORY')),
      honor: half(typed.honor - delta(a, 'HONOR')),
      advanceDebt: half(typed.advanceDebt - delta(b, 'ADVANCE')),
    },
  };
}

export type EntryState = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';

/** 人員目前的期初狀態（給人名圖示顯示） */
export function entryState(year: number, opening: OpeningBalance | null, proposal: CarryoverProposal | null, historyPending = false): EntryState {
  if (historyPending || proposal?.status === 'PROPOSED' || (opening?.status === 'PENDING' && comfortEditable(year))) return 'PENDING';
  if (opening?.status === 'APPROVED') return 'APPROVED';
  if (proposal?.status === 'REJECTED' || opening?.status === 'REJECTED') return 'REJECTED';
  return 'NONE';
}

const sameCarry = (a: CarryIn, b: CarryIn) => a.compensatory === b.compensatory && a.honor === b.honor && a.advanceDebt === b.advanceDebt;
const ZERO: CarryIn = { compensatory: 0, honor: 0, advanceDebt: 0 };
const zeroCarry = (c: CarryIn) => c.compensatory === 0 && c.honor === 0 && c.advanceDebt === 0;

export interface EntryContext { personId: string; year: number; opening: OpeningBalance | null; proposal: CarryoverProposal | null }

/** 寫入計畫（純函式，方便測試）：服務層依此組 Firestore 寫入 */
export interface EntryPlan {
  /** 第一段：建立／更新／重新送出結轉提案（假參送審；連長則接著第二段直接確認） */
  propose: 'create' | 'update' | 'reopen' | null;
  /** 第二段（僅連長）：提案改 CONFIRMED 並同批寫入期初 */
  confirm: boolean;
  /** 期初文件要寫成的內容（null＝不動期初） */
  opening: Omit<OpeningBalance, 'updatedBy' | 'updatedAt'> | null;
  /** 假參只改慰假時，用 update 只動 comfortQuota/status */
  openingMode: 'set' | 'comfortOnly' | null;
  error: string | null;
}

export function planEntry(ctx: EntryContext, v: OpeningPlanValues, isCommander: boolean): EntryPlan {
  const { year, opening, proposal } = ctx;
  const comfortOk = comfortEditable(year);
  const comfort = comfortOk ? (v.comfortQuota ?? opening?.comfortQuota ?? 0) : (opening?.comfortQuota ?? 0);
  const comfortChanged = comfortOk && v.comfortQuota !== null && (v.comfortQuota !== (opening?.comfortQuota ?? 0) || opening?.status !== 'APPROVED');
  const locked = proposal?.status === 'CONFIRMED';
  const pendingCarry = proposal?.status === 'PROPOSED';
  const approvedCarry = opening?.status === 'APPROVED' ? opening.carryIn : null;
  const proposeKind = (): EntryPlan['propose'] => {
    if (!proposal) return 'create';
    if (proposal.status === 'REJECTED') return 'reopen';
    if (proposal.status === 'PROPOSED' && sameCarry(proposal.proposed, v.carry)) return null;
    return 'update';
  };
  const none: EntryPlan = { propose: null, confirm: false, opening: null, openingMode: null, error: null };
  const same: EntryPlan = { ...none, error: '數字跟目前一樣，不用送出' };

  if (!isCommander) {
    const reference = pendingCarry ? proposal.proposed : (approvedCarry ?? ZERO);
    const needCarry = !sameCarry(v.carry, reference);
    if (needCarry && locked) return { ...none, error: '補假／榮譽假／欠預假已由連長核定過，要更正請連長直接修改' };
    const plan: EntryPlan = { ...none, propose: needCarry ? proposeKind() : null };
    if (comfortChanged) {
      plan.opening = opening ? { ...stripMeta(opening), comfortQuota: comfort, status: 'PENDING' }
        : { personId: ctx.personId, year, comfortQuota: comfort, carryIn: { ...ZERO }, carryInSource: null, status: 'PENDING' };
      plan.openingMode = opening ? 'comfortOnly' : 'set';
    }
    return plan.propose || plan.opening ? plan : same;
  }

  // 連長：直接生效（同時把假參送來、還沒核定的一併處理掉）
  const carryChanged = !approvedCarry || !sameCarry(approvedCarry, v.carry);
  if (!carryChanged && !comfortChanged && !pendingCarry && opening?.status === 'APPROVED') return same;
  const base = { personId: ctx.personId, year, comfortQuota: comfort, carryIn: v.carry, status: 'APPROVED' as const };
  if (locked && !sameCarry(proposal.proposed, v.carry)) {
    if (!comfortOk) return { ...none, error: `${year} 年的結轉額度已核定，不能再改` };
    return { ...none, opening: { ...base, carryInSource: null }, openingMode: 'set' };
  }
  if (locked) return { ...none, opening: { ...base, carryInSource: 'CARRYOVER_CONFIRMED' }, openingMode: 'set' };
  if (zeroCarry(v.carry) && !proposal) {
    if (!comfortOk) return { ...none, error: '沒有要寫入的數字' };
    return { ...none, opening: { ...base, carryInSource: null }, openingMode: 'set' };
  }
  return { propose: proposeKind(), confirm: true, opening: { ...base, carryInSource: 'CARRYOVER_CONFIRMED' }, openingMode: 'set', error: null };
}

function stripMeta(o: OpeningBalance): Omit<OpeningBalance, 'updatedBy' | 'updatedAt'> {
  return { personId: o.personId, year: o.year, comfortQuota: o.comfortQuota, carryIn: o.carryIn, carryInSource: o.carryInSource, status: o.status };
}

/** 其他人事總處假別：填「今年已請幾天」，寫成年度合計補登（連長核定後進存摺） */
export const OTHER_LEAVE_TYPES: { type: LeaveType; icon: string; only?: 'FEMALE' | 'MALE' | 'INDIGENOUS' }[] = [
  { type: 'PERSONAL', icon: '事' }, { type: 'SICK', icon: '病' }, { type: 'FAMILY_CARE', icon: '家' },
  { type: 'MENTAL_HEALTH', icon: '心' }, { type: 'MENSTRUAL', icon: '生', only: 'FEMALE' }, { type: 'MARRIAGE', icon: '婚' },
  { type: 'BEREAVEMENT', icon: '喪' }, { type: 'MATERNITY', icon: '產', only: 'FEMALE' }, { type: 'PRENATAL', icon: '檢', only: 'FEMALE' },
  { type: 'PATERNITY', icon: '陪', only: 'MALE' }, { type: 'INDIGENOUS', icon: '祭', only: 'INDIGENOUS' },
  { type: 'OFFICIAL', icon: '公' }, { type: 'TRAINING_END', icon: '訓' },
];

export function otherTypesFor(p: { gender?: string | null; isIndigenous?: boolean }) {
  return OTHER_LEAVE_TYPES.filter((o) => !o.only || (o.only === 'INDIGENOUS' ? p.isIndigenous : p.gender === o.only));
}

/**
 * 由「今年已請天數」產生年度合計補登：合計 = 輸入 − App 正式假單已用（年度合計會取代原有補登明細）。
 * 和目前補登一樣就不送；prevDays 讓連長核定時能擋下送出後才被改過的存摺。
 */
export function usedToHistory(personId: string, year: number, typed: Partial<Record<LeaveType, number>>,
  formalUsed: Partial<Record<LeaveType, number>>, used: Partial<Record<LeaveType, number>>, summaryDays: Partial<Record<LeaveType, number | null>>): (HistoryEntry & { prevDays: number | null })[] {
  const out: (HistoryEntry & { prevDays: number | null })[] = [];
  for (const [t, v] of Object.entries(typed) as [LeaveType, number][]) {
    if (v === undefined || v === (used[t] ?? 0)) continue;
    const days = half(v - (formalUsed[t] ?? 0));
    const prev = summaryDays[t] ?? null;
    if (prev === days) continue;
    out.push({ ...toEntry({ personId, year, leaveType: t, kind: 'SUMMARY', days, startDate: null, endDate: null, note: OPENING_ENTRY_BASIS }, 'MANUAL'), prevDays: prev });
  }
  return out;
}
