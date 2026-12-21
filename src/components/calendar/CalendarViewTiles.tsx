import { ArrowLeftRight, CalendarDays, CalendarRange, ClipboardList } from 'lucide-react';
import type { ReactNode } from 'react';
import type { CalView } from './UnitCalendarPage';

const META: Record<CalView, { label: string; desc: string; aria: string; icon: ReactNode }> = {
  month: { label: '月表', desc: '選日期排假', aria: '月表（選日期）', icon: <CalendarDays size={22} /> },
  week: { label: '週表', desc: '看每天細項', aria: '週表（看細項）', icon: <CalendarRange size={22} /> },
  my_requests: { label: '我的申請', desc: '請假單・零碎池', aria: '我的申請／零碎池', icon: <ClipboardList size={22} /> },
  swaps: { label: '換班換假', desc: '跟同袍互換', aria: '換班換假', icon: <ArrowLeftRight size={22} /> },
};

/** 請假申請頁頂端切換列：一排四格（月表／週表／我的申請／換班），圖示＋字，選中的變深色；數字＝審核中＋被退回 */
export default function CalendarViewTiles({ value, onChange, counts, alert }: {
  value: CalView;
  onChange: (v: CalView) => void;
  counts?: Partial<Record<CalView, number>>;
  alert?: Partial<Record<CalView, boolean>>;
}) {
  return (
    <div role="tablist" aria-label="行事曆月週切換" className="grid grid-cols-4 gap-1 rounded-2xl bg-stone-200/70 p-1" data-testid="calendar-view-tiles">
      {(Object.keys(META) as CalView[]).map((k) => {
        const on = value === k;
        const n = counts?.[k] ?? 0;
        return (
          <button key={k} type="button" role="tab" aria-selected={on} aria-label={META[k].aria} onClick={() => onChange(k)}
            data-testid={`cal-view-${k}`}
            className={`relative flex min-h-[60px] flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 transition ${on ? 'bg-brand-800 text-white shadow' : 'text-stone-700 active:bg-white/70'}`}>
            {META[k].icon}
            <span className="text-xs font-black leading-tight">{META[k].label}</span>
            {n > 0 && (
              <span className={`absolute right-1 top-1 min-w-[20px] rounded-full px-1 text-center text-[11px] font-black leading-5 ${alert?.[k] ? 'bg-red-600 text-white' : on ? 'bg-white/25' : 'bg-white text-stone-700'}`}>{n}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
