import { useState } from 'react';
import { Check, Undo2 } from 'lucide-react';
import { db } from '../../config/firebase';
import { decideDutyNightOutRequests, useUpcomingPendingDutyBans } from '../../services/nightOutPolicyService';
import type { YMD } from '../../types/models';
import { groupPending, rangeLabel, type PendingGroup } from '../../utils/dutyRange';
import { Button, Card, Notice } from '../ui';

/** 期間（兩天以上）的勤務禁止／解除申請：整段一次核准或退回，不用一天一天點 */
export default function DutyRangeReviewCard({ today, actorUid, isCmd, myName }: { today: YMD; actorUid: string; isCmd: boolean; myName: string }) {
  const groups = groupPending(useUpcomingPendingDutyBans(today, true)).filter((g) => g.dates.length > 1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  if (groups.length === 0 && !msg) return null;
  const decide = async (g: PendingGroup, approve: boolean) => {
    setBusy(true); setMsg(null);
    try {
      await decideDutyNightOutRequests(db, { items: g.items, approve, actorUid, commanderName: myName || '連長' });
      setMsg({ tone: 'green', text: `已${approve ? '核准' : '退回'}：${g.reason} ${rangeLabel(g.dates)}` });
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Card title={`勤務期間申請（${groups.length} 件）`}>
      <ul className="space-y-2" data-testid="duty-range-review">
        {groups.map((g) => (
          <li key={g.key} className="space-y-1.5 rounded-xl bg-amber-50 p-3 ring-2 ring-amber-300">
            <div className="text-base font-black text-stone-900">{g.action === 'BAN' ? '禁止外散宿' : '解除禁止'}｜{g.reason}</div>
            <div className="text-sm font-black text-amber-900">{rangeLabel(g.dates)}</div>
            <div className="break-words text-sm font-semibold text-stone-800">{g.names.length} 人：{g.names.join('、')}</div>
            <div className="text-xs text-stone-600">{g.by} 呈報</div>
            {isCmd && (
              <div className="flex gap-1.5">
                <Button className="min-h-[52px] flex-1" disabled={busy} onClick={() => decide(g, true)}><Check size={16} />整段核准</Button>
                <Button variant="secondary" className="min-h-[52px] flex-1" disabled={busy} onClick={() => decide(g, false)}><Undo2 size={16} />退回</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {msg && <div className="mt-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
    </Card>
  );
}
