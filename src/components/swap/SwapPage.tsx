import { useMemo, useState } from 'react';
import type { PageProps } from '../../App';
import { usePublicCalendar, usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import { usePersonLedger } from '../../hooks/useLedger';
import { usePersonSwapRequests } from '../../hooks/usePhase3Data';
import { isOpenSwap } from '../../services/swapTradeService';
import { Card, Empty, Notice } from '../ui';
import SwapComposeCard from './SwapComposeCard';
import TradeCard from './TradeCard';

export { formatPatchPreview, SWAP_STATUS_META } from './swapFormat';

/**
 * 換班／代班（交易式）：
 * 我送出邀請（我已確認）→ 對方按「確認」→ 雙方都確認後，任一方按「送連長核定」→ 連長核定即生效。
 * 核定前任一方都能取消自己的確認或撤銷整筆交易；連長也能撤銷。核定前雙方假表、存摺與點名簿都不變。
 */
export default function SwapPage({ session }: PageProps) {
  const me = session.person!;
  const uid = session.account!.uid;
  const ledger = usePersonLedger(me.personId);
  const publicCalendar = usePublicCalendar(true);
  const publicRoster = usePublicRoster(true);
  const mySwaps = usePersonSwapRequests(me.personId);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [composing, setComposing] = useState(false);

  const published = useMemo(
    () => publicCalendar.data.filter((c) => c.state === 'PUBLISHED' && !c.entryId.startsWith('LR_')),
    [publicCalendar.data],
  );
  const open = useMemo(() => mySwaps.filter(isOpenSwap), [mySwaps]);
  const closed = useMemo(() => mySwaps.filter((s) => !isOpenSwap(s)), [mySwaps]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-3" data-testid="swap-page">
      <Notice tone="blue">
        像交易一樣：<b>你送出（你已確認）→ 對方按確認 → 任一方按「送連長核定」→ 連長核定就生效</b>。<br />
        核定前，雙方都能<b>取消自己的確認</b>或<b>撤銷整筆交易</b>；連長也能撤銷。送連長後<b>假參、值星會同步收到通知</b>。
      </Notice>

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <Card title={`進行中的交易（${open.length} 筆）`}>
        {open.length === 0 ? <Empty>目前沒有進行中的換班／代班</Empty> : (
          <div className="space-y-2.5">
            {open.map((sw) => <TradeCard key={sw.id} sw={sw} meId={me.personId} uid={uid} busy={busy} run={run} />)}
          </div>
        )}
      </Card>

      {composing ? (
        <SwapComposeCard me={me} uid={uid} punishments={ledger.punishments} published={published}
          roster={publicRoster.data} busy={busy} onClose={() => setComposing(false)}
          run={(fn) => run(async () => { const t = await fn(); setComposing(false); return t; })} />
      ) : (
        <button type="button" data-testid="swap-compose-open" onClick={() => setComposing(true)}
          className="tap flex min-h-[64px] w-full items-center justify-center gap-2 rounded-2xl bg-brand-800 text-lg font-black text-white shadow">
          ＋ 發起換班／代班
        </button>
      )}

      {closed.length > 0 && (
        <details className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
          <summary className="min-h-[44px] cursor-pointer text-sm font-black text-stone-800">已結束的交易（{closed.length} 筆）</summary>
          <div className="mt-2 space-y-2.5">
            {closed.map((sw) => <TradeCard key={sw.id} sw={sw} meId={me.personId} uid={uid} busy={busy} run={run} />)}
          </div>
        </details>
      )}
    </div>
  );
}
