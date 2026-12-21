import { useState } from 'react';
import { ArrowRightLeft, CheckCheck, Undo2 } from 'lucide-react';
import { db } from '../../config/firebase';
import { decideAdvanceOffset, useAdvanceOffsets } from '../../services/advanceOffsetService';
import { offsetSummary, offsetTotal } from '../../utils/advanceOffsetEngine';
import { Card, Notice } from '../ui';

/** 簽核：預假折抵待核定（連長或代理複審管理者核定；其他幹部只看） */
export default function AdvanceOffsetReviewCard({ actorUid, canDecide }: { actorUid: string; canDecide: boolean }) {
  const pending = useAdvanceOffsets().filter((o) => o.status === 'PENDING');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  if (pending.length === 0) return null;
  const run = async (f: () => Promise<void>, ok: string) => {
    setBusy(true);
    try { await f(); setMsg({ tone: 'green', text: ok }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Card title={<span className="flex items-center gap-1.5"><ArrowRightLeft size={18} />預假折抵待核定（{pending.length} 筆）</span>}>
      <p className="mb-2 text-xs font-semibold text-stone-500">核定後：所選慰／補／榮扣掉，欠的預假同額減少。只能用慰假、補假、榮譽假折抵。</p>
      <ul className="divide-y divide-stone-100" data-testid="offset-review-list">
        {pending.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <div className="text-base font-black text-stone-900">{o.personDisplayName}・{o.year} 年</div>
              <div className="text-sm font-bold text-stone-700">{offsetSummary(o)} ➔ 還預假 <b className="text-orange-700">{offsetTotal(o)} 日</b></div>
            </div>
            {canDecide ? (
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => run(() => decideAdvanceOffset(db, o, actorUid, 'APPROVED'), `已核定 ${o.personDisplayName} 折抵預假 ${offsetTotal(o)} 日`)}
                  className="tap flex h-11 items-center gap-1 rounded-xl bg-brand-700 px-3 text-sm font-bold text-white disabled:opacity-50"><CheckCheck size={16} />核定</button>
                <button type="button" disabled={busy} onClick={() => {
                  const why = window.prompt('退回原因（會通知本人）');
                  if (why !== null) void run(() => decideAdvanceOffset(db, o, actorUid, 'REJECTED', why), `已退回 ${o.personDisplayName}`);
                }} className="tap flex h-11 items-center gap-1 rounded-xl bg-white px-3 text-sm font-bold text-rose-700 ring-1 ring-rose-200 disabled:opacity-50"><Undo2 size={16} />退回</button>
              </div>
            ) : <span className="text-xs font-bold text-stone-500">等連長核定</span>}
          </li>
        ))}
      </ul>
      {msg && <div className="mt-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
    </Card>
  );
}
