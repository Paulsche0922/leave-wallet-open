import { useState } from 'react';
import { ArrowRight, CalendarRange } from 'lucide-react';
import { isRuleConfirmed, type RuleStatusMap } from '../../constants/leaveRulesHelp';
import type { HistoryEntry, LeaveRecord, WeeklyScheduleEntry } from '../../types/models';
import { dowLabel } from '../../utils/taipeiTime';
import type { WalletYear } from '../../utils/walletEngine';
import { buildYearMonthlySummaries, type MonthCardSummary } from '../../utils/weeklyScheduleEngine';
import { Badge, Button, Card, Empty, Segmented, Sheet, fmtDays } from '../ui';

export interface YearStatsViewProps {
  year: number;
  years: readonly number[];
  currentYear: number;
  onChangeYear: (y: number) => void;
  wallet: WalletYear;
  schedules: readonly WeeklyScheduleEntry[];
  records: readonly LeaveRecord[];
  history: readonly HistoryEntry[];
  rules: RuleStatusMap;
  onJumpToMonth: (year: number, month: number) => void;
}

/**
 * [年（統計）] 視角（AGENTS.md §2.3 & SPEC.md §4.2）：
 * - 🚫 嚴禁在手機螢幕渲染 12 個迷你 365 格月曆！
 * - 休假只計日數，不計次數：各假別清楚呈現期初、已用與剩餘日數。
 * - 下半部 1～12 月雙欄摘要大卡按「實際休假日期」拆分跨月／跨年排假，不整筆算在首日。
 */
export default function YearStatsView({
  year, years, currentYear, onChangeYear, wallet, schedules, records, history, rules, onJumpToMonth,
}: YearStatsViewProps) {
  const [activeMonth, setActiveMonth] = useState<MonthCardSummary | null>(null);

  const row = (t: string) => wallet.rows.find((r) => r.leaveType === t);
  const comfort = row('COMFORT');
  const comp = row('COMPENSATORY');
  const adv = row('ADVANCE');
  const honor = row('HONOR');
  const subsidyConfirmed = isRuleConfirmed('PENDING_TRAVEL_CARD_SUBSIDY', rules);

  const monthCards = buildYearMonthlySummaries(year, schedules, records, history);
  const totalStaybehindDays = monthCards.reduce((a, m) => Math.round((a + m.staybehindDays) * 2) / 2, 0);
  const statutoryRows = wallet.rows.filter((r) => !['COMFORT', 'COMPENSATORY', 'ADVANCE', 'HONOR'].includes(r.leaveType));

  return (
    <div className="space-y-3" data-testid="year-stats-view">
      <Segmented ariaLabel="統計年度" value={year} onChange={onChangeYear}
        options={years.map((y) => ({ value: y, label: `${y}${y === currentYear ? '（當年）' : ''}` }))} />

      <Card title={`${year} 年度各假別已用與剩餘日數統計看板`}>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="rounded-2xl bg-brand-50 p-3.5 ring-1 ring-brand-100" data-testid="annual-comfort-card">
            <div className="flex items-center justify-between">
              <span className="font-black text-brand-900">慰勞假與補助費</span>
              <Badge tone="blue">已用 {fmtDays(comfort?.usedDays ?? 0)}</Badge>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1 text-center text-sm">
              <div><div className="text-[11px] text-stone-500">期初額度</div><div className="font-bold">{fmtDays(comfort?.opening)}</div></div>
              <div><div className="text-[11px] text-stone-500">已用日數</div><div className="font-bold">{fmtDays(comfort?.usedDays ?? 0)}</div></div>
              <div><div className="text-[11px] text-stone-500">剩餘日數</div><div className="font-black text-brand-800">{fmtDays(comfort?.remaining)}</div></div>
            </div>
            {comfort?.insufficientProfile && comfort.note && (
              <div className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900 ring-1 ring-amber-200">
                {comfort.note}
              </div>
            )}
            <div className="mt-2 text-xs text-stone-600">
              補助費：{subsidyConfirmed ? '依核定級距計算' : '金額基準待人事確認（不套用未確認試算）'}
            </div>
          </div>

          <div className="rounded-2xl bg-emerald-50 p-3.5 ring-1 ring-emerald-100" data-testid="annual-comp-card">
            <div className="flex items-center justify-between">
              <span className="font-black text-emerald-900">補假與假日留守日數</span>
              <Badge tone="green">留守 {fmtDays(totalStaybehindDays)}</Badge>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1 text-center text-sm">
              <div><div className="text-[11px] text-stone-500">期初攜入</div><div className="font-bold">{fmtDays(comp?.opening)}</div></div>
              <div><div className="text-[11px] text-stone-500">已用日數</div><div className="font-bold">{fmtDays(comp?.usedDays ?? 0)}</div></div>
              <div><div className="text-[11px] text-stone-500">剩餘日數</div><div className="font-black text-emerald-800">{fmtDays(comp?.remaining)}</div></div>
            </div>
          </div>

          <div className="rounded-2xl bg-amber-50 p-3.5 ring-1 ring-amber-100">
            <div className="flex items-center justify-between">
              <span className="font-black text-amber-900">預假欠款（負假日數）</span>
              <Badge tone={(adv?.remaining ?? 0) > 0 ? 'red' : 'stone'}>預支 {fmtDays(adv?.usedDays ?? 0)}</Badge>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1 text-center text-sm">
              <div><div className="text-[11px] text-stone-500">期初欠假</div><div className="font-bold">{fmtDays(adv?.opening)}</div></div>
              <div><div className="text-[11px] text-stone-500">本年預支</div><div className="font-bold">{fmtDays(adv?.usedDays ?? 0)}</div></div>
              <div><div className="text-[11px] text-stone-500">目前欠假</div><div className={`font-black ${(adv?.remaining ?? 0) > 0 ? 'text-red-700' : 'text-stone-800'}`}>{fmtDays(adv?.remaining)}</div></div>
            </div>
          </div>

          <div className="rounded-2xl bg-violet-50 p-3.5 ring-1 ring-violet-100">
            <div className="flex items-center justify-between">
              <span className="font-black text-violet-900">榮譽假日數</span>
              <Badge tone="violet">已用 {fmtDays(honor?.usedDays ?? 0)}</Badge>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1 text-center text-sm">
              <div><div className="text-[11px] text-stone-500">期初額度</div><div className="font-bold">{fmtDays(honor?.opening)}</div></div>
              <div><div className="text-[11px] text-stone-500">已用日數</div><div className="font-bold">{fmtDays(honor?.usedDays ?? 0)}</div></div>
              <div><div className="text-[11px] text-stone-500">剩餘日數</div><div className="font-black text-violet-800">{fmtDays(honor?.remaining)}</div></div>
            </div>
          </div>
        </div>

        <div className="mt-3 divide-y divide-stone-100 rounded-xl border border-stone-200 px-3 py-1 text-sm">
          {statutoryRows.map((r) => (
            <div key={r.leaveType} className="flex items-center justify-between py-2">
              <span className="font-semibold text-stone-800">{r.label}</span>
              <span className="text-xs text-stone-600">
                已用 <b>{fmtDays(r.usedDays)}</b>
                {' ｜ '}剩餘 <b>{fmtDays(r.remaining)}</b>
              </span>
            </div>
          ))}
        </div>
      </Card>

      <Card title={`${year} 年 1～12 月份摘要卡`} right={<span className="shrink-0 whitespace-nowrap text-xs text-stone-500">按休假日期歸月</span>}>
        <div className="grid grid-cols-2 gap-2.5" data-testid="month-summary-cards">
          {monthCards.map((m) => (
            <button key={m.month} type="button" data-testid={`month-card-${m.month}`} onClick={() => setActiveMonth(m)}
              className="tap flex flex-col items-start justify-between rounded-2xl border border-stone-200 bg-stone-50 p-3.5 text-left transition hover:border-brand-500 hover:bg-brand-50">
              <div className="flex w-full items-center justify-between">
                <span className="text-base font-black text-stone-900">{year}年 {m.month}月</span>
                <CalendarRange size={16} className="text-brand-700" />
              </div>
              <div className="mt-2 text-sm font-bold text-brand-800">
                排假 {fmtDays(m.leaveDays)}
              </div>
              <div className="mt-0.5 line-clamp-1 text-xs text-stone-600">
                {m.byTag.length > 0
                  ? m.byTag.map((b) => `${b.label} ${b.days}日`).join('・')
                  : m.staybehindDays > 0
                    ? `留守 ${fmtDays(m.staybehindDays)}`
                    : '無排假'}
              </div>
            </button>
          ))}
        </div>
      </Card>

      <Sheet open={activeMonth !== null} title={activeMonth ? `${year} 年 ${activeMonth.month} 月逐日排假與留守明細` : ''} onClose={() => setActiveMonth(null)}>
        {activeMonth && (
          <div className="space-y-3">
            {activeMonth.byTag.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {activeMonth.byTag.map((b) => (
                  <Badge key={b.tag} tone={b.tag === 'REGULAR' ? 'red' : 'green'}>{b.label} {b.days} 日</Badge>
                ))}
              </div>
            )}
            {activeMonth.items.length === 0 ? (
              <Empty>本月尚無具日期之排假或留守明細紀錄。</Empty>
            ) : (
              <ul className="space-y-2 text-sm">
                {activeMonth.items.map((it) => (
                  <li key={it.id} className="flex items-center justify-between rounded-xl bg-white p-3 ring-1 ring-stone-200">
                    <div>
                      <span className="font-bold text-stone-900">{it.date.slice(5).replace('-', '/')}（週{dowLabel(it.date)}）</span>{' '}
                      <span className="font-semibold text-brand-800">{it.label} {it.days} 日</span>
                    </div>
                    <Badge tone="blue">{it.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
            <Button className="w-full" onClick={() => { const m = activeMonth.month; setActiveMonth(null); onJumpToMonth(year, m); }}>
              跳轉至 {year}年{activeMonth.month}月 [月] 視角 <ArrowRight size={16} />
            </Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
