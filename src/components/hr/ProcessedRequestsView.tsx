import { leaveAmountText } from '../../utils/leaveAmountText';
import { useMemo, useState } from 'react';
import { CheckSquare, Square } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { LeaveRequest, YMD } from '../../types/models';
import type { BulkDeleteResult } from '../../services/testOrderCleanup';
import { formatShortIso } from '../../utils/taipeiTime';
import { REQUEST_STATUS_META } from '../leave/MyLeaveRequestsList';
import { Badge, Card, Empty } from '../ui';
import BulkDeleteBar from './BulkDeleteBar';
import { FilterBar, inPeriod, matchQuery, usePager, type Period } from './ListTools';

type St = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
const groupOf = (r: LeaveRequest): Exclude<St, 'ALL'> => (r.status === 'APPROVED' ? 'APPROVED'
  : r.status === 'REJECTED_BY_HR' ? 'REJECTED' : r.status === 'CANCELLED' ? 'CANCELLED' : 'PENDING');

/** 全連所有人的請假單（含待審、已核准、零碎假、退回、作廢）；連長可勾選後整批永久刪除 */
export default function ProcessedRequestsView({ requests, isCmd, today, onResult }: {
  requests: readonly LeaveRequest[]; isCmd: boolean; today: YMD; onResult: (r: BulkDeleteResult) => void;
}) {
  const [q, setQ] = useState('');
  const [period, setPeriod] = useState<Period>('ALL');
  const [st, setSt] = useState<St>('ALL');
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const sorted = useMemo(() => [...requests].sort((a, b) => b.startAt.localeCompare(a.startAt)), [requests]);
  const filtered = useMemo(() => sorted.filter((r) => inPeriod(r.endDate, period, today)
    && matchQuery(`${r.personDisplayName} ${r.department} ${LEAVE_TYPES[r.leaveType].label}`, q)), [sorted, period, today, q]);
  const shown = filtered.filter((r) => st === 'ALL' || groupOf(r) === st);
  const page = usePager(shown, 10, `${q}|${period}|${st}`);
  const cnt = (g: Exclude<St, 'ALL'>) => filtered.filter((r) => groupOf(r) === g).length;
  const allOn = shown.length > 0 && shown.every((r) => picked.has(r.id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const targets = requests.filter((r) => picked.has(r.id)).map((r) => ({ kind: 'R' as const, r }));

  return (
    <Card title={`全連請假單（符合 ${shown.length} 筆）`}>
      <FilterBar testId="all-req-filter" query={q} onQuery={setQ} period={period} onPeriod={setPeriod}
        statuses={[
          { key: 'ALL', label: '全部', count: filtered.length },
          { key: 'PENDING', label: '待審', count: cnt('PENDING') },
          { key: 'APPROVED', label: '已核准', count: cnt('APPROVED') },
          { key: 'REJECTED', label: '退回', count: cnt('REJECTED') },
          { key: 'CANCELLED', label: '撤回／作廢', count: cnt('CANCELLED') },
        ] as const} status={st} onStatus={setSt} />
      {isCmd && shown.length > 0 && (
        <button type="button" data-testid="all-req-select-all"
          onClick={() => setPicked((p) => { const n = new Set(p); shown.forEach((r) => (allOn ? n.delete(r.id) : n.add(r.id))); return n; })}
          className="tap mt-2 inline-flex items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-red-700 ring-1 ring-red-200">
          {allOn ? <CheckSquare size={16} /> : <Square size={16} />}{allOn ? '取消全選' : `全選目前篩選的 ${shown.length} 筆`}
        </button>
      )}
      {shown.length === 0 ? <Empty>沒有符合條件的請假單</Empty> : (
        <ul className="mt-2 divide-y divide-stone-100 text-xs">
          {page.shown.map((r) => (
            <li key={r.id} className="flex items-start gap-2 py-2.5" data-testid={`all-req-${r.id}`}>
              {isCmd && (
                <button type="button" aria-label={`勾選 ${r.personDisplayName}`} aria-pressed={picked.has(r.id)} onClick={() => toggle(r.id)}
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ring-1 ${picked.has(r.id) ? 'bg-red-600 text-white ring-red-700' : 'bg-white text-stone-400 ring-stone-300'}`}>
                  {picked.has(r.id) ? <CheckSquare size={18} /> : <Square size={18} />}
                </button>
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-black text-stone-900">
                    {r.personDisplayName}｜{LEAVE_TYPES[r.leaveType].label}{leaveAmountText(r.days, r.fractionalHours) && `・${leaveAmountText(r.days, r.fractionalHours)}`}
                  </span>
                  <Badge tone={REQUEST_STATUS_META[r.status].tone}>{REQUEST_STATUS_META[r.status].label}</Badge>
                </div>
                <div className="text-stone-600">{formatShortIso(r.startAt)} ～ {formatShortIso(r.endAt)}{r.reason ? `・${r.reason}` : ''}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {page.more}
      {isCmd && <div className="mt-3"><BulkDeleteBar targets={targets} onDone={(res) => { setPicked(new Set()); onResult(res); }} /></div>}
    </Card>
  );
}
