import { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import type { HistoryEntry, LeaveRecord, WeeklyScheduleEntry, YMD } from '../../types/models';
import type { LeaveRequest } from '../../types/phase3Models';
import {
  buildAllDailyLeaveItems, buildAllStaybehindDayItems, dayLeaveShortLabel, type DailyLeaveItem,
} from '../../utils/dailyLeaveAllocator';
import { getNationalHoliday, isRegularHolidayYmd } from '../../utils/nationalHolidays';
import { addDaysYmd } from '../../utils/taipeiTime';
import { Card } from '../ui';
import LeaveDayDetailSheet, { type DayActionCtx } from './LeaveDayDetailSheet';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const pad = (n: number) => String(n).padStart(2, '0');

type Chip = { key: string; text: string; full: string; cls: string };

const OUTLINE = 'bg-white ring-1';
/** 還沒核定的排休：每天標出卡在哪一關 */
const SCHEDULE_STATE: Partial<Record<WeeklyScheduleEntry['status'], { text: string; full: string; cls: string }>> = {
  AWAITING_REPORT: { text: '待回報', full: '排休・待回報假別', cls: 'bg-red-100 text-red-800 ring-1 ring-red-400' },
  REJECTED_BY_HR: { text: '退回補正', full: '排休・被退回，請修改假別後重送', cls: 'bg-red-600 text-white' },
  PENDING_HR: { text: '待初審', full: '排休・已回報，待假參初審', cls: `${OUTLINE} text-amber-800 ring-amber-500` },
  PENDING_COMMANDER: { text: '待連長', full: '排休・待連長核定', cls: `${OUTLINE} text-amber-800 ring-amber-500` },
};
const REQUEST_STATE: Partial<Record<LeaveRequest['status'], { text: string; full: string; cls: string }>> = {
  PENDING_HR: { text: '請假待審', full: '請假單・待假參初審', cls: `${OUTLINE} text-violet-800 ring-violet-500` },
  PENDING_COMMANDER: { text: '請假待連長', full: '請假單・待連長核定', cls: `${OUTLINE} text-violet-800 ring-violet-500` },
  AWAITING_BATTALION: { text: '呈營長', full: '請假單・呈營長批示中', cls: `${OUTLINE} text-violet-800 ring-violet-500` },
  REJECTED_BY_HR: { text: '請假退回', full: '請假單・被退回補正', cls: 'bg-red-600 text-white' },
};

/** 這天的假況：已核定實色；待回報／待初審／待連長／退回補正等關卡逐日標示；留守藍色；請假單依關卡紫框 */
function chipsFor(date: YMD, leave: DailyLeaveItem[], stay: { isApproved: boolean }[], schedules: readonly WeeklyScheduleEntry[], reqs: readonly LeaveRequest[]): Chip[] {
  const out: Chip[] = [];
  for (const it of leave) {
    if (!it.isApproved) continue; // 未核定的改用下方「關卡」標示
    if (it.tag === 'UNREPORTED') { out.push({ key: `u${it.sourceId}`, text: '待回報', full: '休假已核定・待回報假別', cls: 'bg-red-100 text-red-800 ring-1 ring-red-400' }); continue; }
    const label = `${dayLeaveShortLabel(it.tag)}${it.days === 0.5 ? '½' : ''}`;
    out.push({ key: `${it.sourceId}${it.tag}`, text: label, full: `${label}（已核定）`, cls: it.tag === 'REGULAR' ? 'bg-stone-200 text-stone-700' : 'bg-emerald-600 text-white' });
  }
  for (const s of schedules) {
    const st = SCHEDULE_STATE[s.status];
    if (!st || s.mode !== 'LEAVE' || s.voidedByCommander || !s.leaveStartDate || !s.leaveEndDate) continue;
    if (date < s.leaveStartDate || date > s.leaveEndDate || s.staybehindCancelledDates?.[date]) continue;
    // 待回報的排休：週末／國定假日本來就是例假，不必回報，直接標例假
    if (s.status === 'AWAITING_REPORT' && isRegularHolidayYmd(date)) {
      out.push({ key: `p${s.id}`, text: '例假', full: '例假（排休中，不用回報）', cls: 'bg-stone-200 text-stone-700' });
      continue;
    }
    out.push({ key: `p${s.id}`, ...st });
  }
  for (const [i, x] of stay.entries()) {
    out.push({ key: `s${i}`, text: x.isApproved ? '留守' : '留守待核', full: x.isApproved ? '留守（已核定）' : '留守（待核定）', cls: x.isApproved ? 'bg-sky-600 text-white' : `${OUTLINE} text-sky-800 ring-sky-500` });
  }
  for (const r of reqs) {
    if (date < r.startDate || date > r.endDate) continue;
    const frag = r.days <= 0 && r.fractionalHours > 0;
    const hm = (iso: string | null) => (iso ? iso.slice(11, 16) : '');
    if (frag && r.status === 'APPROVED') {
      out.push({ key: `r${r.id}`, text: `零碎${r.fractionalHours}h`, full: `零碎假 ${hm(r.startAt)}～${hm(r.endAt)}・${r.fractionalHours} 小時（已核定）`, cls: 'bg-cyan-500 text-white' });
      continue;
    }
    const st = REQUEST_STATE[r.status];
    if (st) out.push({ key: `r${r.id}`, ...st, ...(frag ? { text: `零碎${r.fractionalHours}h待審`, full: `零碎假 ${r.fractionalHours} 小時・${st.full.replace('請假單・', '')}` } : {}) });
  }
  return out;
}

/**
 * 個人假況月曆：一眼看出這個人每天怎麼放假、回報了什麼假別、哪些還在審；點日期看明細。
 * 連長可在明細中直接核准、退回上一動或整張作廢。
 */
export default function PersonLeaveMonthCard({
  personName, schedules, records, history, requests, today, actions,
}: {
  personName: string;
  schedules: readonly WeeklyScheduleEntry[];
  records: readonly LeaveRecord[];
  history: readonly HistoryEntry[];
  requests: readonly LeaveRequest[];
  today: YMD;
  actions: DayActionCtx | null;
}) {
  const [ym, setYm] = useState(today.slice(0, 7));
  const [picked, setPicked] = useState<YMD | null>(null);
  const [y, m] = ym.split('-').map(Number);
  const shift = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); setYm(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`); };

  const leaveByDate = useMemo(() => {
    const map = new Map<YMD, DailyLeaveItem[]>();
    for (const it of buildAllDailyLeaveItems(schedules, records, history)) map.set(it.date, [...(map.get(it.date) ?? []), it]);
    return map;
  }, [schedules, records, history]);
  const stayByDate = useMemo(() => {
    const map = new Map<YMD, { isApproved: boolean }[]>();
    for (const it of buildAllStaybehindDayItems(schedules)) map.set(it.date, [...(map.get(it.date) ?? []), it]);
    return map;
  }, [schedules]);

  const todayChips = chipsFor(today, leaveByDate.get(today) ?? [], stayByDate.get(today) ?? [], schedules, requests);
  const first = `${ym}-01`;
  const lead = new Date(`${first}T00:00:00Z`).getUTCDay(); // 週日起始
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (YMD | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => addDaysYmd(first, i))];
  while (cells.length % 7) cells.push(null);

  let monthLeave = 0; let monthStay = 0;
  for (const d of cells) if (d) {
    monthLeave += (leaveByDate.get(d) ?? []).filter((x) => x.tag !== 'UNREPORTED').reduce((a, x) => a + x.days, 0);
    monthStay += (stayByDate.get(d) ?? []).length;
  }

  return (
    <Card title={<span className="flex items-center gap-1.5"><CalendarDays size={18} className="text-brand-700" />{personName} 的假況月曆</span>}>
      <div className="mb-2 rounded-xl bg-brand-50 p-2.5 text-sm ring-1 ring-brand-200" data-testid="person-today-status">
        <span className="font-black text-brand-900">今天 {today.slice(5).replace('-', '/')}：</span>
        {todayChips.length ? todayChips.map((c) => c.full).join('、') : '在營，沒有排假'}
      </div>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label="上個月" onClick={() => shift(-1)} className="tap rounded-xl bg-stone-100 px-3"><ChevronLeft size={18} /></button>
        <div className="text-center">
          <div className="text-base font-black text-stone-900">{y} 年 {m} 月</div>
          <div className="text-xs text-stone-500">休假 {Math.round(monthLeave * 2) / 2} 日・留守 {monthStay} 日</div>
        </div>
        <button type="button" aria-label="下個月" onClick={() => shift(1)} className="tap rounded-xl bg-stone-100 px-3"><ChevronRight size={18} /></button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-stone-500">
        {WEEK.map((w, i) => <div key={w} className={i === 0 || i === 6 ? 'text-red-600' : ''}>{w}</div>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1" data-testid="person-month-grid">
        {cells.map((d, i) => {
          if (!d) return <div key={`x${i}`} />;
          const chips = chipsFor(d, leaveByDate.get(d) ?? [], stayByDate.get(d) ?? [], schedules, requests);
          const wk = isRegularHolidayYmd(d); const hol = getNationalHoliday(d);
          return (
            <button key={d} type="button" onClick={() => setPicked(d)} data-testid={`person-day-${d}`}
              className={`flex min-h-[64px] flex-col items-stretch gap-0.5 rounded-lg p-1 text-left ring-1 active:scale-95 ${d === today ? 'ring-2 ring-brand-600' : 'ring-stone-200'} ${chips.length ? 'bg-white' : 'bg-stone-50'}`}>
              <span className={`text-xs font-black ${wk ? 'text-red-600' : 'text-stone-700'}`}>{Number(d.slice(8))}</span>
              {hol && <span className="-mt-0.5 whitespace-nowrap text-[9px] font-bold leading-3 text-red-600">{hol.shortName.slice(0, 3)}</span>}
              {chips.slice(0, 2).map((c) => <span key={c.key} className={`truncate rounded px-0.5 text-center text-[10px] font-bold leading-4 ${c.cls}`}>{c.text}</span>)}
              {chips.length > 2 && <span className="text-center text-[10px] text-stone-500">+{chips.length - 2}</span>}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-600">
        <span className="rounded bg-emerald-600 px-1 text-white">慰</span>已核定
        <span className="rounded bg-red-100 px-1 text-red-800 ring-1 ring-red-400">待回報</span>
        <span className="rounded px-1 text-amber-800 ring-1 ring-amber-500">待初審／待連長</span>
        <span className="rounded bg-red-600 px-1 text-white">退回補正</span>
        <span className="rounded bg-sky-600 px-1 text-white">留守</span>
        <span className="rounded bg-cyan-500 px-1 text-white">零碎2h</span>零碎假
        <span className="rounded px-1 text-violet-800 ring-1 ring-violet-500">請假待審</span>
        <span>・點日期看明細{actions?.role === 'commander' ? '與連長處置' : actions ? '與零碎假初審' : ''}</span>
      </div>
      {picked && (
        <LeaveDayDetailSheet date={picked} onClose={() => setPicked(null)} schedules={schedules} requests={requests} actions={actions} />
      )}
    </Card>
  );
}
