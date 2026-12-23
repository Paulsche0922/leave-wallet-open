import { usesFragmentPool, DAY_LEAVE_TYPE_KEYS, LEAVE_TYPES } from '../constants/leaveTypes';
import type { FractionalSettlement, LeaveRecord, LeaveType, Personnel } from '../types/models';
import { personName } from '../hooks/useLedger';

/**
 * 三段請假時數級距與月底零碎假時池結算引擎（SPEC §5.2、§5.3、AGENTS §2.6）：
 * - 0.5 ~ 3.5 小時：當次 days = 0、fractionalHours = h，進入該假別零碎池；月底每滿 4.0h 進位扣 0.5 日，未滿 4.0h 零頭跨月保留。
 * - 4.0 ~ 7.5 小時：當次直接計 0.5 日（fractionalHours = 0）。
 * - 8.0 ~ 10 小時（單日）：8 小時計 1.0 日，超過 8 小時的部分（fractionalHours = h - 8）進該假別零碎池；例：10 小時＝1 日＋2 小時。
 * - 12 月底跨年連動跨年三分類：RESET 類（慰／事／病／祭儀等）未滿 4h 之零頭強制歸零；CARRY 類（補／榮／預）全額跨年保留。
 */
export type HourBracketTier = 'FRACTIONAL_POOL' | 'HALF_DAY' | 'FULL_DAY';

export interface HourBracketResult {
  ok: boolean;
  error: string | null;
  tier: HourBracketTier;
  days: number;
  fractionalHours: number;
  label: string;
}

export function classifyLeaveHours(hours: number): HourBracketResult {
  if (!Number.isFinite(hours) || hours < 0.5 || hours > 10 || Math.abs((hours * 2) % 1) > 1e-6) {
    return {
      ok: false,
      error: '請假時數須為 0.5～10 小時之間（以 0.5 小時為單位）',
      tier: 'FRACTIONAL_POOL',
      days: 0,
      fractionalHours: 0,
      label: '',
    };
  }
  if (hours <= 3.5) {
    return {
      ok: true,
      error: null,
      tier: 'FRACTIONAL_POOL',
      days: 0,
      fractionalHours: hours,
      label: `${hours} 小時（0.5～3.5h 進入零碎假時池，月底滿 4 小時進位扣 0.5 日）`,
    };
  }
  if (hours <= 7.5) {
    return {
      ok: true,
      error: null,
      tier: 'HALF_DAY',
      days: 0.5,
      fractionalHours: 0,
      label: `${hours} 小時（4.0～7.5h 依規計 0.5 日）`,
    };
  }
  const extra = Math.round((hours - 8) * 2) / 2;
  return {
    ok: true,
    error: null,
    tier: 'FULL_DAY',
    days: 1.0,
    fractionalHours: extra,
    label: extra > 0 ? `${hours} 小時（8 小時計 1.0 日，多的 ${extra} 小時進零碎池）` : `${hours} 小時（8.0h 依規計 1.0 日）`,
  };
}

export function prevYearMonthOf(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function isValidYearMonth(ym: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return false;
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  return yr >= 2000 && yr <= 2100 && mo >= 1 && mo <= 12;
}

export function fractionalSettlementId(personId: string, yearMonth: string, leaveType: LeaveType): string {
  return `${personId}_${yearMonth}_${leaveType}`;
}

export function fractionalRecordId(personId: string, yearMonth: string, leaveType: LeaveType): string {
  return `FRAC_${personId}_${yearMonth}_${leaveType}`;
}

export interface FractionalSettlementPreviewItem {
  id: string;
  personId: string;
  personDisplayName: string;
  yearMonth: string;
  year: number;
  leaveType: LeaveType;
  carryInHours: number;
  addedHours: number;
  totalHours: number;
  settledDays: number;
  carryOutHours: number;
  yearEndResetApplied: boolean;
  alreadySettled: boolean;
}

export function computeFractionalBreakdown(totalHoursRaw: number, month1To12: number, leaveType: LeaveType): {
  totalHours: number;
  settledDays: number;
  carryOutHours: number;
  yearEndResetApplied: boolean;
} {
  const totalHours = Math.round(Math.max(0, totalHoursRaw) * 2) / 2;
  const blocks = Math.floor((totalHours + 1e-9) / 4.0);
  const settledDays = Math.round(blocks * 0.5 * 2) / 2;
  const rawCarryOut = Math.round((totalHours - blocks * 4.0) * 2) / 2;
  const isDecemberReset = month1To12 === 12 && LEAVE_TYPES[leaveType].carryClass === 'RESET';
  return {
    totalHours,
    settledDays,
    carryOutHours: isDecemberReset ? 0 : rawCarryOut,
    yearEndResetApplied: isDecemberReset && rawCarryOut > 0,
  };
}

/**
 * 預覽指定年月（YYYY-MM）全連各員各假別之零碎假時池結算結果。
 */
export function previewMonthlyFractionalSettlements(opts: {
  yearMonth: string;
  persons: readonly Personnel[];
  records: readonly LeaveRecord[];
  existingSettlements: readonly FractionalSettlement[];
}): FractionalSettlementPreviewItem[] {
  if (!isValidYearMonth(opts.yearMonth)) return [];
  const [year, month] = opts.yearMonth.split('-').map(Number);
  const prevYm = prevYearMonthOf(opts.yearMonth);
  const existingById = new Map(opts.existingSettlements.map((s) => [s.id, s]));

  const items: FractionalSettlementPreviewItem[] = [];
  const activePersons = opts.persons.filter((p) => p.employmentStatus === 'ACTIVE');

  for (const p of activePersons) {
    for (const lt of DAY_LEAVE_TYPE_KEYS) {
      const id = fractionalSettlementId(p.personId, opts.yearMonth, lt);
      const already = existingById.get(id);
      if (already) {
        items.push({
          id,
          personId: p.personId,
          personDisplayName: already.personDisplayName || personName(p),
          yearMonth: opts.yearMonth,
          year,
          leaveType: lt,
          carryInHours: already.carryInHours,
          addedHours: already.addedHours,
          totalHours: already.totalHours,
          settledDays: already.settledDays,
          carryOutHours: already.carryOutHours,
          yearEndResetApplied: already.yearEndResetApplied,
          alreadySettled: true,
        });
        continue;
      }

      const prevDoc = existingById.get(fractionalSettlementId(p.personId, prevYm, lt));
      const carryInHours = prevDoc && (!p.returnResetDate || `${prevYm}-31` >= p.returnResetDate)
        ? prevDoc.carryOutHours
        : 0;

      const addedHours = opts.records
        .filter((r) =>
          r.personId === p.personId
          && r.status === 'APPROVED'
          && r.leaveType === lt
          && (r.fractionalHours ?? 0) > 0
          && r.startAt.slice(0, 7) === opts.yearMonth
          && (!p.returnResetDate || r.startAt.slice(0, 10) >= p.returnResetDate))
        .reduce((acc, r) => Math.round((acc + (r.fractionalHours ?? 0)) * 2) / 2, 0);

      if (!usesFragmentPool(lt) || (carryInHours <= 0 && addedHours <= 0)) continue;

      const br = computeFractionalBreakdown(carryInHours + addedHours, month, lt);
      items.push({
        id,
        personId: p.personId,
        personDisplayName: personName(p),
        yearMonth: opts.yearMonth,
        year,
        leaveType: lt,
        carryInHours,
        addedHours,
        totalHours: br.totalHours,
        settledDays: br.settledDays,
        carryOutHours: br.carryOutHours,
        yearEndResetApplied: br.yearEndResetApplied,
        alreadySettled: false,
      });
    }
  }

  return items.sort((a, b) => a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant') || a.leaveType.localeCompare(b.leaveType));
}
