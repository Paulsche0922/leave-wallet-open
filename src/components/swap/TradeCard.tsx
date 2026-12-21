import { useState } from 'react';
import { ArrowLeftRight, ArrowRight, Check, Send, Undo2, XCircle } from 'lucide-react';
import { db } from '../../config/firebase';
import { respondToSwapRequest } from '../../services/swapService';
import { cancelSwapTrade, isOpenSwap, requesterOk, setMySwapConfirm, submitSwapToCommander, targetOk } from '../../services/swapTradeService';
import type { SwapRequest } from '../../types/models';
import { isCoverSwap } from '../../utils/swapCoverEngine';
import { Badge } from '../ui';
import { formatPatchPreview, SWAP_STATUS_META } from './swapFormat';

/** 交易雙方欄：誰、原本、換到什麼、是否已確認 */
export function TradeSides({ a, b, cover }: {
  a: { name: string; before: string; after: string; ok?: boolean };
  b: { name: string; before: string; after: string; ok?: boolean };
  cover: boolean;
}) {
  const side = (x: typeof a, tone: string) => (
    <div className={`min-w-0 flex-1 rounded-xl p-2.5 ring-1 ${tone}`}>
      <div className="truncate text-sm font-black text-stone-900">{x.name}</div>
      <div className="mt-1 text-[11px] font-semibold text-stone-500">原本：{x.before}</div>
      <div className="mt-0.5 text-xs font-black text-brand-800">➔ {x.after}</div>
      {x.ok !== undefined && (
        <div className={`mt-1.5 inline-flex rounded-full px-2 py-0.5 text-[11px] font-black ${x.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-200 text-stone-600'}`}>
          {x.ok ? '✓ 已確認' : '⏳ 未確認'}
        </div>
      )}
    </div>
  );
  return (
    <div className="flex items-stretch gap-1.5">
      {side(a, 'bg-sky-50 ring-sky-200')}
      <div className="grid shrink-0 place-items-center text-stone-500">{cover ? <ArrowRight size={20} /> : <ArrowLeftRight size={20} />}</div>
      {side(b, 'bg-amber-50 ring-amber-200')}
    </div>
  );
}

const STEPS = ['雙方確認', '送連長', '連長核定'];
function stepOf(sw: SwapRequest) {
  if (sw.status === 'APPROVED') return 3;
  if (sw.status === 'PENDING_COMMANDER' || sw.status === 'PENDING_HR') return 2;
  return requesterOk(sw) && targetOk(sw) ? 1 : 0;
}

/**
 * 換班／代班交易卡：雙方各自「確認」（可取消）→ 任一方「送連長核定」→ 連長核定生效。
 * 核定前甲、乙都能撤銷整筆交易；連長也能撤銷。
 */
export default function TradeCard({ sw, meId, uid, busy, run, commanderCancel = false }: {
  sw: SwapRequest; meId: string | null; uid: string; busy: boolean;
  run: (fn: () => Promise<string>) => void; commanderCancel?: boolean;
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const cover = isCoverSwap(sw);
  const meta = SWAP_STATUS_META[sw.status];
  const side = meId === sw.requesterPersonId ? 'A' : meId === sw.targetPersonId ? 'B' : null;
  const open = isOpenSwap(sw);
  const aOk = requesterOk(sw); const bOk = targetOk(sw);
  const myOk = side === 'A' ? aOk : bOk;
  const negotiating = sw.status === 'AWAITING_COUNTERPARTY';
  const step = stepOf(sw);
  const big = 'tap flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-black disabled:opacity-50';
  const confirm = (v: boolean) => run(async () => {
    await setMySwapConfirm(db, sw, { confirm: v, actorUid: uid, actorPersonId: meId! });
    return v ? '你已確認，雙方都確認後就能送連長' : sw.status === 'PENDING_COMMANDER' ? '已撤回送審，回到交易中' : '已取消你的確認';
  });

  return (
    <div className="space-y-2.5 rounded-2xl bg-white p-3 ring-1 ring-stone-200" data-testid={`trade-${sw.id}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-black text-stone-900">{cover ? '🛡️ 代班留守' : '🔁 互換'}</span>
        <Badge tone={meta.tone}>{sw.status === 'CANCELLED' && sw.rejectionReason ? sw.rejectionReason : meta.label}</Badge>
      </div>
      <TradeSides cover={cover}
        a={{ name: sw.requesterDisplayName, before: sw.requesterBeforeSummary, after: formatPatchPreview(sw.requesterAfterPatch), ok: open ? aOk : undefined }}
        b={{ name: sw.targetDisplayName, before: cover ? '那幾天沒排' : sw.targetBeforeSummary, after: formatPatchPreview(sw.targetAfterPatch), ok: open ? bOk : undefined }} />
      <div className="text-xs text-stone-600">事由：{sw.reason}</div>
      {sw.manningWarning && <div className="text-xs font-bold text-amber-800">{sw.manningWarning}</div>}
      {sw.rejectionReason && sw.status !== 'CANCELLED' && <div className="text-xs font-bold text-red-700">說明：{sw.rejectionReason}</div>}

      {open && (
        <ol className="flex gap-1 text-[11px] font-black">
          {STEPS.map((t, i) => (
            <li key={t} className={`flex-1 rounded-lg py-1 text-center ${i < step ? 'bg-emerald-600 text-white' : i === step ? 'bg-amber-300 text-stone-900' : 'bg-stone-100 text-stone-500'}`}>{i < step ? '✓ ' : ''}{t}</li>
          ))}
        </ol>
      )}

      {open && side && (
        <div className="space-y-2">
          <div className="flex gap-2">
            {negotiating && !myOk && (
              <button type="button" disabled={busy} className={`${big} bg-emerald-600 text-white`} data-testid={`trade-confirm-${sw.id}`} onClick={() => confirm(true)}>
                <Check size={18} />{side === 'B' ? (cover ? '確認代班' : '確認互換') : '確認'}
              </button>
            )}
            {negotiating && myOk && (
              <button type="button" disabled={busy} className={`${big} bg-white text-stone-700 ring-1 ring-stone-300`} data-testid={`trade-unconfirm-${sw.id}`} onClick={() => confirm(false)}>
                <Undo2 size={16} />取消我的確認
              </button>
            )}
            {negotiating && aOk && bOk && (
              <button type="button" disabled={busy} className={`${big} bg-brand-800 text-white`} data-testid={`trade-submit-${sw.id}`}
                onClick={() => run(async () => { await submitSwapToCommander(db, sw, uid); return '已送連長核定，核定後就生效'; })}>
                <Send size={16} />送連長核定
              </button>
            )}
            {sw.status === 'PENDING_COMMANDER' && (
              <button type="button" disabled={busy} className={`${big} bg-white text-stone-700 ring-1 ring-stone-300`} data-testid={`trade-pullback-${sw.id}`} onClick={() => confirm(false)}>
                <Undo2 size={16} />撤回送審
              </button>
            )}
          </div>
          {negotiating && side === 'B' && !bOk && (
            <button type="button" disabled={busy} className="tap min-h-[44px] w-full rounded-xl bg-stone-100 text-sm font-black text-stone-700"
              onClick={() => run(async () => { await respondToSwapRequest(db, sw, { accept: false, reason: '對方婉拒', actorUid: uid, actorPersonId: meId! }); return `已婉拒 ${sw.requesterDisplayName}`; })}>
              婉拒
            </button>
          )}
        </div>
      )}

      {open && (side || commanderCancel) && (
        confirmCancel ? (
          <div className="flex gap-2">
            <button type="button" disabled={busy} className={`${big} bg-red-600 text-white`} data-testid={`trade-cancel-yes-${sw.id}`}
              onClick={() => run(async () => { await cancelSwapTrade(db, sw, { actorUid: uid, byLabel: side ? (side === 'A' ? sw.requesterDisplayName : sw.targetDisplayName) : '連長' }); setConfirmCancel(false); return '已撤銷這筆交易，雙方假表不變'; })}>
              確定撤銷
            </button>
            <button type="button" className={`${big} bg-white text-stone-700 ring-1 ring-stone-300`} onClick={() => setConfirmCancel(false)}>不要</button>
          </div>
        ) : (
          <button type="button" disabled={busy} data-testid={`trade-cancel-${sw.id}`} onClick={() => setConfirmCancel(true)}
            className="tap flex min-h-[44px] w-full items-center justify-center gap-1 rounded-xl bg-red-50 text-sm font-black text-red-700 ring-1 ring-red-200">
            <XCircle size={16} />{commanderCancel && !side ? '連長撤銷這筆交易' : '撤銷整筆交易'}
          </button>
        )
      )}
    </div>
  );
}
