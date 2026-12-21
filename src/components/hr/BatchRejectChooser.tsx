import { useState } from 'react';
import { auth, db } from '../../config/firebase';
import type { WeeklyScheduleEntry } from '../../types/models';
import { rejectWeeklySchedule, scheduleSyncId } from '../../services/leaveApprovalService';
import { returnScheduleToHr, voidSchedule, type OverrideCtx } from '../../services/commanderOverrideService';
import { Trash2 } from 'lucide-react';
import { deleteTestOrders } from '../../services/testOrderCleanup';
import { Button, Field, TextArea } from '../ui';
import { availableWays, WAYS, type Way } from './RejectChooser';

/** 整批退回：同一個理由一次退回整批（每人仍各自退回、各自留紀錄）；只列整批都能用的退回方式 */
export default function BatchRejectChooser({ entries, isCmd, ctxFor, onDone, onCancel }: {
  entries: readonly WeeklyScheduleEntry[];
  isCmd: boolean;
  ctxFor: (e: WeeklyScheduleEntry) => OverrideCtx;
  onDone: (text: string, failed: number) => void;
  onCancel: () => void;
}) {
  const all = entries.map((s) => availableWays({ kind: 'S', s }, isCmd));
  const ways = (['HR', 'USER', 'VOID'] as Way[]).filter((w) => all.every((ws) => ws.includes(w)));
  const [way, setWay] = useState<Way | 'DEL' | undefined>(ways[0] ?? (isCmd ? 'DEL' : undefined));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (way === 'DEL') {
    const del = async () => {
      setBusy(true); setErr(null);
      const r = await deleteTestOrders(db, entries.map((s) => ({ kind: 'S' as const, s })), undefined, auth.currentUser?.uid);
      setBusy(false);
      if (r.failed.length) setErr(`有 ${r.failed.length} 人沒刪：${r.failed.map((f) => `${f.name}（${f.reason}）`).join('、')}`);
      onDone(`已永久刪除 ${r.ok} 人${r.failed.length ? `，${r.failed.length} 人沒刪（原因見上方）` : ''}`, r.failed.length);
    };
    return (
      <div className="space-y-2.5" data-testid="batch-delete-chooser">
        <div className="rounded-xl bg-stone-50 p-2.5 text-sm font-bold text-stone-800 ring-1 ring-stone-200">
          刪除 {entries.length} 人：{entries.map((e) => e.personDisplayName).join('、')}
        </div>
        <div className="rounded-xl bg-red-50 p-3 text-sm font-bold leading-relaxed text-red-900 ring-2 ring-red-300">
          ⚠️ 永久刪除：這 {entries.length} 張單連同行事曆、點名簿同步、已扣的假一起刪掉，<b>不留明細紀錄、無法復原</b>（會跳通知告知本人單據已刪除）。只用在打錯或測試的單。
        </div>
        {err && <div className="text-xs font-bold text-red-700">{err}</div>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => (ways[0] ? setWay(ways[0]) : onCancel())} disabled={busy}>{ways[0] ? '改用退回' : '取消'}</Button>
          <Button variant="danger" data-testid="confirm-batch-delete" disabled={busy} onClick={del}>
            <Trash2 size={16} />{busy ? '刪除中…' : `確定永久刪除 ${entries.length} 人`}
          </Button>
        </div>
      </div>
    );
  }

  if (!way) return <div className="space-y-2 text-sm font-bold text-amber-800">這一批的單據退回方式不一樣（有的要退回使用者、有的要退回假參），請逐人按「退回」。<Button variant="secondary" className="w-full" onClick={onCancel}>知道了</Button></div>;

  const submit = async () => {
    setBusy(true); setErr(null);
    let ok = 0; const failed: string[] = [];
    for (const s of entries) {
      const ctx = ctxFor(s);
      try {
        if (way === 'VOID') await voidSchedule(db, ctx, s, reason);
        else if (way === 'HR') await returnScheduleToHr(db, ctx, s, reason);
        else await rejectWeeklySchedule(db, { entry: s, reason, actorUid: ctx.actorUid, person: ctx.person, existingRecords: ctx.existingRecords, existingSync: ctx.syncFor(scheduleSyncId(s.id)) });
        ok++;
      } catch (e) { failed.push(`${s.personDisplayName}（${(e as Error).message}）`); }
    }
    setBusy(false);
    if (failed.length) setErr(`有 ${failed.length} 人沒退成：${failed.join('、')}`);
    onDone(`整批${WAYS[way].title.replace(/（.*）/, '')}：${ok} 人${failed.length ? `，${failed.length} 人失敗` : ''}`, failed.length);
  };

  return (
    <div className="space-y-2.5" data-testid="batch-reject-chooser">
      <div className="rounded-xl bg-stone-50 p-2.5 text-sm font-bold text-stone-800 ring-1 ring-stone-200">
        退回 {entries.length} 人：{entries.map((e) => e.personDisplayName).join('、')}
      </div>
      <div className="grid grid-cols-1 gap-1.5" role="radiogroup" aria-label="整批退回方式">
        {ways.map((w) => {
          const m = WAYS[w]; const Icon = m.icon; const on = w === way;
          return (
            <button key={w} type="button" role="radio" aria-checked={on} onClick={() => setWay(w)}
              className={`flex min-h-[56px] items-start gap-2 rounded-xl p-2.5 text-left ring-2 ${on ? m.tone : 'bg-white text-stone-800 ring-stone-200'}`}>
              <Icon size={20} className="mt-0.5 shrink-0" />
              <span><span className="block text-sm font-black">{m.title}</span><span className="block text-xs leading-snug opacity-80">{m.desc}</span></span>
            </button>
          );
        })}
        {isCmd && (
          <button type="button" role="radio" aria-checked={false} data-testid="batch-way-delete" onClick={() => setWay('DEL')}
            className="flex min-h-[56px] items-start gap-2 rounded-xl bg-white p-2.5 text-left text-red-800 ring-2 ring-red-200">
            <Trash2 size={20} className="mt-0.5 shrink-0" />
            <span><span className="block text-sm font-black">永久刪除（打錯／測試單）</span><span className="block text-xs leading-snug opacity-80">單據、行事曆、點名同步、扣假一起刪除，無法復原（會通知本人）</span></span>
          </button>
        )}
      </div>
      <Field label={way === 'HR' ? '退回原因（假參會看到）' : '事由（使用者會看到，必填）'}>
        <TextArea aria-label="整批退回事由" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={WAYS[way].placeholder} />
      </Field>
      {err && <div className="text-xs font-bold text-red-700">{err}</div>}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>取消</Button>
        <Button variant="danger" data-testid="confirm-batch-reject" disabled={busy || reason.trim().length < 2} onClick={submit}>
          {busy ? '退回中…' : `確定退回 ${entries.length} 人`}
        </Button>
      </div>
    </div>
  );
}
