import { useState } from 'react';
import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import { usesFragmentPool, DAY_LEAVE_TYPE_KEYS, LEAVE_TYPES } from '../../constants/leaveTypes';
import type { Gender, LeaveType, ServiceType, YMD } from '../../types/models';
import type { FragmentBatchEval, FragmentDayPlan } from '../../utils/fragmentBatchEngine';
import { isEventLeave } from '../../utils/eventLeaveEngine';
import { leaveAllowedForGender } from '../../utils/genderLeaveRules';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import { getRegularHolidayInfo, restDayTextCls } from '../../utils/nationalHolidays';
import { dowLabel } from '../../utils/taipeiTime';
import { expandDates } from '../../utils/weeklyScheduleEngine';
import EventLeavePicker from '../leave/EventLeavePicker';
import LeaveTypeChips from '../leave/LeaveTypeChips';
import { Input } from '../ui';

const SELECTABLE = DAY_LEAVE_TYPE_KEYS.filter((k) => k !== 'TRAINING_END');
const HOUR_PRESETS = [...Array.from({ length: 16 }, (_, i) => (i + 1) / 2), 10]; // 0.5～8 小時每半小時一格，另加 10 小時
const TIME_PRESETS = ['07:30', '08:00', '10:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30', '18:00'] as const;
const WEEK_HEAD = ['日', '一', '二', '三', '四', '五', '六'];
const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const chip = (on: boolean) => `min-h-[40px] rounded-lg px-2.5 text-xs font-bold ring-1 ${on ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-stone-700 ring-stone-300'}`;

export interface FragmentHoursFieldsProps {
  startDate: YMD;
  endDate: YMD;
  batch: FragmentBatchEval | null;
  plans: ReadonlyMap<YMD, FragmentDayPlan>;
  onSetDay: (d: YMD | readonly YMD[], patch: Partial<FragmentDayPlan>) => void;
  onSetFrom: (d: YMD, patch: Partial<FragmentDayPlan>) => void;
  onChangeDefaults: (patch: { leaveType?: LeaveType; startTimeHm?: string; hours?: number }) => void;
  lockAdvanceLeave: boolean;
  remOf: (t: LeaveType) => number | null;
  gender: Gender;
  serviceType?: ServiceType | null;
}

/** 零碎時數：和整日請假一樣一天一格；每天各自選假別、幾點開始、請幾小時，額度不夠自動改記預假 */
export default function FragmentHoursFields(p: FragmentHoursFieldsProps) {
  const [picked, setPicked] = useState<YMD | null>(null);
  const dates = expandDates(p.startDate, p.endDate);
  const work = dates.filter((d) => p.plans.has(d));
  const types = SELECTABLE.filter((k) => leaveAllowedForGender(p.gender, k));
  const remainText = (k: LeaveType) => (k === 'ADVANCE' ? '欠部隊假' : p.remOf(k) !== null ? `剩 ${Math.max(0, p.remOf(k) ?? 0)} 日` : '依事由核給');
  const why = (k: LeaveType) => (k === 'ADVANCE' && p.lockAdvanceLeave ? '退伍欠假鎖定' : k === 'BEREAVEMENT' && p.serviceType === 'CONSCRIPT' ? '限志願役按小時' : '');
  const first = work[0];
  const allSame = first && work.every((d) => p.plans.get(d)!.leaveType === p.plans.get(first)!.leaveType) ? p.plans.get(first)!.leaveType : null;
  const setAll = (patch: Partial<FragmentDayPlan>) => { if (first) p.onSetFrom(first, patch); p.onChangeDefaults(patch); };
  const pieces = (d: YMD) => p.batch?.days.filter((x) => x.date === d) ?? [];
  const plan = picked ? p.plans.get(picked) ?? null : null;
  const lead = dates.length ? new Date(`${dates[0]}T12:00:00+08:00`).getUTCDay() : 0;
  /** 喪假、婚假、產假、陪產假…要填事件日期（亡故日、結婚日、分娩日）：每種假別填一次，套用到那個假別的每一天 */
  const daysOf = (t: LeaveType) => work.filter((d) => !p.plans.get(d)!.off && p.plans.get(d)!.leaveType === t);
  const eventTypes = [...new Set(work.filter((d) => !p.plans.get(d)!.off).map((d) => p.plans.get(d)!.leaveType))].filter(isEventLeave);
  const eventCards = eventTypes.map((t) => {
    const ds = daysOf(t); const pl = p.plans.get(ds[0])!;
    return (
      <div key={t} className="rounded-2xl ring-2 ring-amber-400" data-testid={`hours-event-${t}`}>
        <div className="rounded-t-2xl bg-amber-100 px-3 py-1.5 text-xs font-black text-amber-900">③ {LEAVE_TYPES[t].label}（{ds.map(md).join('、')}）要填這裡，填一次就套用到這幾天</div>
        <EventLeavePicker leaveType={t} eventDate={pl.eventDate} eventRelation={pl.eventRelation} serviceType={p.serviceType} onChange={(patch) => p.onSetDay(ds, patch)} />
      </div>
    );
  });

  const timeHours = (pl: FragmentDayPlan, set: (patch: Partial<FragmentDayPlan>) => void) => (
    <div className="space-y-2">
      <div>
        <div className="mb-1 text-xs font-black text-stone-700">幾點開始</div>
        <div className="grid grid-cols-4 gap-1" data-testid="time-presets">
          {TIME_PRESETS.map((tm) => <button key={tm} type="button" className={`${chip(pl.startTimeHm === tm)} min-h-[44px]`} onClick={() => set({ startTimeHm: tm })}>{tm}</button>)}
        </div>
        <div className="mt-1 flex items-center gap-2 text-xs font-bold text-stone-600">其他時間
          <Input aria-label="起始鐘點" type="time" value={pl.startTimeHm} onChange={(e) => set({ startTimeHm: e.target.value })} className="!w-44" />
        </div>
      </div>
      <div>
        <div className="mb-1 text-xs font-black text-stone-700">{usesFragmentPool(pl.leaveType) ? '請幾小時（點一格；0.5～3.5 小時進零碎池、4～7.5 小時扣 0.5 日、8 小時扣 1 日、10 小時＝1 日＋2 小時進零碎池）' : '請幾小時（點一格；公假只記時數，不扣假、不進零碎池）'}</div>
        <div className="grid grid-cols-4 gap-1" data-testid="hours-presets">
          {HOUR_PRESETS.map((h) => (
            <button key={h} type="button" className={`${chip(pl.hours === h)} min-h-[44px]`} onClick={() => set({ hours: h })}>
              {h}h<span className="block text-[10px] font-semibold opacity-70">{!usesFragmentPool(pl.leaveType) ? (h < 4 ? '記時數' : h < 8 ? '記 0.5 日' : h === 8 ? '記 1 日' : `1 日＋${h - 8}h`) : h < 4 ? '零碎池' : h < 8 ? '扣 0.5 日' : h === 8 ? '扣 1 日' : `1 日＋${h - 8}h`}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-3" data-testid="leave-fields-hours">
      {first && (
        <div className="space-y-2 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200" data-testid="hours-set-all">
          <div className="text-sm font-black text-stone-900">① 每天都一樣？點一下全部套用</div>
          <LeaveTypeChips value={allSame} onPick={(t) => setAll({ leaveType: t })} types={types} remainText={remainText} disabledReason={why} label="全部設為" />
          {timeHours(p.plans.get(first)!, setAll)}
          <p className="text-[11px] font-semibold text-stone-500">每個假別各自一個零碎池。額度不夠的時數，系統會自動改記「預假」（欠部隊的假，之後要還），不用自己換算。</p>
        </div>
      )}
      {eventCards}

      <div data-testid="hours-grid">
        <div className="mb-1 text-sm font-black text-stone-800">② 點格子改那一天（每天可以不同假別、時間；紅色＝例假不用請）</div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-stone-500">{WEEK_HEAD.map((w) => <div key={w}>{w}</div>)}</div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
          {dates.map((d) => {
            const reg = getRegularHolidayInfo(d);
            const pl = p.plans.get(d);
            if (reg || !pl) return <div key={d} className={`flex min-h-[56px] flex-col items-center justify-center rounded-xl bg-rose-50 text-xs ring-1 ring-rose-200 ${restDayTextCls(d)}`}><b className="text-base">{Number(d.slice(8))}</b>例假</div>;
            const bad = pieces(d).some((x) => x.draft.errors.some((e) => !e.includes('事由')));
            const pal = getLeaveBlockPalette(pl.leaveType);
            return (
              <button key={d} type="button" data-testid={`hours-day-${d}`} onClick={() => setPicked(picked === d ? null : d)}
                className={`flex min-h-[56px] flex-col items-center justify-center rounded-xl text-[11px] font-black ring-2 ${pl.off ? 'bg-white text-stone-400 ring-stone-200 border-2 border-dashed border-stone-300' : bad ? 'bg-red-50 ring-red-400' : `${pal.blockCls} ring-black/5`} ${picked === d ? '!ring-[3px] !ring-stone-900' : ''}`}>
                <span className="text-base">{Number(d.slice(8))}</span>
                {pl.off ? '不請' : <span className={`rounded px-1 ${pal.swatchCls}`}>{pal.shortTag} {pl.hours}h</span>}
              </button>
            );
          })}
        </div>
      </div>

      {picked && plan && (
        <div className="space-y-2.5 rounded-2xl bg-white p-3 ring-2 ring-stone-900" data-testid="hours-day-editor">
          <div className="flex items-center justify-between gap-2">
            <span className="text-base font-black">{md(picked)}（週{dowLabel(picked)}）</span>
            <button type="button" className={chip(Boolean(plan.off))} onClick={() => p.onSetDay(picked, { off: !plan.off })}>{plan.off ? '改回要請' : '這天不請'}</button>
          </div>
          {!plan.off && <>
            <LeaveTypeChips value={plan.leaveType} onPick={(t) => p.onSetDay(picked, { leaveType: t })} types={types} remainText={remainText} disabledReason={why} label={`${md(picked)}`} />
            {timeHours(plan, (patch) => p.onSetDay(picked, patch))}
            {isEventLeave(plan.leaveType) && <EventLeavePicker leaveType={plan.leaveType} eventDate={plan.eventDate} eventRelation={plan.eventRelation} serviceType={p.serviceType}
              onChange={(patch) => p.onSetDay(daysOf(plan.leaveType), patch)} />}
          </>}
          <div className="flex flex-wrap gap-2">
            {!plan.off && <button type="button" className={chip(false)} onClick={() => p.onSetFrom(picked, { leaveType: plan.leaveType, startTimeHm: plan.startTimeHm, hours: plan.hours })}>這天之後都一樣</button>}
            <button type="button" className="min-h-[40px] rounded-lg bg-brand-800 px-3 text-xs font-bold text-white" onClick={() => setPicked(null)}>完成</button>
          </div>
        </div>
      )}

      <ul className="space-y-1.5" data-testid="hours-result-list">
        {work.filter((d) => !p.plans.get(d)!.off).map((d) => {
          const ps = pieces(d);
          const errs = [...new Set(ps.flatMap((x) => x.draft.errors).filter((e) => !e.includes('事由')))];
          return (
            <li key={d} onClick={() => setPicked(d)} className={`flex cursor-pointer items-start gap-2 rounded-xl px-3 py-2 text-xs ring-1 ${errs.length ? 'bg-red-50 ring-red-200' : 'bg-emerald-50 ring-emerald-200'}`}>
              {errs.length ? <XCircle size={18} className="mt-0.5 shrink-0 text-red-600" /> : <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600" />}
              <div className="min-w-0 flex-1">
                <div className="font-black text-stone-900">{md(d)}（週{dowLabel(d)}）</div>
                {ps.map((x) => (
                  <div key={x.leaveType} className={x.overflowFrom ? 'font-bold text-orange-800' : 'text-emerald-900'}>
                    <Clock size={12} className="mr-0.5 inline" />{x.draft.startAt?.slice(11, 16)}～{x.draft.endAt?.slice(11, 16)}・{LEAVE_TYPES[x.leaveType].label} {x.hours}h
                    {x.overflowFrom ? `（${LEAVE_TYPES[x.overflowFrom].label}額度不夠，改記預假）` : ''}
                  </div>
                ))}
                {errs.length > 0 && <div className="font-semibold text-red-700">{errs.join('；')}<span className="ml-1 underline">點這裡改</span></div>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
