import { useMemo, useState } from 'react';
import { CalendarClock, Check, ChevronRight, ClipboardCopy } from 'lucide-react';
import type { PageProps } from '../../App';
import { go } from '../../hooks/useHashRoute';
import { personName, usePersonnelList } from '../../hooks/useLedger';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import {
  buildDischargeRows, daysLeftText, formatDischargeReport, groupByYearMonth, scopeRows,
  type DischargePerson, type DischargeRow, type DischargeScope,
} from '../../utils/dischargeReportText';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { DISCHARGE_NOTICE_DAYS } from '../../utils/separationAndDischargeEngine';
import { Button, Card, Empty, Notice, Segmented } from '../ui';

/** 人事看板「退伍名單」：連長、假參看誰要退伍（依年、月排），一鍵複製簡訊 */
export default function DischargeBoardPage({ session }: PageProps) {
  const people = usePersonnelList(true);
  const { today } = useNetworkTaipeiClock();
  const input = useMemo<DischargePerson[]>(() => people.data.filter((p) => p.employmentStatus === 'ACTIVE').map((p) => {
    const eff = resolveEffectiveProfile(p);
    return { personId: p.personId, personDisplayName: personName(p), department: eff.department || '未分組', dischargeDate: eff.expectedDischargeDate };
  }), [people.data]);
  if (people.loading) return <Card>讀取名冊中…</Card>;
  return <DischargeBoardView people={input} today={today} unitName={session.config.unitDisplayName} />;
}

export function DischargeBoardView({ people, today, unitName }: { people: readonly DischargePerson[]; today: string; unitName?: string }) {
  const [scope, setScope] = useState<DischargeScope>('NEXT_YEAR');
  const [copied, setCopied] = useState(false);
  const { upcoming, overdue, missing } = useMemo(() => buildDischargeRows(people, today), [people, today]);
  const year = Number(today.slice(0, 4));
  const countYear = (y: number) => upcoming.filter((r) => r.dischargeDate.startsWith(String(y))).length;
  const text = formatDischargeReport({ unitName, today, upcoming, overdue, scope });
  const groups = groupByYearMonth(scopeRows(upcoming, scope, today));

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    setCopied(true); window.setTimeout(() => setCopied(false), 2500);
  };

  return (
    <Card title={<span className="flex items-center gap-1.5"><CalendarClock size={18} />退伍名單</span>}>
      <div className="space-y-3" data-testid="discharge-board">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat tone="bg-red-50 text-red-900 ring-red-200" n={upcoming.filter((r) => r.days <= DISCHARGE_NOTICE_DAYS).length} label={`${DISCHARGE_NOTICE_DAYS} 日內`} />
          <Stat tone="bg-amber-50 text-amber-900 ring-amber-200" n={countYear(year)} label={`今年 ${year - 1911} 年`} />
          <Stat tone="bg-sky-50 text-sky-900 ring-sky-200" n={countYear(year + 1)} label={`明年 ${year - 1910} 年`} />
        </div>
        <Segmented<DischargeScope> ariaLabel="名單範圍" value={scope} onChange={setScope} options={[
          { value: 'THIS_YEAR', label: '今年' }, { value: 'NEXT_YEAR', label: '到明年底' }, { value: 'ALL', label: '全部' },
        ]} />
        <Button className="w-full py-3 text-base" onClick={copy} data-testid="discharge-report-copy">
          {copied ? <><Check size={18} />已複製，可直接貼到簡訊／群組</> : <><ClipboardCopy size={18} />一鍵複製退伍簡訊</>}
        </Button>
        {overdue.length > 0 && (
          <div className="rounded-2xl bg-red-50 p-3 ring-1 ring-red-200">
            <div className="mb-1.5 text-sm font-black text-red-800">退伍日已過（{overdue.length} 員）：續留營請本人更新，已退伍請到「離退／月結」辦理</div>
            <div className="space-y-1.5">{overdue.map((r) => <Row key={r.personId} r={r} />)}</div>
          </div>
        )}
        {groups.length === 0 && <Empty>這段期間沒有人退伍</Empty>}
        {groups.map((y) => (
          <section key={y.year} className="space-y-2">
            <h3 className="flex items-center justify-between rounded-xl bg-stone-800 px-3 py-2 text-base font-black text-white">
              <span>{y.year - 1911} 年（{y.year}）{y.year === year ? '・今年' : ''}</span><span>{y.count} 員</span>
            </h3>
            {y.months.map((m) => (
              <div key={m.month} className="rounded-2xl bg-stone-50 p-2.5 ring-1 ring-stone-200">
                <div className="mb-1.5 px-1 text-sm font-black text-stone-700">{m.month} 月（{m.rows.length} 員）</div>
                <div className="space-y-1.5">{m.rows.map((r) => <Row key={r.personId} r={r} />)}</div>
              </div>
            ))}
          </section>
        ))}
        {missing.length > 0 && <Notice tone="amber" title={`沒填退伍日 ${missing.length} 員`}>{missing.join('、')}</Notice>}
        <details>
          <summary className="tap flex min-h-[44px] cursor-pointer items-center text-sm font-bold text-brand-800">看簡訊內容</summary>
          <pre className="max-h-[28rem] overflow-auto whitespace-pre-wrap rounded-xl bg-stone-50 p-3 text-sm leading-relaxed ring-1 ring-stone-200" data-testid="discharge-report-text">{text}</pre>
        </details>
      </div>
    </Card>
  );
}

function Stat({ tone, n, label }: { tone: string; n: number; label: string }) {
  return <div className={`rounded-2xl p-2.5 ring-1 ${tone}`}><div className="text-2xl font-black">{n}</div><div className="text-xs font-bold">{label}</div></div>;
}

/** 點人直接看他的存摺（欠假、可休假核算都在「個人」分頁） */
function Row({ r }: { r: DischargeRow }) {
  const tone = r.days < 0 ? 'bg-red-600 text-white' : r.days <= DISCHARGE_NOTICE_DAYS ? 'bg-red-100 text-red-800' : 'bg-stone-200 text-stone-700';
  return (
    <button type="button" onClick={() => go('wallet', r.personId)} className="tap flex min-h-[52px] w-full items-center gap-2 rounded-xl bg-white px-3 text-left ring-1 ring-stone-200 active:bg-stone-100">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-black text-stone-900">{r.personDisplayName}</span>
        <span className="block text-xs text-stone-600">{r.department}・{r.dischargeDate.replace(/-/g, '/')}</span>
      </span>
      <span className={`shrink-0 rounded-lg px-2 py-1 text-sm font-black ${tone}`}>{r.days < 0 ? `過 ${-r.days} 天` : daysLeftText(r.days)}</span>
      <ChevronRight size={18} className="shrink-0 text-stone-400" />
    </button>
  );
}
