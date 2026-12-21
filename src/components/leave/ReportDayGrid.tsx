import { useState } from 'react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { LeaveAllocation, LeaveType, YMD } from '../../types/models';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import { getRegularHolidayInfo, restDayTextCls } from '../../utils/nationalHolidays';
import { fillCellsCapped, reportCellsToRows, rowsToReportCells, type ReportCell, type ReportSlot } from '../../utils/reportDayGridEngine';
import { dowLabel, isValidYmd } from '../../utils/taipeiTime';
import { expandDates } from '../../utils/weeklyScheduleEngine';
import LeaveTypeChips from './LeaveTypeChips';

const WEEK_HEAD = ['日', '一', '二', '三', '四', '五', '六'];

/**
 * 週表假別回報「格子」：排休幾天就幾格（月曆週列），紅格＝例假不扣；點平日那格再點假別即可，
 * 整天可拆上午／下午兩種假；結果依日期順序組回回報明細（總帳守恆）。
 */
export default function ReportDayGrid({
  startDate, endDate, slots, rows, onChangeRows, types, remainText, disabledReason, capacityOf,
}: {
  startDate: YMD;
  endDate: YMD;
  slots: readonly ReportSlot[];
  rows: readonly LeaveAllocation[];
  onChangeRows: (next: LeaveAllocation[]) => void;
  types: readonly LeaveType[];
  remainText: (t: LeaveType) => string;
  disabledReason: (t: LeaveType) => string;
  /** 假別剩餘天數（不含本次所填；null＝不限）。整批套用時不會超過 */
  capacityOf?: (t: LeaveType) => number | null;
}) {
  const [picked, setPicked] = useState<YMD | null>(null);
  const [halfMode, setHalfMode] = useState(false);
  const cells = rowsToReportCells(slots, rows);
  const byDate = new Map(cells.map((c) => [c.date, c]));
  const sharedReason = rows.find((r) => r.leaveType !== 'INDIGENOUS' && r.reason)?.reason ?? '';
  const commit = (next: ReportCell[]) => onChangeRows(reportCellsToRows(next, rows, sharedReason));
  const setCell = (date: YMD, patch: Partial<ReportCell>) => commit(cells.map((c) => (c.date === date ? { ...c, ...patch } : c)));
  const [shortNote, setShortNote] = useState<string | null>(null);
  const capped = (t: LeaveType, from?: YMD) => {
    const r = fillCellsCapped(cells, t, capacityOf ? capacityOf(t) : null, from);
    commit(r.cells);
    setShortNote(r.short > 0 ? `${LEAVE_TYPES[t].label}只剩 ${capacityOf?.(t) ?? 0} 日，還有 ${r.short} 日（標「待填」的格子）請點格子另選假別` : null);
  };
  const setAll = (t: LeaveType) => capped(t);
  const fillFrom = (date: YMD, t: LeaveType) => capped(t, date);

  const dates = isValidYmd(startDate) && isValidYmd(endDate) && endDate >= startDate ? expandDates(startDate, endDate) : [];
  const lead = dates.length ? new Date(`${dates[0]}T12:00:00+08:00`).getUTCDay() : 0;
  const cur = picked ? byDate.get(picked) ?? null : null;
  const allSame = cells.length > 0 && cells.every((c) => c.am === cells[0].am && c.pm === cells[0].am) ? cells[0].am : null;
  const usedOf = (c: ReportCell, t: LeaveType) => (c.days === 1 && c.am !== c.pm ? (c.am === t ? 0.5 : 0) + (c.pm === t ? 0.5 : 0) : (c.am === t ? c.days : 0));
  /** 額度不夠時不能點：整批只看是否還有剩；單格看「其他格已用＋這格要用」是否超過剩餘 */
  const quotaWhy = (t: LeaveType, date: YMD | null, need: number) => {
    const cap = capacityOf ? capacityOf(t) : null;
    if (cap === null) return '';
    if (date === null) return cap <= 0 ? '已用完' : '';
    const others = cells.filter((c) => c.date !== date).reduce((s, c) => s + usedOf(c, t), 0);
    return others + need > cap + 1e-9 ? (cap - others <= 0 ? '已用完' : `只剩 ${Math.max(0, cap - others)}`) : '';
  };
  const chips = (value: LeaveType | null, onPick: (t: LeaveType) => void, label: string, date: YMD | null = null, need: (t: LeaveType) => number = () => 0) => (
    <LeaveTypeChips value={value} onPick={onPick} types={types} remainText={remainText} label={label}
      disabledReason={(t) => disabledReason(t) || (value === t ? '' : quotaWhy(t, date, need(t)))} />
  );

  return (
    <div className="space-y-3" data-testid="report-day-grid">
      <div className="rounded-xl bg-stone-50 p-2.5 ring-1 ring-stone-200">
        <div className="mb-1.5 text-xs font-black text-stone-700">全部平日先設成：</div>
        {chips(allSame, setAll, '全部設為')}
        {shortNote && <div className="mt-1.5 rounded-lg bg-amber-50 p-2 text-xs font-bold text-amber-900 ring-1 ring-amber-300" data-testid="report-short-note">{shortNote}</div>}
      </div>
      <div>
        <div className="mb-1 text-xs font-black text-stone-800">點格子改那一天的假別（紅色＝例假，不扣）</div>
        <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-stone-500">{WEEK_HEAD.map((w, i) => <div key={w} className={i === 0 || i === 6 ? 'text-red-600' : ''}>{w}</div>)}</div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
          {dates.map((d) => {
            const c = byDate.get(d);
            const reg = getRegularHolidayInfo(d);
            const split = Boolean(c && c.days === 1 && c.am !== c.pm);
            const pal = getLeaveBlockPalette(!c ? 'REGULAR' : c.am ?? 'SELECTED');
            const pmPal = getLeaveBlockPalette(c?.pm ?? 'SELECTED');
            const sel = picked === d && Boolean(c);
            const tagText = !c ? (reg?.nationalHoliday ? reg.nationalHoliday.shortName.slice(0, 2) : '例假') : c.am ? pal.shortTag : '待填';
            return (
              <button key={d} type="button" disabled={!c} data-testid={c ? `report-cell-${d}` : `report-regular-${d}`}
                aria-label={`${d.slice(5).replace('-', '/')}（${dowLabel(d)}）${!c ? '例假' : split ? `上午${LEAVE_TYPES[c.am!].label}下午${LEAVE_TYPES[c.pm!].label}` : c.am ? LEAVE_TYPES[c.am].label : '待填'}`}
                onClick={() => { setPicked(sel ? null : d); setHalfMode(split); }}
                className={`flex min-h-[56px] flex-col overflow-hidden rounded-lg ring-1 ${sel ? 'ring-[3px] ring-stone-900' : ''} ${split ? 'bg-white ring-stone-300' : pal.blockCls}`}>
                <span className={`pt-0.5 text-[13px] font-black leading-tight ${restDayTextCls(d)}`}>{Number(d.slice(8))}</span>
                {split ? (
                  <span className="flex flex-1 flex-col text-[9px] font-black leading-tight">
                    <span className={`flex-1 ${pal.swatchCls}`}>上{pal.shortTag.slice(0, 1)}</span>
                    <span className={`flex-1 ${pmPal.swatchCls}`}>下{pmPal.shortTag.slice(0, 1)}</span>
                  </span>
                ) : (
                  <span className={`mx-0.5 mb-0.5 mt-auto rounded px-0.5 text-[9px] font-black leading-snug ${pal.swatchCls}`}>
                    {tagText}{c && c.days !== 1 ? ` ${c.days}` : ''}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {cur && (
        <div className="space-y-2 rounded-xl bg-white p-3 ring-2 ring-stone-900" data-testid="report-cell-sheet">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-black">{cur.date.slice(5).replace('-', '/')}（週{dowLabel(cur.date)}・{cur.days} 日）要用什麼假？</span>
            {cur.days === 1 && (
              <button type="button" className="min-h-[36px] rounded-lg bg-stone-100 px-2.5 text-xs font-bold ring-1 ring-stone-300"
                onClick={() => { if (halfMode) setCell(cur.date, { pm: cur.am }); setHalfMode(!halfMode); }}>
                {halfMode ? '改回整天同一種假' : '上午／下午分開選'}
              </button>
            )}
          </div>
          {halfMode && cur.days === 1 ? (
            <>
              <div className="text-xs font-bold text-stone-600">上午</div>
              {chips(cur.am, (t) => setCell(cur.date, { am: t }), '上午', cur.date, (t) => 0.5 + (cur.pm === t ? 0.5 : 0))}
              <div className="text-xs font-bold text-stone-600">下午</div>
              {chips(cur.pm, (t) => setCell(cur.date, { pm: t }), '下午', cur.date, (t) => 0.5 + (cur.am === t ? 0.5 : 0))}
            </>
          ) : chips(cur.am === cur.pm ? cur.am : null, (t) => setCell(cur.date, { am: t, pm: t }), '這天', cur.date, () => cur.days)}
          <div className="flex flex-wrap gap-1.5">
            {!halfMode && cur.am && cur.date !== cells[cells.length - 1]?.date && (
              <button type="button" className="min-h-[36px] rounded-lg bg-stone-100 px-2.5 text-xs font-bold ring-1 ring-stone-300" onClick={() => fillFrom(cur.date, cur.am!)}>
                這天之後都用「{LEAVE_TYPES[cur.am].label}」
              </button>
            )}
            <button type="button" className="min-h-[36px] rounded-lg bg-brand-800 px-3 text-xs font-bold text-white" onClick={() => setPicked(null)}>完成</button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold" data-testid="report-grid-summary">
        <span className="text-stone-600">小計：</span>
        {[...rows.reduce((m, r) => m.set(r.leaveType, (m.get(r.leaveType) ?? 0) + r.days), new Map<LeaveType, number>())].map(([t, d]) => (
          <span key={t} className={`rounded-md px-2 py-0.5 ${getLeaveBlockPalette(t).swatchCls}`}>{LEAVE_TYPES[t].label} {Math.round(d * 2) / 2} 日</span>
        ))}
      </div>
    </div>
  );
}
