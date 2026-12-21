import { LEAVE_TYPES } from '../constants/leaveTypes';
import type { LeaveType } from '../types/models';

/**
 * 預假折抵：用慰勞假、補假、榮譽假把欠部隊的預假還掉（事假、病假、婚、喪…一律不能折）。
 * 使用者（或假參代填）送出 → 連長（或代理複審管理者）核定才生效；
 * 生效後存摺：所選假別「已用」增加、預假欠假同額減少。
 */
export const OFFSET_SOURCE_TYPES = ['COMFORT', 'COMPENSATORY', 'HONOR'] as const satisfies readonly LeaveType[];
export type OffsetSourceType = (typeof OFFSET_SOURCE_TYPES)[number];
export const OFFSET_FIELD: Record<OffsetSourceType, 'comfort' | 'compensatory' | 'honor'> = {
  COMFORT: 'comfort', COMPENSATORY: 'compensatory', HONOR: 'honor',
};

export type AdvanceOffsetStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface AdvanceOffset {
  id: string;
  personId: string;
  personDisplayName: string;
  year: number;
  comfort: number;
  compensatory: number;
  honor: number;
  status: AdvanceOffsetStatus;
  createdBy: string;
  decidedBy: string | null;
  rejectReason: string | null;
  createdAtMs: number;
}

const half = (n: number) => Math.round(n * 2) / 2;
export const offsetTotal = (o: Pick<AdvanceOffset, 'comfort' | 'compensatory' | 'honor'>) => half(o.comfort + o.compensatory + o.honor);

/** 存摺用：某人某年度已核定折抵的各假別日數（只算 APPROVED） */
export function approvedOffsetDays(
  offsets: readonly Pick<AdvanceOffset, 'personId' | 'year' | 'status' | 'comfort' | 'compensatory' | 'honor'>[],
  personId: string, year: number,
): Partial<Record<LeaveType, number>> {
  const out: Partial<Record<LeaveType, number>> = {};
  for (const o of offsets) {
    if (o.personId !== personId || o.year !== year || o.status !== 'APPROVED') continue;
    for (const t of OFFSET_SOURCE_TYPES) out[t] = half((out[t] ?? 0) + (o[OFFSET_FIELD[t]] ?? 0));
  }
  return out;
}

/** 這個人某年度還在等核定的折抵（避免重複送、也先預留額度） */
export function pendingOffsetDays(
  offsets: readonly AdvanceOffset[], personId: string, year: number,
): { total: number; by: Record<OffsetSourceType, number> } {
  const by: Record<OffsetSourceType, number> = { COMFORT: 0, COMPENSATORY: 0, HONOR: 0 };
  for (const o of offsets) {
    if (o.personId !== personId || o.year !== year || o.status !== 'PENDING') continue;
    for (const t of OFFSET_SOURCE_TYPES) by[t] = half(by[t] + o[OFFSET_FIELD[t]]);
  }
  return { total: half(by.COMFORT + by.COMPENSATORY + by.HONOR), by };
}

/**
 * 送出／核定前檢查：每格 0.5 日為單位、至少 0.5 日；各假別不可超過可用剩餘；合計不可超過欠的預假。
 * remainingOf：存摺目前剩餘（已扣掉其他待審折抵）；debt：目前欠預假日數（已扣掉其他待審折抵）
 */
export function validateOffset(
  pick: Record<OffsetSourceType, number>,
  remainingOf: (t: OffsetSourceType) => number,
  debt: number,
): string[] {
  const errs: string[] = [];
  const total = half(pick.COMFORT + pick.COMPENSATORY + pick.HONOR);
  if (debt < 0.5) errs.push('目前沒有欠預假，不用折抵');
  if (total < 0.5) errs.push('請至少選 0.5 日');
  for (const t of OFFSET_SOURCE_TYPES) {
    const n = pick[t];
    if (n < 0 || Math.abs(n * 2 - Math.round(n * 2)) > 1e-9) errs.push(`${LEAVE_TYPES[t].label}要以 0.5 日為單位`);
    else if (n > remainingOf(t) + 1e-9) errs.push(`${LEAVE_TYPES[t].label}只剩 ${Math.max(0, remainingOf(t))} 日，不能折 ${n} 日`);
  }
  if (debt >= 0.5 && total > debt + 1e-9) errs.push(`只欠預假 ${debt} 日，最多折抵 ${debt} 日（目前選了 ${total} 日）`);
  return errs;
}

/** 依順序自動分配（慰→補→榮），方便「一鍵全部還清」 */
export function autoFillOffset(remainingOf: (t: OffsetSourceType) => number, debt: number): Record<OffsetSourceType, number> {
  let left = half(Math.max(0, debt));
  const out: Record<OffsetSourceType, number> = { COMFORT: 0, COMPENSATORY: 0, HONOR: 0 };
  for (const t of OFFSET_SOURCE_TYPES) {
    const n = Math.min(left, Math.floor(Math.max(0, remainingOf(t)) * 2) / 2);
    out[t] = n; left = half(left - n);
  }
  return out;
}

export function offsetSummary(o: Pick<AdvanceOffset, 'comfort' | 'compensatory' | 'honor'>): string {
  return OFFSET_SOURCE_TYPES.filter((t) => o[OFFSET_FIELD[t]] > 0).map((t) => `${LEAVE_TYPES[t].label} ${o[OFFSET_FIELD[t]]} 日`).join('＋');
}
