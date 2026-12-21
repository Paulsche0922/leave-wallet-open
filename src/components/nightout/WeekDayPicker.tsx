import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { YMD } from '../../types/models';
import { addDaysYmd, dowLabel, startOfWeekMonday, weekDaysOf } from '../../utils/taipeiTime';
import { isRegularHolidayYmd } from '../../utils/nationalHolidays';

/**
 * 週曆大方塊選日期（可多選）：一週 7 格，左右切換週；今天以前不能選。
 * 每格下方可顯示小字（例如「已指定 3 人」）。
 */
export default function WeekDayPicker({ today, weekMon, onWeekChange, selected, onToggle, noteOf, maxWeeksAhead = 8 }: {
  today: YMD;
  weekMon: YMD;
  onWeekChange: (mon: YMD) => void;
  selected: ReadonlySet<YMD>;
  onToggle: (d: YMD) => void;
  noteOf?: (d: YMD) => string | undefined;
  maxWeeksAhead?: number;
}) {
  const thisMon = startOfWeekMonday(today);
  const lastMon = addDaysYmd(thisMon, 7 * maxWeeksAhead);
  const days = weekDaysOf(weekMon);
  const arrow = 'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-white ring-1 ring-stone-300 disabled:opacity-30';
  return (
    <div data-testid="week-day-picker">
      <div className="mb-2 flex items-center justify-between gap-2">
        <button type="button" aria-label="上一週" className={arrow} disabled={weekMon <= thisMon} onClick={() => onWeekChange(addDaysYmd(weekMon, -7))}><ChevronLeft size={20} /></button>
        <div className="text-center text-sm font-black text-stone-800">
          {weekMon.slice(5).replace('-', '/')} ～ {addDaysYmd(weekMon, 6).slice(5).replace('-', '/')}
          {weekMon === thisMon && <span className="ml-1 text-xs font-bold text-brand-700">本週</span>}
        </div>
        <button type="button" aria-label="下一週" className={arrow} disabled={weekMon >= lastMon} onClick={() => onWeekChange(addDaysYmd(weekMon, 7))}><ChevronRight size={20} /></button>
      </div>
      <div className="grid grid-cols-7 gap-1" role="group" aria-label="選擇日期（可多選）">
        {days.map((d) => {
          const past = d < today;
          const on = selected.has(d);
          const wk = isRegularHolidayYmd(d);
          const note = noteOf?.(d);
          return (
            <button key={d} type="button" disabled={past} aria-pressed={on} data-testid={`week-day-${d}`} onClick={() => onToggle(d)}
              className={`flex min-h-[72px] flex-col items-center justify-center rounded-xl px-0.5 ring-2 disabled:opacity-35 ${
                on ? 'bg-brand-700 text-white ring-brand-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
              <span className={`text-[11px] font-bold ${on ? 'text-white/85' : wk ? 'text-red-600' : 'text-stone-500'}`}>{d === today ? '今天' : `週${dowLabel(d)}`}</span>
              <span className="text-base font-black leading-tight">{Number(d.slice(8))}</span>
              <span className={`min-h-[14px] text-[10px] font-bold leading-tight ${on ? 'text-white' : 'text-amber-700'}`}>{note ?? ''}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
