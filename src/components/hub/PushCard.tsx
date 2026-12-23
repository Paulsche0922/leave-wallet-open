import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { disablePush, enablePush, pushState, syncPush, type PushState } from '../../services/pushService';
import { Button } from '../ui';

const LATER = 'lw_push_later';
const LATER_MS = 7 * 86_400_000;

/** 點通知進來時，已開著的網頁直接跳到那一頁 */
function usePushWiring(uid: string) {
  useEffect(() => {
    void syncPush(uid).catch(() => {});
    if (!('serviceWorker' in navigator)) return;
    const open = (e: MessageEvent) => { if (e.data?.type === 'lw-open' && /^#\/[a-z]+$/.test(e.data.hash)) window.location.hash = e.data.hash; };
    navigator.serviceWorker.addEventListener('message', open);
    return () => navigator.serviceWorker.removeEventListener('message', open);
  }, [uid]);
}
export function PushWiring({ uid }: { uid: string }) { usePushWiring(uid); return null; }

const Step = ({ n, children }: { n: string; children: React.ReactNode }) => (
  <li className="flex items-start gap-2 text-base font-bold text-stone-900"><span className="text-xl font-black leading-6 text-sky-800">{n}</span><span>{children}</span></li>
);

/**
 * 手機通知設定。首頁：還沒開才出現，可按「之後再說」7 天。
 * full＝通知公告頁：一直都在，可再傳測試、關閉。
 */
export default function PushCard({ uid, full = false }: { uid: string; full?: boolean }) {
  const [state, setState] = useState<PushState>('none');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [later, setLater] = useState(() => Number(localStorage.getItem(LATER)) > Date.now() - LATER_MS);
  useEffect(() => { void pushState().then(setState, () => setState('none')); }, []);

  if (state === 'none' || (!full && !msg && (later || state === 'on' || state === 'denied'))) return null;
  const run = async (f: () => Promise<void>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await f(); setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: /[一-鿿]/.test((e as Error).message) ? (e as Error).message : '沒有設定成功，請再按一次' }); }
    setState(await pushState().catch(() => 'none' as const)); setBusy(false);
  };
  const on = () => run(() => enablePush(uid), '已開啟！幾秒內會跳出一則測試通知');

  return (
    <section className="space-y-3 rounded-2xl bg-sky-50 p-4 ring-2 ring-sky-300" data-testid="push-card">
      <div className="flex items-center gap-3">
        <BellRing size={30} className="shrink-0 text-sky-800" />
        <div>
          <div className="text-lg font-black text-sky-950">{state === 'on' ? '手機通知：已開啟' : '開啟手機通知'}</div>
          <div className="text-sm font-semibold text-sky-900">假單結果、提早放假、快到返營時間都會提醒你</div>
        </div>
      </div>
      {state === 'off' && (
        <button type="button" disabled={busy} onClick={on} data-testid="push-enable"
          className="min-h-[60px] w-full rounded-2xl bg-sky-800 text-xl font-black text-white shadow active:scale-[0.99] disabled:opacity-60">{busy ? '設定中…' : '🔔 開啟通知'}</button>
      )}
      {state === 'ios-install' && (
        <ol className="space-y-2 rounded-xl bg-white p-3 ring-1 ring-sky-200" data-testid="push-ios-steps">
          <Step n="①">用 <b>Safari</b> 打開這個網站，按「分享」<span aria-hidden="true">（方框加向上箭頭）</span></Step>
          <Step n="②">往下滑，按「<b>加入主畫面</b>」</Step>
          <Step n="③">從主畫面的「休假存摺」打開、登入，再按「開啟通知」</Step>
        </ol>
      )}
      {state === 'ios-old' && <p className="text-base font-bold text-stone-900">iPhone 要更新到 iOS 16.4 以上：設定 → 一般 → 軟體更新。</p>}
      {state === 'browser' && <p className="text-base font-bold text-stone-900">這個瀏覽器不能跳通知，請改用 Chrome 打開（LINE 裡面點開的不行）。</p>}
      {state === 'denied' && <p className="text-base font-bold text-stone-900">手機把通知關掉了。請到手機「設定 → 通知 → 休假存摺（或 Chrome）」打開，再回來這裡。</p>}
      {msg && <p role="status" className={`rounded-xl p-3 text-base font-black ${msg.ok ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-800'}`}>{msg.text}</p>}
      {full && state === 'on' && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" disabled={busy} onClick={on} data-testid="push-test">傳測試通知</Button>
          <Button variant="secondary" disabled={busy} onClick={() => run(disablePush, '已關閉通知')} data-testid="push-off">關閉通知</Button>
        </div>
      )}
      {!full && state !== 'on' && (
        <button type="button" className="min-h-[44px] w-full text-base font-bold text-stone-600 underline" data-testid="push-later"
          onClick={() => { localStorage.setItem(LATER, String(Date.now())); setLater(true); setMsg(null); }}>之後再說</button>
      )}
    </section>
  );
}
