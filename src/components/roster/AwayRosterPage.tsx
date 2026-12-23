import { useMemo, useState } from 'react';
import { Check, ClipboardCopy } from 'lucide-react';
import type { PageProps } from '../../App';
import { usePublicAway, usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import { useAllHistory, useAllSchedules } from '../../hooks/useLedger';
import { useAllLeaveRequests } from '../../hooks/usePhase3Data';
import { useOfficialReasons } from '../../hooks/useOfficialReasons';
import { useEarlyReleases } from '../../services/earlyReleaseService';
import { activeDutyRole } from '../../utils/rbacGuard';
import { amountText, AWAY_LABEL, buildAwayEntries, buildAwayRoster, formatAwaySms, isRange, placeAndReason, rangeText, type AwayKind, type AwayRow } from '../../utils/awayRoster';
import { addDaysYmd, daysInMonth, startOfWeekMonday, todayTaipei } from '../../utils/taipeiTime';
import { Button, Card, Empty, Field, Input, Notice } from '../ui';

const DONE_KEY = 'lw_away_done';
const loadDone = (): string[] => { try { return JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]') as string[]; } catch { return []; } };
/** 日期或天數改過就視為新的一筆，記號自動取消 */
const doneId = (kind: AwayKind, r: AwayRow) => `${kind}|${r.personId}|${r.lines.map((l) => `${l.id}:${l.dates}:${l.clock}:${amountText(l)}`).join('|')}`;
const REQ_WAIT = ['PENDING_HR', 'PENDING_COMMANDER', 'AWAITING_BATTALION'];
const SCH_WAIT = ['AWAITING_REPORT', 'PENDING_HR', 'PENDING_COMMANDER'];

/** 休假、洽公名冊：一段期間誰休假、誰洽公、休幾天。所有人都能看；假別與事由只有幹部看得到（值星另可看洽公事由） */
export default function AwayRosterPage({ session }: PageProps) {
  const staff = ['commander', 'manager', 'sub_manager', 'hr'].includes(session.account!.role);
  const today = todayTaipei();
  const monday = startOfWeekMonday(today);
  const month = today.slice(0, 8);
  const presets: [string, string, string][] = [
    ['上週', addDaysYmd(monday, -7), addDaysYmd(monday, -1)], ['本週', monday, addDaysYmd(monday, 6)], ['下週', addDaysYmd(monday, 7), addDaysYmd(monday, 13)],
    ['本月', `${month}01`, `${month}${daysInMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)))}`],
  ];
  const [kind, setKind] = useState<AwayKind>('LEAVE');
  const [from, setFrom] = useState(monday);
  const [to, setTo] = useState(addDaysYmd(monday, 6));
  const [done, setDone] = useState(loadDone);
  const [copied, setCopied] = useState(false);

  const roster = usePublicRoster(true);
  const schedules = useAllSchedules(staff, false);
  const requests = useAllLeaveRequests(staff);
  const history = useAllHistory(staff);
  const pub = usePublicAway(!staff);
  const releases = useEarlyReleases();
  // 值星看公開名冊，另外補上洽公事由
  const onDuty = !staff && activeDutyRole(session.account!.uid, session.duty) !== null;
  const dutyReasons = useOfficialReasons(false, onDuty);
  const sources = staff ? [roster, schedules, requests, history] : [roster, pub];
  const loading = sources.some((s) => s.loading);
  const failed = sources.some((s) => s.error);
  const ok = isRange(from, to);

  const lists = useMemo(() => {
    const entries = staff ? buildAwayEntries(schedules.data, requests.data, history.data)
      : pub.data.map((e) => ({ ...e, leaveTypes: '', reason: dutyReasons.get(e.id) ?? '' }));
    const of = (k: AwayKind) => (ok ? buildAwayRoster(entries, roster.data, k, from, to) : []);
    return { LEAVE: of('LEAVE'), OFFICIAL: of('OFFICIAL') };
    // releases：全連提早放假會改離營時間，變動時要重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staff, schedules.data, requests.data, history.data, pub.data, dutyReasons, roster.data, from, to, ok, releases]);
  const rows = lists[kind];
  const label = AWAY_LABEL[kind];
  const isDone = (r: AwayRow) => staff && done.includes(doneId(kind, r));
  const doneCount = rows.filter(isDone).length;
  const saveDone = (next: string[]) => {
    const kept = next.slice(-500);
    setDone(kept);
    try { localStorage.setItem(DONE_KEY, JSON.stringify(kept)); } catch { /* 無痕模式不能存，關掉就清空 */ }
  };
  const toggle = (r: AwayRow) => { const id = doneId(kind, r); saveDone(done.includes(id) ? done.filter((x) => x !== id) : [...done, id]); };
  const clearDone = () => { const ids = new Set(rows.map((r) => doneId(kind, r))); saveDone(done.filter((x) => !ids.has(x))); };
  const waiting = !staff || !ok ? 0
    : requests.data.filter((r) => REQ_WAIT.includes(r.status) && r.leaveType !== 'NIGHT_PASS' && r.leaveType !== 'NIGHT_STAY'
        && (r.leaveType === 'OFFICIAL') === (kind === 'OFFICIAL') && r.startDate <= to && r.endDate >= from).length
      + (kind === 'OFFICIAL' ? 0 : schedules.data.filter((s) => s.mode === 'LEAVE' && SCH_WAIT.includes(s.status)
        && s.leaveStartDate && s.leaveEndDate && s.leaveStartDate <= to && s.leaveEndDate >= from).length);

  const copy = async () => {
    const text = formatAwaySms(rows, kind, from, to);
    try { await navigator.clipboard.writeText(text); } catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    setCopied(true); window.setTimeout(() => setCopied(false), 2500);
  };

  const rowBody = (r: AwayRow, checked: boolean) => (
    <>
      <span className="w-[5.5rem] shrink-0">
        <span className="block text-xl font-black leading-tight text-stone-900">{r.name}</span>
        <span className="block text-sm font-semibold text-stone-700">{r.rank}</span>
      </span>
      <span className="min-w-0 flex-1 space-y-1">
        {r.lines.map((l) => (
          <span key={l.id} className="block">
            <span className="block text-base font-bold leading-snug text-stone-900">{l.dates}{r.lines.length > 1 && `，${amountText(l)}`}</span>
            {l.clock && <span className="block text-sm text-stone-700">{l.clock}</span>}
            {l.leaveTypes && <span className="block text-sm text-stone-700">{l.leaveTypes}</span>}
            {placeAndReason(l.reason).map((x) => <span key={x} className="block break-words text-sm text-stone-700">{x}</span>)}
          </span>
        ))}
      </span>
      <span className="shrink-0 text-right">
        <span className="block whitespace-nowrap text-xl font-black text-brand-800">{amountText(r)}</span>
        {checked && <span className="inline-flex items-center gap-0.5 text-sm font-bold text-emerald-800"><Check size={15} />打好了</span>}
      </span>
    </>
  );

  return (
    <div className="space-y-3" data-testid="away-roster">
      <Card>
        <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="名冊種類">
          {(['LEAVE', 'OFFICIAL'] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} data-testid={`away-tab-${k}`}
              className={`min-h-[56px] rounded-2xl text-lg font-black ring-1 ${kind === k ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-800 ring-stone-300'}`}>
              {AWAY_LABEL[k]}{loading ? '' : ` ${lists[k].length} 人`}
            </button>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-4 gap-2">
          {presets.map(([l, a, b]) => (
            <button key={l} type="button" aria-pressed={from === a && to === b} onClick={() => { setFrom(a); setTo(b); }}
              className={`min-h-[44px] rounded-xl text-base font-bold ring-1 ${from === a && to === b ? 'bg-sky-800 text-white ring-sky-900' : 'bg-white text-stone-800 ring-stone-300'}`}>{l}</button>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Field label="從哪天"><Input type="date" aria-label="從哪天" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
          <Field label="到哪天"><Input type="date" aria-label="到哪天" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
        </div>
      </Card>

      {!ok && <Notice tone="red">「到哪天」不能早於「從哪天」。</Notice>}
      {failed && <Notice tone="red">有資料沒讀到，名冊可能不完整，請重新整理再看。</Notice>}
      {!loading && waiting > 0 && <Notice>另有 {waiting} 筆還沒核定，沒有列在名冊裡。</Notice>}
      {loading ? <Card>讀取名冊中…</Card> : ok && (
        <>
          <section className="overflow-hidden rounded-2xl bg-white ring-1 ring-stone-300" data-testid="away-report">
            <header className="flex items-end justify-between gap-2 border-b-2 border-stone-800 px-3 py-3">
              <div><h2 className="text-xl font-black text-stone-900">{label}名冊</h2><p className="text-sm font-semibold text-stone-700">{rangeText(from, to)}</p></div>
              <p className="shrink-0 text-lg font-black text-stone-900">共 {rows.length} 人</p>
            </header>
            {rows.length === 0 ? <Empty>這段期間沒有人{label}</Empty> : (
              <ul>
                {rows.map((r, i) => {
                  const checked = isDone(r);
                  const cls = `flex w-full items-start gap-2 px-3 py-2.5 text-left ${checked ? 'bg-emerald-50' : ''}`;
                  return (
                    <li key={r.personId} className="border-b border-stone-200 last:border-0" data-testid={`away-row-${r.personId}`}>
                      {r.department !== rows[i - 1]?.department && <h3 className="bg-stone-100 px-3 py-1 text-sm font-black text-stone-800">{r.department}</h3>}
                      {staff ? <button type="button" aria-pressed={checked} onClick={() => toggle(r)} className={cls}>{rowBody(r, checked)}</button> : <div className={cls}>{rowBody(r, false)}</div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {staff && rows.length > 0 && (
            <div className="flex items-center justify-between gap-2 px-1 text-sm font-semibold text-stone-700">
              <span>打完一個人就點一下做記號，已打 {doneCount}／{rows.length} 人</span>
              {doneCount > 0 && <Button variant="secondary" onClick={clearDone}>清除記號</Button>}
            </div>
          )}
          <Button className="w-full py-3 text-base" onClick={copy} disabled={failed} data-testid="away-copy">
            {copied ? <><Check size={18} />已複製</> : <><ClipboardCopy size={18} />複製{label}名冊簡訊（{rows.length} 人）</>}
          </Button>
        </>
      )}
    </div>
  );
}
