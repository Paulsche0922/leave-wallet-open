import { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ClipboardCopy, ListChecks } from 'lucide-react';
import type { PageProps } from '../../App';
import { RANK_TIER_LABELS, RANKS } from '../../constants/leaveTypes';
import { useAllAbsenceRecords } from '../../hooks/useCalendarAndCalculator';
import { useAllHistory, useAllLeaveRecords, useAllSchedules, usePersonnelList } from '../../hooks/useLedger';
import { useAllLeaveRequests } from '../../hooks/usePhase3Data';
import { go } from '../../hooks/useHashRoute';
import { useEarlyReleases } from '../../services/earlyReleaseService';
import type { RankTier } from '../../types/models';
import { buildDailyBoard, DAY_KIND_LABEL, dayItemSpan, filterDailyBoard, formatDailyBoard, IN_CAMP, OFFICIAL_LABEL, ON_LEAVE, type DayItem, type DayItemKind } from '../../utils/dailyLeaveBoard';
import { compareDepartment } from '../../utils/departmentOrder';
import { addDaysYmd, dowLabel, todayTaipei } from '../../utils/taipeiTime';
import { Badge, Button, Card, Empty, Field, Input, Notice, Select } from '../ui';

const KIND_TONE: Record<DayItemKind, 'green' | 'amber' | 'blue' | 'stone' | 'violet'> = { LEAVE: 'green', DEPART: 'amber', RETURN: 'blue', HOURS: 'amber', NIGHT: 'violet', STAY: 'stone', ABSENCE: 'violet' };
const TIERS: RankTier[] = ['OFFICER', 'NCO', 'ENLISTED'];

/** 每日假況總表：某一天全連每個人的假別、時間、事由，可用假別、班組、階級篩選 */
export default function DailyLeaveBoardPage(_: PageProps) {
  const today = todayTaipei();
  const [date, setDate] = useState(today);
  const [type, setType] = useState<string | null>(null);
  const [department, setDepartment] = useState('');
  const [rank, setRank] = useState('');
  const [copied, setCopied] = useState(false);
  const people = usePersonnelList(true);
  const schedules = useAllSchedules(true, false);
  const requests = useAllLeaveRequests(true);
  const records = useAllLeaveRecords(true);
  const history = useAllHistory(true);
  const absences = useAllAbsenceRecords(true);
  const releases = useEarlyReleases();
  const sources = [people, schedules, requests, records, history, absences];
  const loading = sources.some((s) => s.loading);
  const failed = sources.some((s) => s.error);

  // releases：全連提早放假會改離營時間，變動時要重算
  const board = useMemo(
    () => buildDailyBoard({ date, people: people.data, schedules: schedules.data, requests: requests.data, records: records.data, history: history.data, absences: absences.data }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [date, people.data, schedules.data, requests.data, records.data, history.data, absences.data, releases],
  );
  const scoped = filterDailyBoard(board, { type: null, department: department || null, rank: rank || null });
  const shown = filterDailyBoard(scoped, { type, department: null, rank: null });
  const away = shown.filter((p) => p.items.length > 0);
  const camp = shown.filter((p) => p.items.length === 0);
  const types = useMemo(() => [...new Set(board.flatMap((p) => p.items.flatMap((i) => i.types)))].filter((t) => t !== OFFICIAL_LABEL).sort((a, b) => a.localeCompare(b, 'zh-Hant')), [board]);
  const countOf = (t: string | null) => filterDailyBoard(scoped, { type: t, department: null, rank: null }).length;
  const has = (k: DayItemKind) => scoped.filter((p) => p.items.some((i) => i.kind === k)).length;
  const depts = [...new Set(board.map((p) => p.department))].sort(compareDepartment);
  const ranks = RANKS.filter((r) => board.some((p) => p.rank === r));
  const day = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}（${dowLabel(date)}）`;

  const copy = async () => {
    const cond = [type, department, rank && (RANK_TIER_LABELS[rank as RankTier] ?? rank)].filter(Boolean).join('・');
    const text = formatDailyBoard(`${day} 假況${cond ? `（${cond}）` : '（全連）'}`, shown);
    try { await navigator.clipboard.writeText(text); } catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    setCopied(true); window.setTimeout(() => setCopied(false), 2500);
  };
  const chip = (t: string | null, label: string) => (
    <button key={label} type="button" aria-pressed={type === t} onClick={() => setType(t)} data-testid={`daily-type-${t ?? 'ALL'}`}
      className={`min-h-[44px] rounded-xl px-3 text-sm font-bold ring-1 ${type === t ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-800 ring-stone-300'}`}>{label} {countOf(t)}</button>
  );
  const line = (it: DayItem) => (
    <div key={it.id} className="mt-1.5 rounded-xl bg-stone-50 p-2.5 ring-1 ring-stone-200">
      <div className="flex flex-wrap items-center gap-1.5">
        <b className="text-base text-stone-900">{it.types.join('＋')}</b>
        {!it.types.includes(DAY_KIND_LABEL[it.kind]) && !(it.kind === 'LEAVE' && it.types.every((t) => t === OFFICIAL_LABEL)) && <Badge tone={KIND_TONE[it.kind]}>{DAY_KIND_LABEL[it.kind]}</Badge>}
        {it.pending && <Badge tone="red">待核定</Badge>}
      </div>
      {dayItemSpan(it) && <div className="mt-0.5 text-sm font-semibold text-stone-800">{dayItemSpan(it)}</div>}
      <div className="mt-0.5 break-words text-sm text-stone-700">{it.kind === 'STAY' && !it.reason ? '' : `事由：${it.reason || '沒填'}`}</div>
    </div>
  );

  return (
    <div className="space-y-3" data-testid="daily-leave-board">
      <Card title={`${day} 每日假況總表`}>
        <div className="grid grid-cols-[48px_1fr_48px] items-center gap-2">
          <Button variant="secondary" className="!px-0" aria-label="前一天" onClick={() => setDate(addDaysYmd(date, -1))}><ChevronLeft size={20} /></Button>
          <Input type="date" aria-label="看哪一天" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <Button variant="secondary" className="!px-0" aria-label="後一天" onClick={() => setDate(addDaysYmd(date, 1))}><ChevronRight size={20} /></Button>
        </div>
        {date !== today && <Button variant="secondary" className="mt-2 w-full" onClick={() => setDate(today)}>回到今天</Button>}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Field label="班組"><Select aria-label="班組篩選" value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">全部班組</option>{depts.map((d) => <option key={d} value={d}>{d}</option>)}
          </Select></Field>
          <Field label="階級"><Select aria-label="階級篩選" value={rank} onChange={(e) => setRank(e.target.value)}>
            <option value="">全部階級</option>
            {TIERS.map((t) => <option key={t} value={t}>{RANK_TIER_LABELS[t]}（全部）</option>)}
            {ranks.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select></Field>
        </div>
        <div className="mt-3 text-sm font-bold text-stone-700">假別</div>
        <div className="mt-1 flex flex-wrap gap-2" role="group" aria-label="假別篩選">
          {chip(null, '全部')}{chip(ON_LEAVE, ON_LEAVE)}{chip(OFFICIAL_LABEL, OFFICIAL_LABEL)}{types.map((t) => chip(t, t))}{chip(IN_CAMP, IN_CAMP)}
        </div>
      </Card>

      {failed && <Notice tone="red">有資料沒讀到，名單可能不完整，請重新整理再看。</Notice>}
      {loading ? <Card>讀取全連假況中…</Card> : (
        <>
          <div className="grid grid-cols-5 gap-1.5 text-center" data-testid="daily-counts">
            {([['休假', countOf(ON_LEAVE)], [OFFICIAL_LABEL, countOf(OFFICIAL_LABEL)], ['離營', has('DEPART')], ['收假', has('RETURN')], ['沒請假', countOf(IN_CAMP)]] as const).map(([l, n]) => (
              <div key={l} className="rounded-2xl bg-white px-1 py-2 ring-1 ring-stone-200"><div className="text-xl font-black text-stone-900">{n}</div><div className="text-xs font-bold text-stone-600">{l}</div></div>
            ))}
          </div>
          <Button variant="secondary" className="w-full py-3 text-base" onClick={() => go('away')}><ListChecks size={18} />看本週休假、洽公名冊</Button>
          <Button className="w-full py-3 text-base" onClick={copy} disabled={failed} data-testid="daily-copy">
            {copied ? <><Check size={18} />已複製</> : <><ClipboardCopy size={18} />複製這份名單（{shown.length} 人）</>}
          </Button>
          {type !== IN_CAMP && (
            <Card title={`有假況的人（${away.length} 人）`}>
              {away.length === 0 ? <Empty>沒有符合的人</Empty> : (
                <ul className="divide-y divide-stone-200" data-testid="daily-list">
                  {away.map((p) => (
                    <li key={p.personId} className="py-3" data-testid={`daily-person-${p.personId}`}>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-base font-black text-stone-900">{p.rank} {p.name}</span>
                        <span className="shrink-0 text-sm font-semibold text-stone-600">{p.department}</span>
                      </div>
                      {p.items.map(line)}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {camp.length > 0 && (
            <Card title={`沒請假、在營（${camp.length} 人）`}>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm" data-testid="daily-camp">
                {camp.map((p) => <li key={p.personId}><b>{p.rank} {p.name}</b><span className="block text-xs text-stone-600">{p.department}</span></li>)}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
