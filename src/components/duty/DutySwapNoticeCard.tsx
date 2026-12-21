import { useEffect, useMemo } from 'react';
import { useAllSwapRequests } from '../../hooks/usePhase3Data';
import type { SwapRequest } from '../../types/models';
import { todayTaipei } from '../../utils/taipeiTime';
import TradeCard from '../swap/TradeCard';
import { Card, Empty } from '../ui';

export const swapSeenKey = (uid: string) => `lw_seen_swaps_${uid}`;
/** 換班單最後異動時間（毫秒） */
export const swapChangedMs = (sw: SwapRequest) => {
  const u = (sw as unknown as { updatedAt?: { toMillis?: () => number } }).updatedAt;
  return u?.toMillis?.() ?? Date.parse(sw.approvedAt ?? sw.counterpartyConfirmedAt ?? '') ?? 0;
};
/** 值星、假參要知道的：已送連長、近 3 日核定的換班／代班 */
export const isSwapNotice = (sw: SwapRequest, today: string) => sw.status === 'PENDING_COMMANDER'
  || (sw.status === 'APPROVED' && (sw.approvedAt ?? '').slice(0, 10) >= new Date(Date.parse(today) - 3 * 86400000).toISOString().slice(0, 10));

/** 值星看板總覽：換班／代班通知（不經假參，但要讓假參、值星知道誰跟誰換） */
export default function DutySwapNoticeCard({ uid }: { uid: string }) {
  const swaps = useAllSwapRequests(true);
  const today = todayTaipei();
  const list = useMemo(() => swaps.data.filter((s) => isSwapNotice(s, today)).sort((a, b) => swapChangedMs(b) - swapChangedMs(a)), [swaps.data, today]);
  useEffect(() => {
    if (swaps.loading) return;
    localStorage.setItem(swapSeenKey(uid), String(Date.now()));
    window.dispatchEvent(new Event('lw-swaps-seen'));
  }, [swaps.loading, uid]);
  return (
    <Card title={`🔁 換班／代班通知（${list.length} 筆）`}>
      {list.length === 0 ? <Empty>近 3 日沒有送連長或已核定的換班</Empty> : (
        <div className="space-y-2.5" data-testid="duty-swap-notice">
          <p className="text-xs text-stone-600">同袍互換、代班由雙方確認後直接送連長，假參、值星這裡同步知道；核定後假表會自動更新。</p>
          {list.map((sw) => <TradeCard key={sw.id} sw={sw} meId={null} uid={uid} busy run={() => undefined} />)}
        </div>
      )}
    </Card>
  );
}
