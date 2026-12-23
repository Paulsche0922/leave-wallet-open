import { useMemo, useState } from 'react';
import type { PageProps } from '../../App';
import { useNightOutRecords, usePublicAway, usePublicCalendar, usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import { useNow, useReturnCheckoffs, writeReturn } from '../../services/returnReportService';
import { buildReturnItems, buildReturnRows, formatReturnSms, RETURN_GROUPS, RETURN_KIND_LABEL, type ReturnRow } from '../../utils/returnReport';
import { nowIsoTaipei, todayTaipei } from '../../utils/taipeiTime';
import { Button, Card } from '../ui';

type Filter = 'missing' | 'done' | 'all';

/** 幹部／值星：誰已經在營、誰還沒回報，含簡訊 */
export default function ReturnStatsCard({ session }: { session: PageProps['session'] }) {
  const uid = session.account!.uid;
  const today = todayTaipei();
  const now = useNow();
  const roster = usePublicRoster(true);
  const calendar = usePublicCalendar(true);
  const nights = useNightOutRecords(true);
  const away = usePublicAway(true);
  const checkoffs = useReturnCheckoffs(null, today);
  const [filter, setFilter] = useState<Filter>('missing');
  const [msg, setMsg] = useState<string | null>(null);

  const rows = useMemo(
    () => buildReturnRows(buildReturnItems(calendar.data, nights, checkoffs, away.data), roster.data, checkoffs, today, now),
    [calendar.data, nights, checkoffs, away.data, roster.data, today, now],
  );
  const done = rows.filter((r) => r.checked);
  const missing = rows.filter((r) => !r.checked);
  const late = rows.filter((r) => r.state === 'late').length;
  const shown = filter === 'all' ? rows : filter === 'done' ? done : missing;

  const toggle = async (r: ReturnRow) => {
    setMsg(null);
    try { await writeReturn(r, { name: r.name, department: r.department }, { checked: !r.checked, bySelf: false, uid }); }
    catch { setMsg('沒有存成功，請再按一次。'); }
  };
  const copy = async () => {
    const text = formatReturnSms(session.config.unitDisplayName, nowIsoTaipei(), rows);
    try { await navigator.clipboard.writeText(text); setMsg('簡訊已複製，可以直接貼上。'); }
    catch { setMsg(text); }
  };
  const tile = (id: Filter, label: string, n: number, tone: string) => (
    <button type="button" onClick={() => setFilter(id)} aria-pressed={filter === id} data-testid={`return-tile-${id}`}
      className={`min-h-[72px] rounded-2xl p-2 text-center ${tone} ${filter === id ? 'ring-4 ring-stone-800' : 'ring-1 ring-stone-200'}`}>
      <span className="block text-2xl font-black">{n}</span><span className="block text-sm font-black">{label}</span>
    </button>
  );

  const row = (r: ReturnRow) => (
    <li key={r.id} className={`flex items-center gap-2 rounded-xl px-3 py-2 ring-1 ${r.checked ? 'bg-emerald-50 ring-emerald-300' : r.state === 'late' ? 'bg-red-50 ring-red-300' : 'bg-white ring-stone-200'}`} data-testid={`return-row-${r.id}`}>
      <span className="min-w-0 flex-1">
        <b className="block text-base font-black text-stone-900">{r.name}<span className="ml-1 text-xs font-bold text-stone-500">{r.department}</span></b>
        <span className="block text-sm font-bold text-stone-700">{r.kind.startsWith('NIGHT') ? `${RETURN_KIND_LABEL[r.kind]}・` : ''}{Number(r.date.slice(5, 7))}/{Number(r.date.slice(8, 10))} {r.clock === '23:59' ? '24:00' : r.clock}{r.state === 'late' ? '・已逾時' : ''}</span>
        {r.checked && <span className="block text-sm font-black text-emerald-800">✓ {r.checkedAt?.slice(11, 16)} {r.bySelf ? '本人回報' : '值星清點'}</span>}
      </span>
      <button type="button" onClick={() => toggle(r)} className={`tap shrink-0 rounded-xl px-3 text-sm font-black ${r.checked ? 'bg-white text-stone-600 ring-1 ring-stone-300' : 'bg-emerald-700 text-white'}`}>{r.checked ? '取消' : '代為清點'}</button>
    </li>
  );
  return (
    <Card title="全連返營統計">
      <div className="space-y-2" data-testid="return-stats">
        <div className="grid grid-cols-3 gap-2">
          {tile('missing', '未回報', missing.length, 'bg-red-50 text-red-900')}
          {tile('done', '已在營', done.length, 'bg-emerald-50 text-emerald-900')}
          {tile('all', '應返營', rows.length, 'bg-sky-50 text-sky-900')}
        </div>
        {late > 0 && <p role="alert" className="rounded-xl bg-red-700 p-2.5 text-base font-black text-white">⚠️ {late} 人超過時間還沒回報</p>}
        <Button className="w-full" onClick={copy}>📋 複製返營簡訊</Button>
        {msg && <p className="whitespace-pre-wrap break-words rounded-xl bg-stone-100 p-2.5 text-sm font-bold text-stone-800">{msg}</p>}
        {RETURN_GROUPS.map((g) => {
          const all = rows.filter((r) => g.kinds.includes(r.kind));
          const list = shown.filter((r) => g.kinds.includes(r.kind));
          const left = all.filter((r) => !r.checked).length;
          return (
            <section key={g.key} data-testid={`return-group-${g.key}`} className="space-y-1.5">
              <h3 className="flex items-center justify-between rounded-xl bg-stone-800 px-3 py-2 text-base font-black text-white">
                {g.title}<span className="text-sm">{all.length === 0 ? '今天沒有' : `未回報 ${left}／共 ${all.length}`}</span>
              </h3>
              <ul className="space-y-1.5">{list.map(row)}</ul>
            </section>
          );
        })}
      </div>
    </Card>
  );
}
