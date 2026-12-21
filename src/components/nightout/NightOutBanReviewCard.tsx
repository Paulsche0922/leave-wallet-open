import { useState } from 'react';
import { Check, ChevronRight, ShieldBan, Undo2 } from 'lucide-react';
import { go } from '../../hooks/useHashRoute';
import { db } from '../../config/firebase';
import {
  approveNightOutBans, rejectNightOutBans, useNightOutBanProposals, type NightOutBanProposal,
} from '../../services/nightOutBanProposalService';
import type { YMD } from '../../types/models';
import { formatTaipeiDateTime } from '../../utils/taipeiTime';
import { Badge, Button, Card, Empty, Field, Input, Notice } from '../ui';

const daysLabel = (d: number) => (d === 1 ? '僅 1 日' : `${d} 日`);

/**
 * 連長：假參／值星提出的「禁止外散宿」待核准清單。
 * 每張都顯示提出人（身分＋姓名）追責任；核准即寫入正式處分（事由後面附提出人），退回須寫原因。
 * 連長自己要直接下達禁止外散宿，請到「連長設定 → 處分」。
 */
export default function NightOutBanReviewCard({ today, actorUid, hideWhenEmpty = false, readOnly = false }: {
  today: YMD; actorUid: string; hideWhenEmpty?: boolean; readOnly?: boolean;
}) {
  const pending = useNightOutBanProposals({ kind: 'pending' });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const approve = (list: readonly NightOutBanProposal[]) => run(async () => {
    await approveNightOutBans(db, actorUid, list, today);
    return `已核准 ${list.map((p) => p.personDisplayName).join('、')} 禁止外散宿`;
  });
  const reject = (list: readonly NightOutBanProposal[]) => run(async () => {
    if (note.trim().length < 2) throw new Error('退回請先在下方寫原因（至少 2 字）');
    await rejectNightOutBans(db, actorUid, list, note);
    setNote('');
    return `已退回 ${list.map((p) => p.personDisplayName).join('、')} 的申請`;
  });

  if (hideWhenEmpty && !pending.loading && pending.list.length === 0) return null;
  return (
    <Card className="np-item" title={<span className="flex items-center gap-1.5"><ShieldBan size={18} />多日禁止外散宿（處分）待核准</span>}
      right={<Badge tone={pending.list.length ? 'red' : 'stone'}>{pending.list.length} 件</Badge>}>
      <p className="mb-2 text-xs text-stone-600">
        {readOnly
          ? '假參、值星提出的申請，由連長核准後才生效（目前為唯讀通知）。每張都寫明'
          : '假參、值星提出的申請，核准後才生效。每張都寫明'}
        <b>是誰提出的</b>{!readOnly && '。連長自己要直接禁止，請到「連長設定 → 處分」。'}
      </p>
      {pending.loading ? <Empty>讀取中…</Empty> : pending.list.length === 0 ? <Empty>目前沒有待核准的申請</Empty> : (
        <div className="space-y-2" data-testid="ban-review-list">
          {pending.list.map((p) => (
            <div key={p.id} className="rounded-xl bg-red-50/60 p-3 ring-1 ring-red-200" data-testid={`ban-review-${p.personId}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-base font-black text-stone-900">{p.department}・{p.personDisplayName}</div>
                  <div className="text-xs font-bold text-red-800">禁止外散宿 {daysLabel(p.days)}（{p.startDate.slice(5).replace('-', '/')} 起）</div>
                </div>
                <Badge tone="amber">{p.proposerRoleLabel}</Badge>
              </div>
              <div className="mt-1 text-xs text-stone-700">事由：{p.reason}</div>
              <div className="mt-0.5 text-xs font-black text-stone-900" data-testid="ban-proposer">
                提出人：{p.proposerRoleLabel} {p.proposerName}{p.createdAtMs ? `｜${formatTaipeiDateTime(p.createdAtMs)}` : ''}
              </div>
              {!readOnly && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Button disabled={busy} onClick={() => approve([p])} data-testid={`ban-approve-${p.personId}`}><Check size={15} />核准</Button>
                  <Button variant="secondary" disabled={busy} onClick={() => reject([p])}><Undo2 size={15} />退回</Button>
                </div>
              )}
            </div>
          ))}
          {!readOnly && pending.list.length > 1 && (
            <Button className="w-full" disabled={busy} onClick={() => approve(pending.list)}>全部核准（{pending.list.length} 件）</Button>
          )}
          {!readOnly && (
            <Field label="退回原因（按「退回」前先填，提出人看得到）">
              <Input aria-label="禁止外散宿退回原因" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：情節輕微，改口頭告誡" />
            </Field>
          )}
        </div>
      )}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!readOnly && (
        <button type="button" onClick={() => go('admin')} data-testid="goto-punish-lift"
          className="mt-3 flex min-h-[48px] w-full items-center justify-between rounded-xl bg-stone-50 px-3 text-left text-sm font-bold text-stone-800 ring-1 ring-stone-300">
          <span>要解除已生效的禁止外散宿（恢復外散宿）<span className="block text-xs font-semibold text-stone-500">連長設定 → 三級處分 → 點姓名 → 解除</span></span>
          <ChevronRight size={18} />
        </button>
      )}
    </Card>
  );
}
