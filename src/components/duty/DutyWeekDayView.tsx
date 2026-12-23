import { useMemo, useState } from 'react'; import { compareDepartment } from '../../utils/departmentOrder';
import type { YMD } from '../../types/models';
import type { WeeklyPersonOverviewRow } from '../../utils/dutyReportEngine';
import { restDayTextCls } from '../../utils/nationalHolidays';
import { dowLabel } from '../../utils/taipeiTime';

type Status = 'LEAVE' | 'EARLY' | 'OFFICIAL' | 'STAY' | 'CAMP';
const META: Record<Status, { icon: string; label: string; tile: string; chip: string }> = {
  LEAVE: { icon: '🏖️', label: '休假', tile: 'bg-emerald-50 text-emerald-900 ring-emerald-300', chip: 'bg-emerald-100 text-emerald-950 ring-emerald-300' },
  EARLY: { icon: '🌅', label: '08:00 起假', tile: 'bg-orange-50 text-orange-900 ring-orange-300', chip: 'bg-orange-100 text-orange-950 ring-orange-300' },
  OFFICIAL: { icon: '💼', label: '洽公外出', tile: 'bg-sky-50 text-sky-900 ring-sky-300', chip: 'bg-sky-100 text-sky-950 ring-sky-300' },
  STAY: { icon: '🛡️', label: '留守', tile: 'bg-amber-50 text-amber-900 ring-amber-300', chip: 'bg-amber-100 text-amber-950 ring-amber-300' },
  CAMP: { icon: '🪖', label: '在營', tile: 'bg-stone-50 text-stone-700 ring-stone-300', chip: 'bg-white text-stone-800 ring-stone-200' },
};
const ORDER: Status[] = ['LEAVE', 'EARLY', 'OFFICIAL', 'STAY', 'CAMP'];

const statusOf = (r: WeeklyPersonOverviewRow, idx: number): Status => {
  const c = r.dayCells[idx];
  if (c.state === 'STAYBEHIND') return 'STAY';
  if (c.shortTag === '公' || c.shortTag === '時') return 'OFFICIAL'; // 洽公與只出去幾小時：自成一格，不算休假也不算在營
  if (c.state === 'LEAVE') return c.shortTag === '08放' ? 'EARLY' : 'LEAVE';
  return 'CAMP';
};

/**
 * 週一覽「依日期看」：① 先點星期幾大方塊（每格直接顯示休幾人）→ ② 看那天四種狀態人數 → ③ 點狀態看依排組分好的名單。
 * 純檢視，不能改假。
 */
export default function DutyWeekDayView({ weekDays, rows, today }: { weekDays: readonly YMD[]; rows: readonly WeeklyPersonOverviewRow[]; today: YMD }) {
  const defaultIdx = Math.max(0, weekDays.indexOf(today));
  const [dayIdx, setDayIdx] = useState(defaultIdx);
  const [status, setStatus] = useState<Status>('LEAVE');
  const idx = Math.min(dayIdx, weekDays.length - 1);

  const perDay = useMemo(() => weekDays.map((_, i) => {
    const counts: Record<Status, number> = { LEAVE: 0, EARLY: 0, OFFICIAL: 0, STAY: 0, CAMP: 0 };
    for (const r of rows) counts[statusOf(r, i)] += 1;
    return counts;
  }), [weekDays, rows]);

  const groups = useMemo(() => {
    const m = new Map<string, WeeklyPersonOverviewRow[]>();
    for (const r of rows) {
      if (statusOf(r, idx) !== status) continue;
      const k = r.person.department || '未分組';
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()].sort((a, b) => compareDepartment(a[0], b[0]));
  }, [rows, idx, status]);

  const day = weekDays[idx];
  const counts = perDay[idx];

  return (
    <div className="space-y-3" data-testid="duty-week-day-view">
      <div className="text-sm font-black text-stone-800">① 點星期幾</div>
      <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="選擇日期">
        {weekDays.map((d, i) => {
          const on = i === idx;
          const away = perDay[i].LEAVE + perDay[i].EARLY;
          return (
            <button key={d} type="button" role="tab" aria-selected={on} aria-label={`${d.slice(5)} 週${dowLabel(d)} 休假 ${away} 人`}
              onClick={() => setDayIdx(i)} data-testid={`week-day-${d}`}
              className={`flex min-h-[76px] flex-col items-center justify-center rounded-2xl px-0.5 ring-2 ${on ? 'bg-brand-700 text-white ring-brand-800 shadow' : 'bg-white ring-stone-200'}`}>
              <span className={`text-xs font-black ${on ? 'text-white' : restDayTextCls(d)}`}>週{dowLabel(d)}</span>
              <span className="text-xl font-black leading-tight">{Number(d.slice(8))}</span>
              <span className={`mt-0.5 rounded-full px-1.5 text-[11px] font-black ${on ? 'bg-white/20' : away > 0 ? 'bg-emerald-100 text-emerald-900' : 'bg-stone-100 text-stone-500'}`}>
                {away > 0 ? `休${away}` : '－'}
              </span>
              {d === today && <span className={`text-[10px] font-bold ${on ? 'text-white/80' : 'text-brand-700'}`}>今天</span>}
            </button>
          );
        })}
      </div>

      <div className="text-sm font-black text-stone-800">② {day.slice(5).replace('-', '/')}（週{dowLabel(day)}）點狀態看名單</div>
      <div className="grid grid-cols-5 gap-1">
        {ORDER.map((st) => {
          const m = META[st];
          const on = st === status;
          return (
            <button key={st} type="button" aria-pressed={on} onClick={() => setStatus(st)} data-testid={`week-status-${st}`}
              className={`flex min-h-[84px] flex-col items-center justify-center gap-0.5 rounded-2xl ring-2 ${m.tile} ${on ? '!ring-[3px] !ring-stone-900 shadow' : ''}`}>
              <span className="text-2xl leading-none">{m.icon}</span>
              <span className="text-xl font-black leading-tight">{counts[st]}</span>
              <span className="text-[11px] font-black leading-tight">{m.label}</span>
            </button>
          );
        })}
      </div>

      <div className="space-y-2" data-testid="week-day-names">
        <div className="text-sm font-black text-stone-800">③ {META[status].icon} {META[status].label}名單（{counts[status]} 人，依排組）</div>
        {groups.length === 0 ? (
          <p className="rounded-xl bg-stone-50 p-3 text-sm font-semibold text-stone-500 ring-1 ring-stone-200">這天沒有人是「{META[status].label}」</p>
        ) : groups.map(([dept, list]) => (
          <div key={dept} className="rounded-2xl bg-stone-50 p-2.5 ring-1 ring-stone-200">
            <div className="mb-1.5 flex items-center justify-between text-sm font-black text-stone-900">
              <span>{dept}</span><span className="text-xs text-stone-500">{list.length} 人</span>
            </div>
            <ul className="grid grid-cols-2 gap-1.5">
              {list.map((r) => {
                const span = r.leaveSpans.find((sp) => sp.spanText) ?? null;
                const outs = r.hourly.filter((h) => h.date === day);
                return (
                  <li key={r.person.personId} className={`rounded-xl px-2.5 py-2 ring-1 ${META[status].chip}`}>
                    <div className="text-base font-black leading-tight">{r.person.personDisplayName}</div>
                    {status === 'OFFICIAL' && outs.map((h) => <div key={h.clock} className="text-sm font-black leading-snug">{h.official ? '洽公' : '外出'} {h.clock}{h.reason && <span className="block break-words text-xs font-bold">事由：{h.reason}</span>}</div>)}
                    {status === 'OFFICIAL' && outs.length === 0 && span?.reason && <div className="break-words text-xs font-bold">事由：{span.reason}</div>}
                    {status === 'STAY' && r.stayReasons[0] && <div className="text-xs font-semibold">{r.stayReasons.join('、')}</div>}
                    {(status === 'LEAVE' || status === 'EARLY' || (status === 'OFFICIAL' && outs.length === 0)) && span && (
                      <div className="text-xs font-semibold leading-snug">{span.spanText}{span.deputyName ? `｜代理 ${span.deputyName}` : ''}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
