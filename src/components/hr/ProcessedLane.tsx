import { useMemo, useState } from 'react';
import { CalendarCheck2, CheckSquare, FileText, RefreshCw, Send, Square } from 'lucide-react';
import { USE_EMULATOR } from '../../config/firebase';
import { resolveRollcallConnectionMode } from '../../config/runtimeFeatures';
import { personName } from '../../hooks/useLedger';
import type { RollcallLeaveSyncDoc } from '../../services/rollcallSyncContract';
import type { LeaveRequest, Personnel, WeeklyScheduleEntry, YMD } from '../../types/models';
import type { BulkDeleteResult } from '../../services/testOrderCleanup';
import BulkDeleteBar from './BulkDeleteBar';
import ProcessedRequestsView from './ProcessedRequestsView';
import { formatShortIso } from '../../utils/taipeiTime';
import { Badge, Button, Card, Empty, Notice } from '../ui';
import { FilterBar, inPeriod, matchQuery, usePager, type Period } from './ListTools';
import { rejectButtonLabel } from './RejectChooser';
import ScheduleSummaryRow from './ScheduleSummaryRow';

type View = 'REQUESTS' | 'SCHEDULES' | 'SYNC';
type SchedStatus = 'ALL' | 'APPROVED' | 'REJECTED';
type SyncStatus = 'ALL' | 'ACTIVE' | 'CANCELLED';

/**
 * 「已處理」：已核准／已剔退排表與點名簿同步紀錄分兩塊切換；
 * 每塊都有搜尋、時間範圍（預設近 30 天）、狀態快篩，每次只顯示 10 筆。
 */
export default function ProcessedLane({ authors, requests, approvedList, syncDocs, personMap, isCmd, busy, today, onReject, onBulkResult }: {
  authors: ReadonlyMap<string, string>;
  requests: readonly LeaveRequest[];
  onBulkResult: (r: BulkDeleteResult) => void;
  approvedList: readonly WeeklyScheduleEntry[];
  syncDocs: readonly RollcallLeaveSyncDoc[];
  personMap: ReadonlyMap<string, Personnel>;
  isCmd: boolean;
  busy: boolean;
  today: YMD;
  onReject: (e: WeeklyScheduleEntry) => void;
}) {
  const [view, setView] = useState<View>('REQUESTS');
  const [sPicked, setSPicked] = useState<Set<string>>(() => new Set());
  const [q, setQ] = useState('');
  const [period, setPeriod] = useState<Period>('D30');
  const [sSt, setSSt] = useState<SchedStatus>('ALL');
  const [ySt, setYSt] = useState<SyncStatus>('ALL');

  const sched = useMemo(() => approvedList.filter((e) => inPeriod(e.leaveEndDate ?? e.weekStart, period, today)
    && matchQuery(`${e.personDisplayName} ${e.department}`, q)), [approvedList, period, today, q]);
  const schedShown = sched.filter((e) => sSt === 'ALL' || (sSt === 'APPROVED' ? e.status === 'APPROVED' : e.status !== 'APPROVED'));

  const syncSorted = useMemo(() => [...syncDocs].sort((a, b) => b.startAt.localeCompare(a.startAt)), [syncDocs]);
  const sync = useMemo(() => syncSorted.filter((s) => inPeriod(s.endAt.slice(0, 10), period, today)
    && matchQuery(`${personName(personMap.get(s.walletPersonId))} ${s.rollcallPersonId}`, q)), [syncSorted, period, today, q, personMap]);
  const syncShown = sync.filter((s) => ySt === 'ALL' || (ySt === 'CANCELLED' ? s.state === 'CANCELLED' : s.state !== 'CANCELLED'));

  const key = `${view}|${q}|${period}|${sSt}|${ySt}`;
  const sPage = usePager(schedShown, 10, key);
  const yPage = usePager(syncShown, 10, key);
  const disconnected = resolveRollcallConnectionMode({ useEmulator: USE_EMULATOR }) === 'DISCONNECTED';

  const tile = (v: View, icon: React.ReactNode, label: string, n: number) => (
    <button type="button" aria-pressed={view === v} onClick={() => setView(v)} data-testid={`processed-view-${v}`}
      className={`flex min-h-[64px] items-center justify-between gap-2 rounded-2xl px-3 text-left ring-2 ${view === v ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-900 ring-stone-200'}`}>
      <span className="flex items-center gap-2 text-sm font-black">{icon}{label}</span>
      <span className={`rounded-full px-2 text-base font-black ${view === v ? 'bg-white/20' : 'bg-stone-100 text-stone-600'}`}>{n}</span>
    </button>
  );

  return (
    <div className="space-y-3" data-testid="processed-lane">
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2">{tile('REQUESTS', <FileText size={18} />, '全連請假單（含待審、零碎假）', requests.length)}</div>
        {tile('SCHEDULES', <CalendarCheck2 size={18} />, '已核准／剔退排表', approvedList.length)}
        {tile('SYNC', <Send size={18} />, '點名簿同步', syncDocs.length)}
      </div>

      {view === 'REQUESTS' ? (
        <ProcessedRequestsView requests={requests} isCmd={isCmd} today={today} onResult={onBulkResult} />
      ) : view === 'SCHEDULES' ? (
        <Card title={`已核准／已剔退排表（符合 ${schedShown.length} 筆）`}>
          <FilterBar testId="processed-filter" query={q} onQuery={setQ} period={period} onPeriod={setPeriod}
            statuses={[
              { key: 'ALL', label: '全部', count: sched.length },
              { key: 'APPROVED', label: '已核定', count: sched.filter((e) => e.status === 'APPROVED').length },
              { key: 'REJECTED', label: '剔退／作廢', count: sched.filter((e) => e.status !== 'APPROVED').length },
            ] as const} status={sSt} onStatus={setSSt} />
          {schedShown.length === 0 ? <Empty>沒有符合條件的紀錄（可改選「全部」時間）</Empty> : (
            <ul className="mt-2 divide-y divide-stone-100 text-sm">
              {sPage.shown.map((e) => (
                <li key={e.id} className="flex items-start gap-2 py-2.5">
                  {isCmd && (
                    <button type="button" aria-label={`勾選 ${e.personDisplayName}`} aria-pressed={sPicked.has(e.id)}
                      onClick={() => setSPicked((p) => { const n = new Set(p); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n; })}
                      className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ring-1 ${sPicked.has(e.id) ? 'bg-red-600 text-white ring-red-700' : 'bg-white text-stone-400 ring-stone-300'}`}>
                      {sPicked.has(e.id) ? <CheckSquare size={18} /> : <Square size={18} />}
                    </button>
                  )}
                  <div className="min-w-0 flex-1 space-y-1.5">
                  <ScheduleSummaryRow entry={e} author={authors.get(e.id)} />
                  {isCmd && (
                    <Button variant="secondary" className="!min-h-11 !px-2.5 !py-1 !text-xs" disabled={busy} onClick={() => onReject(e)}>
                      {e.status === 'APPROVED' ? <><RefreshCw size={13} />{rejectButtonLabel({ kind: 'S', s: e }, isCmd)}／永久刪除測試單</>
                        : <span className="text-red-700">永久刪除測試單</span>}
                    </Button>
                  )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {sPage.more}
          {isCmd && schedShown.length > 0 && (
            <button type="button" onClick={() => setSPicked((p) => { const all = schedShown.every((e) => p.has(e.id)); const n = new Set(p); schedShown.forEach((e) => (all ? n.delete(e.id) : n.add(e.id))); return n; })}
              className="tap mt-2 inline-flex items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-red-700 ring-1 ring-red-200">
              <CheckSquare size={16} />全選／取消目前篩選的 {schedShown.length} 筆
            </button>
          )}
          {isCmd && <div className="mt-3"><BulkDeleteBar targets={approvedList.filter((e) => sPicked.has(e.id)).map((s) => ({ kind: 'S' as const, s }))}
            onDone={(res) => { setSPicked(new Set()); onBulkResult(res); }} /></div>}
        </Card>
      ) : (
        <Card title={`點名簿同步紀錄（符合 ${syncShown.length} 筆）`} right={disconnected ? <Badge tone="amber">尚未連接點名簿</Badge> : undefined}>
          {disconnected
            ? <Notice tone="amber" title="尚未連接點名簿">目前正式環境尚未接上點名簿系統；核准假單僅更新休假存摺與公開行事曆。</Notice>
            : <Notice tone="blue">只推送已核准且生效的起訖；取消或退回時標示已取消並提醒點名人員人工確認，不覆蓋人工點名。</Notice>}
          <div className="mt-2">
            <FilterBar testId="sync-filter" query={q} onQuery={setQ} period={period} onPeriod={setPeriod}
              statuses={[
                { key: 'ALL', label: '全部', count: sync.length },
                { key: 'ACTIVE', label: '生效中', count: sync.filter((s) => s.state !== 'CANCELLED').length },
                { key: 'CANCELLED', label: '已取消', count: sync.filter((s) => s.state === 'CANCELLED').length },
              ] as const} status={ySt} onStatus={setYSt} />
          </div>
          {syncShown.length === 0 ? <Empty>沒有符合條件的紀錄（可改選「全部」時間）</Empty> : (
            <ul className="mt-2 divide-y divide-stone-100 text-xs">
              {yPage.shown.map((s) => (
                <li key={s.syncId} data-testid={`sync-doc-${s.syncId}`} className="space-y-1 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-bold text-stone-900">{personName(personMap.get(s.walletPersonId))}</span>
                    <Badge tone={s.state === 'ACTIVE' ? 'green' : s.state === 'AMENDED' ? 'amber' : 'red'}>
                      {s.state === 'ACTIVE' ? '生效中' : s.state === 'AMENDED' ? '已更正' : '已取消'}
                    </Badge>
                  </div>
                  <div className="text-stone-600">{formatShortIso(s.startAt)} ～ {formatShortIso(s.endAt)}</div>
                  {s.notice && <div className="font-semibold text-amber-800">提示點名人員：{s.notice}</div>}
                </li>
              ))}
            </ul>
          )}
          {yPage.more}
        </Card>
      )}
    </div>
  );
}
