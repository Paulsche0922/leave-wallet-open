import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { YMD } from '../../types/models';
import { restDayTextCls } from '../../utils/nationalHolidays';
import { daysBetween, dowLabel } from '../../utils/taipeiTime';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}(${dowLabel(d)})`;
const pad = (n: number) => String(n).padStart(2, '0');

/** 月曆選日期區間：先點起日、再點迄日（點到比起日早的日子＝重新選起日） */
export default function RangePickCalendar({ start, end, onChange, label = '日期', single = false }: {
  start: YMD; end: YMD; onChange: (start: YMD, end: YMD) => void; label?: string; /** 只選一天 */ single?: boolean;
}) {
  const [ym, setYm] = useState(() => ({ y: Number(start.slice(0, 4)), m: Number(start.slice(5, 7)) }));
  const [waitingEnd, setWaitingEnd] = useState(false);
  const total = new Date(Date.UTC(ym.y, ym.m, 0)).getUTCDate();
  const lead = new Date(Date.UTC(ym.y, ym.m - 1, 1, 4)).getUTCDay();
  const step = (d: number) => setYm(({ y, m }) => { const t = new Date(Date.UTC(y, m - 1 + d, 1)); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1 }; });
  const tap = (d: YMD) => {
    if (single) { onChange(d, d); }
    else if (waitingEnd && d >= start) { onChange(start, d); setWaitingEnd(false); }
    else { onChange(d, d); setWaitingEnd(true); }
  };
  return (
    <div className="rounded-2xl bg-white p-2.5 ring-1 ring-stone-200" data-testid="range-pick-calendar">
      <div className="mb-1 text-sm font-black text-stone-800">{label}：{single ? '👆 點一天' : waitingEnd ? '👆 再點「迄日」（只有一天就再點同一天）' : '👆 先點「起日」，再點「迄日」'}</div>
      <div className="flex items-center justify-between">
        <button type="button" aria-label="上個月" onClick={() => step(-1)} className="tap grid h-11 w-11 place-items-center rounded-xl ring-1 ring-stone-200"><ChevronLeft size={18} /></button>
        <span className="text-base font-black">{ym.y} 年 {ym.m} 月</span>
        <button type="button" aria-label="下個月" onClick={() => step(1)} className="tap grid h-11 w-11 place-items-center rounded-xl ring-1 ring-stone-200"><ChevronRight size={18} /></button>
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-stone-500">
        {WEEK.map((w, i) => <div key={w} className={i === 0 || i === 6 ? 'text-red-600' : ''}>{w}</div>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
        {Array.from({ length: total }, (_, i) => {
          const d = `${ym.y}-${pad(ym.m)}-${pad(i + 1)}`;
          const edge = d === start || d === end;
          const inside = d > start && d < end;
          return (
            <button key={d} type="button" aria-label={`${label} ${d}`} aria-pressed={edge || inside} onClick={() => tap(d)}
              className={`tap h-11 rounded-lg text-base font-black ${edge ? 'bg-brand-700 text-white' : inside ? 'bg-brand-100 text-brand-900' : `bg-stone-50 ${restDayTextCls(d) || 'text-stone-800'}`}`}>
              {i + 1}
            </button>
          );
        })}
      </div>
      <div className="mt-2 rounded-xl bg-brand-50 px-3 py-2 text-sm font-black text-brand-900" data-testid="range-pick-summary">
        {start === end ? `${md(start)} 單日` : `${md(start)} ～ ${md(end)}・共 ${daysBetween(start, end) + 1} 天`}
      </div>
    </div>
  );
}
