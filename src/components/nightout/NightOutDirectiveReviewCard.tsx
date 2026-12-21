import { useState } from 'react';
import { Check, Undo2, UserCheck } from 'lucide-react';
import { db } from '../../config/firebase';
import { decideNightOutDirectives, useUpcomingPendingDirectives, type NightOutDirective } from '../../services/nightOutDirectiveService';
import type { YMD } from '../../types/models';
import { Badge, Button, Card, Notice } from '../ui';

/** 連長／假參：假參、值星提出的「指定只能外散／解除指定」待連長核定卡片 */
export default function NightOutDirectiveReviewCard({ today, actorUid, readOnly = false }: {
  today: YMD; actorUid: string; readOnly?: boolean;
}) {
  const list = useUpcomingPendingDirectives(today, true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  if (list.length === 0) return null;

  const decide = async (items: readonly NightOutDirective[], approve: boolean) => {
    setBusy(true); setMsg(null);
    try {
      await decideNightOutDirectives(db, { items, approve, actorUid });
      setMsg({ tone: 'green', text: approve ? `已核定 ${items.length} 件指定外散申請（已通知本人、假參、值星）` : `已退回 ${items.length} 件指定外散申請（已通知本人、假參、值星）` });
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };

  return (
    <Card className="np-item" title={<span className="flex items-center gap-1.5"><UserCheck size={18} />指定只能外散待連長核定</span>}
      right={<Badge tone="amber">{list.length} 件</Badge>}>
      <div className="space-y-2" data-testid="directive-review-list">
        {list.map((it) => {
          const isPass = it.pendingAction === 'PASS_ONLY';
          const md = it.date.slice(5).replace('-', '/');
          return (
            <div key={it.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 p-2.5 text-xs ring-1 ring-amber-300">
              <div className="min-w-0 flex-1">
                <div className="font-black text-stone-900">{isPass ? '申請只能外散' : '申請取消指定'}｜{md}・{it.department}・{it.personDisplayName}</div>
                <div className="text-amber-900">{it.pendingReason ? `事由：${it.pendingReason}｜` : ''}{it.pendingByName} 呈報</div>
              </div>
              {!readOnly && (
                <span className="flex shrink-0 gap-1">
                  <Button disabled={busy} onClick={() => decide([it], true)}><Check size={14} />核准</Button>
                  <Button variant="secondary" disabled={busy} onClick={() => decide([it], false)}><Undo2 size={14} />退回</Button>
                </span>
              )}
            </div>
          );
        })}
        {!readOnly && list.length > 1 && (
          <Button className="w-full" disabled={busy} onClick={() => decide(list, true)}>全部核准（{list.length} 件）</Button>
        )}
        {readOnly && <p className="text-xs font-semibold text-stone-600">此申請須由連長核定後生效（目前為唯讀通知）。</p>}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      </div>
    </Card>
  );
}
