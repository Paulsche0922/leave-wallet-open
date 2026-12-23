import { useState, type ReactNode } from 'react';
import { Check, CheckCheck, Clock3, XCircle, Zap } from 'lucide-react';
import { db } from '../../config/firebase';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { reviewFragments, type FragmentContext } from '../../services/fragmentReviewService';
import type { LeaveRequest, WeeklyScheduleEntry } from '../../types/models';
import { fragmentKey, fragmentProjects } from '../../utils/fragmentProjects';
import { checkOwnTimeOverlap } from '../../utils/overlapAndDeputyChecker';
import { dowLabel } from '../../utils/taipeiTime';
import MiniBtn from './MiniBtn';
import SmsNoteEditor from './SmsNoteEditor'; import TaskConflictNote from './TaskConflictNote';
import { smsNoteId, useSmsNotes } from '../../services/smsNoteService';

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
import { Badge, Button, Input } from '../ui';

interface Props {
  requests: readonly LeaveRequest[];
  schedules: readonly WeeklyScheduleEntry[];
  contextFor: (id: string) => FragmentContext;
  issueFor: (r: LeaveRequest) => string | undefined;
  busy: boolean;
  run: (fn: () => Promise<string>) => void;
  date?: string;
  exception?: (r: LeaveRequest) => ReactNode;
  /** 只顯示符合條件的組（以該組第一張單判斷） */
  only?: (r: LeaveRequest) => boolean;
}

export default function FragmentProjects(props: Props) {
  return fragmentProjects(props.requests).map(({ personId, groups }) => {
    const visible = groups.filter(rows => (!props.date || rows.some(r => r.startDate === props.date)) && (!props.only || props.only(rows[0])));
    if (!visible.length) return null;
    const first = visible[0][0];
    return (
      <section key={personId} className="my-3 overflow-hidden rounded-2xl border border-sky-200 bg-white text-sm" data-testid={'fragment-person-' + personId}>
        <header className="flex flex-wrap items-center justify-between gap-1 bg-sky-50 px-3 py-2 text-sky-950">
          <div><b className="text-base">{first.personDisplayName}</b>・{first.department}</div>
          <span className="flex items-center gap-1 font-bold"><Clock3 size={16} />零碎假 · {visible.length} 組</span>
        </header>
        {visible.map(rows => <FragmentGroup key={fragmentKey(rows[0])} {...props} rows={rows} />)}
      </section>
    );
  });
}

function FragmentGroup({ rows, contextFor, requests, schedules, issueFor, busy, run, date, exception }: Props & { rows: LeaveRequest[] }) {
  const [rejecting, setRejecting] = useState<LeaveRequest[] | null>(null);
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const first = rows[0];
  const ctx = contextFor(first.personId);
  const isCmd = ctx.actor.role === 'commander';
  const initial = first.status === 'PENDING_HR';
  const canApprove = isCmd || (!initial && ctx.actor.role === 'manager' && ctx.commanderDelegating);
  const issueOf = (r: LeaveRequest) => {
    const opts = { personId: r.personId, excludeRequestId: r.id, allRequests: requests, allRecords: ctx.records };
    const errors = [
      ...checkOwnTimeOverlap({ ...opts, startAt: r.startAt, endAt: r.endAt, startDate: r.startDate, endDate: r.endDate, allSchedules: schedules }),
      issueFor(r),
      !r.reason.trim() && '缺少事由',
    ].filter(Boolean);
    return errors.length ? errors.join('、') : null;
  };
  const ok = rows.filter((r) => !issueOf(r));
  const act = (list: LeaveRequest[], kind: 'approve' | 'pass') => run(() => reviewFragments(db, list, ctx, kind, '', override));
  const approveKind: 'approve' | 'pass' = initial ? 'pass' : 'approve';
  const showApprove = initial || canApprove;
  const smsNotes = useSmsNotes(canApprove);
  return (
    <div className="space-y-2 border-t border-sky-100 p-3" data-testid={'frag-group-' + first.id}>
      <div className="flex items-start justify-between gap-2" data-testid={'frag-case-' + first.id}>
        <div className="text-lg font-black leading-tight text-stone-900">{LEAVE_TYPES[first.leaveType].label}・{rows.length > 1 ? `${rows.length} 天 × ` : ''}{first.fractionalHours} 小時</div>
        <Badge tone={initial ? 'amber' : 'violet'}>{initial ? '待假參初審' : '待連長複審'}</Badge>
      </div>
      <div className="text-base font-black leading-snug text-brand-800">
        {rows.map((r) => `${md(r.startDate)}（${dowLabel(r.startDate)}）`).join('、')} {first.startAt.slice(11, 16)}～{first.endAt.slice(11, 16)}<span className="ml-1.5 text-sm text-sky-700">會回營</span>
      </div>
      <div className="border-l-4 border-amber-400 pl-2.5 text-xl font-black leading-snug text-stone-900 break-words">{first.reason || '未填事由'}</div>
      {first.dutyDeputyDisplayName && <div className="text-xs font-bold text-stone-500">代理人：{first.dutyDeputyDisplayName}</div>}
      <TaskConflictNote ranges={rows} extra={rows.flatMap((r) => { const i = issueOf(r); return i ? [{ text: `${md(r.startDate)} ${i}（請退回補正）` }] : []; })} />
      {date && rows.length > 1 && <p className="text-xs font-bold text-amber-800">以下包含其他日期，可整批或逐日處理</p>}
      {isCmd && first.leaveType === 'PERSONAL' && <label className="flex min-h-11 items-center gap-2 text-xs font-bold">
        <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />核准時將事假改扣預假
      </label>}
      {rejecting ? (
        <div className="space-y-2 rounded-xl bg-red-50 p-2.5 ring-1 ring-red-200">
          <div className="text-sm font-black text-red-900">退回補正 {rejecting.length} 筆：{rejecting.map((r) => md(r.startDate)).join('、')}</div>
          <Input aria-label="退回理由" placeholder="請填寫退回理由（使用者會看到）" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setRejecting(null)}>取消</Button>
            <Button variant="danger" disabled={busy || reason.trim().length < 2}
              onClick={() => run(async () => { const res = await reviewFragments(db, rejecting, ctx, 'reject', reason); setRejecting(null); setReason(''); return res; })}>確定退回</Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-1.5 [&>button]:min-h-[52px] [&>button]:flex-1 [&>button]:!whitespace-normal [&>button]:!px-2 [&>button]:text-base [&_svg]:shrink-0">
          {showApprove && (
            <Button variant={initial ? 'secondary' : undefined} disabled={busy || !ok.length} data-testid={'frag-batch-approve-' + first.id} onClick={() => act(ok, approveKind)}>
              {approveKind === 'pass' ? <Check size={18} /> : <CheckCheck size={18} />}{approveKind === 'pass' ? '送連長' : '准假'}{rows.length > 1 ? `（${ok.length}）` : ''}
            </Button>
          )}
          {isCmd && initial && (
            <Button disabled={busy || !ok.length} data-testid={'frag-direct-' + first.id} onClick={() => act(ok, 'approve')}><Zap size={18} />直批{rows.length > 1 ? `（${ok.length}）` : ''}</Button>
          )}
          <Button variant="danger" disabled={busy} data-testid={'frag-batch-reject-' + first.id} onClick={() => setRejecting(rows)}>
            <XCircle size={18} />退回
          </Button>
        </div>
      )}
      <details>
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold text-stone-600">{rows.length > 1 ? '逐天處理、' : ''}簡訊事由{isCmd && exception ? '、作廢' : ''}</summary>
      <ul className="divide-y divide-stone-100 rounded-xl ring-1 ring-stone-200">
        {rows.map((r) => {
          const issue = issueOf(r);
          return (
            <li key={r.id} className="space-y-1 px-2.5 py-2" data-testid={'frag-item-' + r.id}>
              <div className="text-base font-black text-stone-900">{md(r.startDate)}（{dowLabel(r.startDate)}）<span className="ml-1.5 text-xs font-bold text-stone-500">{r.startAt.slice(11, 16)}～{r.endAt.slice(11, 16)}・{r.fractionalHours}h</span></div>
              {issue && <div className="text-xs font-bold text-red-700">⚠️ {issue}（請退回補正）</div>}
              {rows.length > 1 && <div className="flex gap-1.5 [&>button]:flex-1 [&>button]:justify-center">
                {showApprove && <MiniBtn tone="ok" disabled={busy || !!issue} onClick={() => act([r], approveKind)}>{approveKind === 'pass' ? <Check size={15} /> : <CheckCheck size={15} />}{approveKind === 'pass' ? '通過' : '核定'}</MiniBtn>}
                <MiniBtn tone="bad" disabled={busy} onClick={() => setRejecting([r])}><XCircle size={15} />退回</MiniBtn>
                {isCmd && initial && <MiniBtn tone="zap" disabled={busy || !!issue} onClick={() => act([r], 'approve')}><Zap size={15} />直批</MiniBtn>}
              </div>}
              {canApprove && <SmsNoteEditor key={smsNotes.get(smsNoteId(r.id)) ?? ''} leaveRequestId={r.id} personId={r.personId} actorUid={ctx.actor.uid} current={smsNotes.get(smsNoteId(r.id))} />}
            </li>
          );
        })}
      </ul>
        {isCmd && exception && rows.map(r => <div className="my-2 text-sm" key={r.id}>{r.startDate}{exception(r)}</div>)}
      </details>
    </div>
  );
}
