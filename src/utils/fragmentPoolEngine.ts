import { usesFragmentPool, LEAVE_TYPE_KEYS } from '../constants/leaveTypes';
import type { LeaveRecord, LeaveRequest, LeaveType } from '../types/models';
import type { FractionalSettlement } from '../types/phase3Models';
import { prevYearMonthOf } from './leaveQuotaEngine';

/** 每月底零碎池滿 4 小時折 0.5 日（每個假別各自一池；預假池＝欠部隊的時數） */
export const FRAGMENT_HOURS_PER_HALF_DAY = 4;

const half = (n: number) => Math.round(n * 2) / 2;

export interface FragmentPoolLine {
  leaveType: LeaveType;
  carryInHours: number;
  approvedHours: number;
  pendingHours: number;
  /** 已核准＋上月帶入（月底折算用） */
  totalHours: number;
  /** 再請幾小時就滿 4 小時、月底扣 0.5 日 */
  hoursToNextHalfDay: number;
  /** 依目前已核准時數，月底會折成幾日 */
  settleDaysIfNow: number;
  settled: FractionalSettlement | null;
}

/** 某人某月的零碎池：每個假別各自一池（已核准、待審、上月帶入） */
export function buildFragmentPool(opts: {
  personId: string; yearMonth: string;
  records: readonly LeaveRecord[]; requests: readonly LeaveRequest[]; settlements: readonly FractionalSettlement[];
}): FragmentPoolLine[] {
  const prev = prevYearMonthOf(opts.yearMonth);
  const inMonth = (iso: string) => iso.slice(0, 7) === opts.yearMonth;
  const types = new Set<LeaveType>();
  const approved = new Map<LeaveType, number>();
  const pending = new Map<LeaveType, number>();
  for (const r of opts.records) {
    if (r.personId !== opts.personId || r.status !== 'APPROVED' || !usesFragmentPool(r.leaveType) || !((r.fractionalHours ?? 0) > 0) || !inMonth(r.startAt)) continue;
    approved.set(r.leaveType, half((approved.get(r.leaveType) ?? 0) + r.fractionalHours!)); types.add(r.leaveType);
  }
  for (const q of opts.requests) {
    if (q.personId !== opts.personId || !usesFragmentPool(q.leaveType) || !(q.fractionalHours > 0) || !inMonth(q.startAt)) continue;
    if (!['PENDING_HR', 'PENDING_COMMANDER', 'AWAITING_BATTALION'].includes(q.status)) continue;
    pending.set(q.leaveType, half((pending.get(q.leaveType) ?? 0) + q.fractionalHours)); types.add(q.leaveType);
  }
  const settleOf = (ym: string, t: LeaveType) => opts.settlements.find((s) => s.personId === opts.personId && s.yearMonth === ym && s.leaveType === t) ?? null;
  for (const s of opts.settlements) if (s.personId === opts.personId && s.yearMonth === prev && s.carryOutHours > 0 && usesFragmentPool(s.leaveType)) types.add(s.leaveType);
  return [...types].map((t) => {
    const settled = settleOf(opts.yearMonth, t);
    const carryInHours = settled?.carryInHours ?? settleOf(prev, t)?.carryOutHours ?? 0;
    const approvedHours = approved.get(t) ?? 0;
    const totalHours = half(carryInHours + approvedHours);
    const rem = totalHours % FRAGMENT_HOURS_PER_HALF_DAY;
    return {
      leaveType: t, carryInHours, approvedHours, pendingHours: pending.get(t) ?? 0, totalHours,
      hoursToNextHalfDay: half(FRAGMENT_HOURS_PER_HALF_DAY - rem),
      settleDaysIfNow: Math.floor(totalHours / FRAGMENT_HOURS_PER_HALF_DAY) * 0.5,
      settled,
    };
  }).sort((a, b) => (a.leaveType === 'ADVANCE' ? 1 : 0) - (b.leaveType === 'ADVANCE' ? 1 : 0) || LEAVE_TYPE_KEYS.indexOf(a.leaveType) - LEAVE_TYPE_KEYS.indexOf(b.leaveType));
}

/**
 * 零碎假「未月結先預扣」：當年度各月份零碎時數（已核准）逐月累加，已月結的月份以結算的帶出時數接續，
 * 還沒月結的月份每滿 4 小時先算 0.5 日（存摺立即顯示已用／剩餘；月底連長月結後改由正式假單入帳，不重複扣）。
 */
export function projectUnsettledFragmentDays(opts: {
  personId: string; year: number; uptoYearMonth: string;
  records: readonly LeaveRecord[]; settlements: readonly FractionalSettlement[];
}): Partial<Record<LeaveType, number>> {
  const out: Partial<Record<LeaveType, number>> = {};
  const hoursBy = new Map<string, number>();
  for (const r of opts.records) {
    if (r.personId !== opts.personId || r.status !== 'APPROVED' || !((r.fractionalHours ?? 0) > 0)) continue; // 公假也算進「已用」讓人看得到請了多少（不進池、不月結）；含 1 日＋超出小時的單（與月結一致）
    if (Number(r.startAt.slice(0, 4)) !== opts.year) continue;
    const k = `${r.startAt.slice(0, 7)}|${r.leaveType}`;
    hoursBy.set(k, half((hoursBy.get(k) ?? 0) + r.fractionalHours!));
  }
  const types = new Set([...hoursBy.keys()].map((k) => k.split('|')[1] as LeaveType));
  for (const t of types) {
    let carry = 0; let days = 0;
    for (let m = 1; m <= 12; m++) {
      const ym = `${opts.year}-${String(m).padStart(2, '0')}`;
      if (ym > opts.uptoYearMonth) break;
      const settled = opts.settlements.find((s) => s.personId === opts.personId && s.yearMonth === ym && s.leaveType === t);
      if (settled) { carry = settled.carryOutHours; continue; }
      const total = half(carry + (hoursBy.get(`${ym}|${t}`) ?? 0));
      days += Math.floor(total / FRAGMENT_HOURS_PER_HALF_DAY) * 0.5;
      carry = half(total % FRAGMENT_HOURS_PER_HALF_DAY);
    }
    if (days > 0) out[t] = days;
  }
  return out;
}
