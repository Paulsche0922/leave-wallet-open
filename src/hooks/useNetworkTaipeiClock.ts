import { useEffect, useRef, useState } from 'react';
import type { YMD } from '../types/models';
import { currentYearTaipei, todayTaipei } from '../utils/taipeiTime';

/**
 * 以網路伺服器回應時間（HTTP Date 標頭）取得權威 UTC 時間並換算為台灣時間（Asia/Taipei, UTC+8）：
 * - 不依賴手機本機可能調錯的系統年份／月份，亦絕不寫死當年或月份。
 * - 取得網路基準時間後以單調時鐘（performance.now）持續推算，跨入台灣時間 1/1 00:00 時無須重整頁面即自動往後推進年度。
 * - 僅於完全離線無法取得網路回應時，才退回本機時間保底。
 */
export const NETWORK_CLOCK_PROBE_PATH = '/index.html?_net_clock=1';

export function parseHttpDateHeader(dateHeader: string | null | undefined): Date | null {
  if (!dateHeader) return null;
  const ms = Date.parse(dateHeader);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms);
}

export async function fetchNetworkUtcDate(fetcher: typeof fetch = fetch): Promise<Date | null> {
  try {
    const sep = NETWORK_CLOCK_PROBE_PATH.includes('?') ? '&' : '?';
    const url = `${NETWORK_CLOCK_PROBE_PATH}${sep}_ts=${Date.now()}`;
    const res = await fetcher(url, { method: 'HEAD', cache: 'no-store' });
    const parsed = parseHttpDateHeader(res.headers.get('date'));
    if (parsed) return parsed;
  } catch {
    // 忽略同源 HEAD 失敗，嘗試備援或離線保底
  }
  return null;
}

export interface NetworkTaipeiClock {
  /** 台灣時間今日 YYYY-MM-DD */
  today: YMD;
  /** 台灣時間當年 YYYY */
  currentYear: number;
  /** 是否已完成網路時間校正 */
  networkSynced: boolean;
}

export function useNetworkTaipeiClock(): NetworkTaipeiClock {
  const anchorRef = useRef<{ netMs: number; perfMs: number; synced: boolean }>({
    netMs: Date.now(),
    perfMs: typeof performance !== 'undefined' ? performance.now() : 0,
    synced: false,
  });

  const computeSnapshot = (): NetworkTaipeiClock => {
    const elapsed = typeof performance !== 'undefined' ? Math.max(0, performance.now() - anchorRef.current.perfMs) : 0;
    const now = anchorRef.current.synced
      ? new Date(anchorRef.current.netMs + elapsed)
      : new Date();
    return {
      today: todayTaipei(now),
      currentYear: currentYearTaipei(now),
      networkSynced: anchorRef.current.synced,
    };
  };

  const [clock, setClock] = useState<NetworkTaipeiClock>(computeSnapshot);

  useEffect(() => {
    let alive = true;

    const syncFromNetwork = async () => {
      const netDate = await fetchNetworkUtcDate();
      if (!alive || !netDate) return;
      anchorRef.current = {
        netMs: netDate.getTime(),
        perfMs: typeof performance !== 'undefined' ? performance.now() : 0,
        synced: true,
      };
      const next = computeSnapshot();
      setClock((prev) =>
        prev.today === next.today && prev.currentYear === next.currentYear && prev.networkSynced === next.networkSynced
          ? prev
          : next,
      );
    };

    const tick = () => {
      if (!alive) return;
      const next = computeSnapshot();
      setClock((prev) =>
        prev.today === next.today && prev.currentYear === next.currentYear && prev.networkSynced === next.networkSynced
          ? prev
          : next,
      );
    };

    void syncFromNetwork();
    const tickTimer = window.setInterval(tick, 10_000);
    const resyncTimer = window.setInterval(() => { void syncFromNetwork(); }, 5 * 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncFromNetwork();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      alive = false;
      window.clearInterval(tickTimer);
      window.clearInterval(resyncTimer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return clock;
}
