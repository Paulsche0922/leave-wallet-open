import type { LeaveAllocation, LeaveType, YMD } from '../types/models';

/** 週表回報格子：每個非例假日一格（容量 0.5／1／1.5 日），整日可拆上午／下午 */
export interface ReportSlot { date: YMD; days: number }
export interface ReportCell extends ReportSlot { am: LeaveType | null; pm: LeaveType | null }

const r2 = (n: number) => Math.round(n * 2) / 2;

/** 依序把回報假別填進各格（與 allocateScheduleToDays 相同的先後順序） */
export function rowsToReportCells(slots: readonly ReportSlot[], rows: readonly LeaveAllocation[]): ReportCell[] {
  const queue = rows.map((r) => ({ t: r.leaveType, left: r2(r.days) })).filter((q) => q.left > 0);
  const take = (amt: number): LeaveType | null => {
    let need = amt;
    let first: LeaveType | null = null;
    while (need > 1e-6 && queue.length) {
      const h = queue[0];
      first = first ?? h.t;
      const d = Math.min(need, h.left);
      h.left = r2(h.left - d);
      need = r2(need - d);
      if (h.left <= 1e-6) queue.shift();
    }
    return first;
  };
  return slots.map((s) => {
    if (s.days === 1) {
      const am = take(0.5);
      const pm = take(0.5);
      return { ...s, am, pm };
    }
    const t = take(s.days);
    return { ...s, am: t, pm: t };
  });
}

/** 由格子組回回報明細：依日期順序，相鄰同假別合併；事由／祭儀欄位沿用原本同假別那筆 */
export function reportCellsToRows(cells: readonly ReportCell[], previous: readonly LeaveAllocation[], sharedReason: string): LeaveAllocation[] {
  const out: LeaveAllocation[] = [];
  const push = (t: LeaveType | null, d: number) => {
    if (!t || d <= 0) return;
    const last = out[out.length - 1];
    if (last && last.leaveType === t) { last.days = r2(last.days + d); return; }
    const prev = previous.find((p) => p.leaveType === t);
    const keep = prev ? { ...prev } : { leaveType: t, days: 0, reason: '' };
    out.push({ ...keep, leaveType: t, days: d, reason: t === 'INDIGENOUS' ? keep.reason : sharedReason });
  };
  for (const c of cells) {
    if (c.am === c.pm || c.days !== 1) push(c.am, c.days);
    else { push(c.am, 0.5); push(c.pm, 0.5); }
  }
  return out;
}

/**
 * 「全部設為／這天之後都用」某假別時，不可超過該假別剩餘天數（cap＝null 表示不限，例如預假）：
 * 依日期先後填到用完為止，不夠的格子留「待填」，回傳差幾天（short）讓畫面提醒另選。
 */
export function fillCellsCapped(cells: readonly ReportCell[], t: LeaveType, cap: number | null, fromDate?: string): { cells: ReportCell[]; short: number } {
  const target = (c: ReportCell) => !fromDate || c.date >= fromDate;
  const usedBefore = cells.filter((c) => !target(c))
    .reduce((s, c) => s + (c.days === 1 && c.am !== c.pm ? (c.am === t ? 0.5 : 0) + (c.pm === t ? 0.5 : 0) : (c.am === t ? c.days : 0)), 0);
  let left = cap === null ? Infinity : r2(cap - usedBefore);
  let short = 0;
  const next = cells.map((c) => {
    if (!target(c)) return c;
    if (left >= c.days) { left = r2(left - c.days); return { ...c, am: t, pm: t }; }
    if (c.days === 1 && left >= 0.5) { left = 0; short = r2(short + 0.5); return { ...c, am: t, pm: null }; }
    short = r2(short + c.days);
    return { ...c, am: null, pm: null };
  });
  return { cells: next, short };
}
