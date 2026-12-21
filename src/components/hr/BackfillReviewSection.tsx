import { useMemo, useState } from 'react';
import { CheckCheck, ClipboardPen, Undo2, XCircle } from 'lucide-react';
import { db } from '../../config/firebase';
import {
  approveHistoryProposal, cancelHistoryProposal, describeEntry, rejectHistoryProposal, type HistoryProposal,
} from '../../services/historyProposalService';
import type { AccountRole } from '../../types/models';
import { Badge, Button, Card, Empty, Field, Sheet, TextArea } from '../ui';
import { todayTaipei } from '../../utils/taipeiTime';
import { FilterBar, inPeriod, matchQuery, usePager, type Period } from './ListTools';

export interface BackfillReviewSectionProps {
  proposals: readonly HistoryProposal[];
  actor: { uid: string; role: AccountRole };
  busy: boolean;
  run: (fn: () => Promise<string>) => void;
}

const ms = (p: HistoryProposal) => ((p as unknown as { createdAt?: { toMillis?: () => number } }).createdAt?.toMillis?.() ?? 0);
const STATUS: Record<HistoryProposal['status'], { label: string; tone: 'green' | 'red' | 'stone' | 'amber' }> = {
  PENDING: { label: '待連長核定', tone: 'amber' }, APPROVED: { label: '已核定入帳', tone: 'green' },
  REJECTED: { label: '已退回', tone: 'red' }, CANCELLED: { label: '已撤回', tone: 'stone' },
};

/** 補登已休假送審單：假參／管理者送出，連長核定後才寫進存摺 */
export default function BackfillReviewSection({ proposals, actor, busy, run }: BackfillReviewSectionProps) {
  const isCmd = actor.role === 'commander';
  const [rejectP, setRejectP] = useState<HistoryProposal | null>(null);
  const [reason, setReason] = useState('');
  const [q, setQ] = useState('');
  const [period, setPeriod] = useState<Period>('D30');
  const today = todayTaipei();
  const pending = useMemo(() => proposals.filter((p) => p.status === 'PENDING').sort((a, b) => ms(a) - ms(b)), [proposals]);
  const done = useMemo(() => proposals.filter((p) => p.status !== 'PENDING' && matchQuery(p.personDisplayName, q)
    && inPeriod(ms(p) ? todayTaipei(new Date(ms(p))) : null, period, today)).sort((a, b) => ms(b) - ms(a)), [proposals, q, period, today]);
  const pager = usePager(done, 10, `${q}|${period}`);

  const approveAll = () => run(async () => {
    for (const p of pending) await approveHistoryProposal(db, p, actor.uid);
    return `已整批核定 ${pending.length} 張補登送審單，已休日數已寫入各員存摺`;
  });

  const item = (p: HistoryProposal, withActions: boolean) => (
    <li key={p.id} data-testid={`backfill-proposal-${p.id}`} className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="font-black text-stone-900">{p.personDisplayName}</span>
        <Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge>
      </div>
      <ul className="space-y-0.5 text-xs text-stone-700">
        {p.sets.map((e) => <li key={e.id}>・{describeEntry(e)}</li>)}
        {p.deletes.length > 0 && <li className="text-red-700">・刪除 {p.deletes.length} 筆舊補登紀錄</li>}
      </ul>
      {p.note && <div className="text-xs text-stone-500">說明：{p.note}</div>}
      {p.rejectReason && <div className="text-xs font-semibold text-red-700">退回原因：{p.rejectReason}</div>}
      {withActions && (
        <div className="flex flex-wrap gap-2">
          {isCmd && (
            <Button disabled={busy} onClick={() => run(async () => { await approveHistoryProposal(db, p, actor.uid); return `已核定：${p.personDisplayName} 補登已寫入存摺`; })}>
              <CheckCheck size={16} />核定入帳
            </Button>
          )}
          {isCmd && <Button variant="danger" disabled={busy} onClick={() => { setRejectP(p); setReason(''); }}><XCircle size={16} />退回</Button>}
          {!isCmd && p.createdBy === actor.uid && (
            <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await cancelHistoryProposal(db, p); return `已撤回 ${p.personDisplayName} 的補登送審`; })}>
              <Undo2 size={16} />撤回
            </Button>
          )}
        </div>
      )}
    </li>
  );

  return (
    <div className="space-y-3" data-testid="backfill-review-section">
      <Card title={`補登已休假・待連長核定（${pending.length} 張）`}
        right={isCmd && pending.length > 1 && <Button disabled={busy} onClick={approveAll}><CheckCheck size={16} />整批核定</Button>}>
        <div className="mb-2 flex items-start gap-1.5 rounded-lg bg-stone-50 p-2 text-xs text-stone-600">
          <ClipboardPen size={14} className="mt-0.5 shrink-0" />
          假參在「人事 → 期初假數」（或名冊點人 → 填假數）送出，連長核定後才算進存摺的已休日數；退回的單假參可重新送。
        </div>
        {pending.length === 0 ? <Empty>目前沒有待核定的補登</Empty> : <ul className="divide-y divide-stone-100">{pending.map((p) => item(p, true))}</ul>}
      </Card>
      <Card title="已處理的補登">
        <FilterBar query={q} onQuery={setQ} period={period} onPeriod={setPeriod} />
        {pager.shown.length === 0 ? <Empty>沒有紀錄</Empty> : <ul className="divide-y divide-stone-100">{pager.shown.map((p) => item(p, false))}</ul>}
        {pager.more}
      </Card>
      <Sheet open={rejectP !== null} title={rejectP ? `退回補登：${rejectP.personDisplayName}` : ''} onClose={() => setRejectP(null)}>
        {rejectP && (
          <div className="space-y-3">
            <Field label="退回原因（假參會看到）"><TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} /></Field>
            <Button variant="danger" disabled={busy || reason.trim().length < 2}
              onClick={() => { const p = rejectP; setRejectP(null); run(async () => { await rejectHistoryProposal(db, p, actor.uid, reason); return `已退回 ${p.personDisplayName} 的補登`; }); }}>
              <XCircle size={16} />確認退回
            </Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
