import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

const BUNDLE = /assets\/index-[\w-]+\.js/;

/** 網頁一直開著不會自己換版：回到畫面時（和每 5 分鐘）比對首頁載的主程式，不同就請使用者更新 */
export default function UpdateBanner() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src.match(BUNDLE)?.[0];
    if (!mine) return;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await fetch('/index.html', { cache: 'no-store' });
        const latest = res.ok ? (await res.text()).match(BUNDLE)?.[0] : undefined;
        if (latest && latest !== mine) setStale(true);
      } catch { /* 沒網路就下次再看 */ }
    };
    void check();
    const timer = window.setInterval(check, 5 * 60_000);
    document.addEventListener('visibilitychange', check);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, []);
  if (!stale) return null;
  return (
    <button type="button" onClick={() => window.location.reload()} data-testid="update-banner"
      className="flex min-h-[52px] w-full items-center justify-center gap-2 bg-amber-400 px-3 text-base font-black text-stone-900">
      <RefreshCw size={20} />有新版本了，點這裡更新
    </button>
  );
}
