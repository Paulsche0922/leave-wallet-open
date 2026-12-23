import { useMemo, useState } from 'react';
import { CalendarDays, Search } from 'lucide-react';
import { RANK_TIER_LABELS } from '../../constants/leaveTypes';
import type { PublicRosterEntry, RankTier, YMD } from '../../types/models';
import { buildDutyWeeklyMatrix, type MergedDutySlot } from '../../utils/dutyReportEngine';
import { addDaysYmd, dowLabel, todayTaipei, weekDaysOf } from '../../utils/taipeiTime';
import DutyWeekDayView from './DutyWeekDayView';
import { restDayTextCls } from '../../utils/nationalHolidays';
import { Badge, Card, Empty, Input, Select } from '../ui';

interface Props {
  initialWeekMon: YMD;
  activeRoster: readonly PublicRosterEntry[];
  mergedSlots: readonly MergedDutySlot[];
}

/**
 * 值星看板下方《全連週份放假一覽表》：
 * - 100% 純檢視（零准駁／改假／排表／處分按鈕）。
 * - 動態適應任意編制人數：支援姓名搜尋、排組篩選、官／士／兵篩選與休假／留守狀態篩選。
 * - 一覽本週 7 天每位在職現員每日狀態（休／08放／留／營）、放收假鐘點與職務代理人。
 */
export function DutyWeeklyOverviewCard({ initialWeekMon, activeRoster, mergedSlots }: Props) {
  const [weekOffset, setWeekOffset] = useState<0 | 7>(0);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [tierFilter, setTierFilter] = useState<RankTier | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'HAS_LEAVE' | 'STAYBEHIND'>('ALL');
  const [view, setView] = useState<'DAY' | 'PERSON'>('DAY');

  const weekMon = useMemo(() => addDaysYmd(initialWeekMon, weekOffset), [initialWeekMon, weekOffset]);
  const weekDays = useMemo(() => weekDaysOf(weekMon), [weekMon]);

  const departments = useMemo(
    () => [...new Set(activeRoster.map((r) => r.department))].sort((a, b) => a.localeCompare(b, 'zh-Hant')),
    [activeRoster],
  );

  const rows = useMemo(
    () =>
      buildDutyWeeklyMatrix({
        weekMon,
        activeRoster,
        mergedSlots,
        searchQuery: search,
        departmentFilter: deptFilter,
        tierFilter,
        statusFilter: view === 'DAY' ? 'ALL' : statusFilter,
      }),
    [weekMon, activeRoster, mergedSlots, search, deptFilter, tierFilter, statusFilter, view],
  );

  return (
    <Card
      title={<span className="flex items-center gap-1.5"><CalendarDays size={17} />全連週份放假一覽表（{weekMon} 週）</span>}
      right={
        <Select
          aria-label="週一覽切換週次"
          className="!h-8 !py-0 !text-xs"
          value={String(weekOffset)}
          onChange={(e) => setWeekOffset(Number(e.target.value) === 7 ? 7 : 0)}
        >
          <option value="0">本週（{initialWeekMon}）</option>
          <option value="7">下週（{addDaysYmd(initialWeekMon, 7)}）</option>
        </Select>
      }
    >
      <div className="space-y-2" data-testid="duty-weekly-overview">
        <div className="grid grid-cols-2 gap-1.5" role="tablist" aria-label="週一覽查看方式">
          {([['DAY', '📅', '依日期看', '點哪天、看誰休'], ['PERSON', '👤', '依人員看', '每人一週 7 格']] as const).map(([v, icon, t, sub]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} data-testid={`week-view-${v}`}
              className={`flex min-h-[60px] items-center justify-center gap-2 rounded-2xl px-2 ring-2 ${view === v ? 'bg-brand-700 text-white ring-brand-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
              <span className="text-2xl">{icon}</span>
              <span className="text-left"><span className="block text-base font-black leading-tight">{t}</span><span className={`block text-[11px] font-semibold ${view === v ? 'text-white/85' : 'text-stone-500'}`}>{sub}</span></span>
            </button>
          ))}
        </div>
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-3 top-3.5 text-stone-400" />
          <Input
            aria-label="搜尋週一覽姓名或排組"
            className="!pl-8 !text-xs"
            placeholder="搜尋姓名、階級或排組..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className={`grid gap-1.5 ${view === 'DAY' ? 'grid-cols-2' : 'grid-cols-3'}`}>
          <Select aria-label="週一覽排組篩選" className="!h-9 !text-xs" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
            <option value="ALL">全部排組</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </Select>
          <Select
            aria-label="週一覽階級篩選"
            className="!h-9 !text-xs"
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value as RankTier | 'ALL')}
          >
            <option value="ALL">官／士／兵</option>
            <option value="OFFICER">{RANK_TIER_LABELS.OFFICER}</option>
            <option value="NCO">{RANK_TIER_LABELS.NCO}</option>
            <option value="ENLISTED">{RANK_TIER_LABELS.ENLISTED}</option>
          </Select>
          {view === 'PERSON' && <Select
            aria-label="週一覽狀態篩選"
            className="!h-9 !text-xs"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'HAS_LEAVE' | 'STAYBEHIND')}
          >
            <option value="ALL">全部（{activeRoster.length}）</option>
            <option value="HAS_LEAVE">本週有休假</option>
            <option value="STAYBEHIND">假日留守</option>
          </Select>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-stone-600">
          <span>符合條件：<b>{rows.length}</b> / {activeRoster.length} 員</span>
          <span className="font-bold">🏖️休假　🌅08:00起假　💼洽公　⏱外出　🛡️留守　🪖在營</span>
        </div>

        {rows.length === 0 ? (
          <Empty>無符合篩選條件之在職現員紀錄</Empty>
        ) : view === 'DAY' ? (
          <DutyWeekDayView weekDays={weekDays} rows={rows} today={todayTaipei()} />
        ) : (
          <ul className="divide-y divide-stone-100 text-sm" data-testid="duty-weekly-rows">
            {rows.map(({ person, dayCells, leaveSpans, stayReasons, hourly }) => (
              <li key={person.personId} className="space-y-1.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-base font-black text-stone-900">
                    {person.personDisplayName}
                    <span className="ml-1 font-normal text-stone-500">・{person.department}（{RANK_TIER_LABELS[person.rankTier]}）</span>
                  </span>
                  {stayReasons.map((sr) => (
                    <Badge key={sr} tone="amber">留守：{sr}</Badge>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-sm">
                  {dayCells.map((cell, idx) => {
                    const wd = weekDays[idx];
                    const cls = cell.state === 'LEAVE'
                      ? (cell.shortTag === '公'
                          ? 'bg-sky-100 font-black text-sky-950 ring-1 ring-sky-300'
                          : cell.shortTag === '08放'
                          ? 'bg-amber-100 font-black text-amber-950 ring-1 ring-amber-300'
                          : 'bg-emerald-100 font-black text-emerald-900 ring-1 ring-emerald-300')
                      : cell.state === 'STAYBEHIND'
                        ? 'bg-amber-50 font-bold text-amber-900 ring-1 ring-amber-200'
                        : cell.shortTag === '時' ? 'bg-sky-100 font-black text-sky-950 ring-1 ring-sky-300' : 'bg-stone-50 text-stone-500 ring-1 ring-stone-200/70';
                    return (
                      <div key={cell.date} className={`rounded-xl px-0.5 py-1.5 ${cls}`}>
                        <div className={`text-[11px] font-bold ${restDayTextCls(wd)}`}>{dowLabel(wd)} {Number(wd.slice(8))}</div>
                        <div className="text-lg leading-tight">{cell.state === 'STAYBEHIND' ? '🛡️' : cell.state === 'LEAVE' ? (cell.shortTag === '公' ? '💼' : cell.shortTag === '08放' ? '🌅' : '🏖️') : cell.shortTag === '時' ? '⏱' : '🪖'}</div>
                        <div className="text-[11px] font-black">{cell.shortTag === '08放' ? '08起' : cell.shortTag}</div>
                      </div>
                    );
                  })}
                </div>

                {hourly.map((h) => (
                  <div key={h.date + h.clock} className="text-sm font-black text-sky-800">{h.official ? '💼' : '⏱'} {h.date.slice(5).replace('-', '/')} {h.official ? '洽公' : '外出'} {h.clock}（不是休假）</div>
                ))}

                {leaveSpans.length > 0 && (
                  <div className="space-y-0.5">
                    {leaveSpans.map((sp) => (
                      <div key={sp.id} className="flex flex-wrap items-center gap-1 text-sm text-brand-900">
                        <Badge tone="green">{sp.batchLabel}</Badge>
                        {sp.is0800Warning && <Badge tone="amber">🟠08:00 起假</Badge>}
                        <span className="font-semibold">{sp.spanText}</span>
                        {sp.deputyName && <span className="text-stone-500">（代理：{sp.deputyName}）</span>}
                      </div>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
