import { useState } from 'react';
import { useEarlyReleases } from '../../services/earlyReleaseService';
import { nextEarlyReleaseToCelebrate } from '../../utils/earlyReleaseEngine';
import { dowLabel, todayTaipei } from '../../utils/taipeiTime';

const seenKey = (uid: string) => `lw_early_release_seen_${uid}`;
const readSeen = (uid: string): string[] => (localStorage.getItem(seenKey(uid)) ?? '').split(',').filter(Boolean);

const XMAS = ['🎄', '❄️', '🎅', '🎁', '⭐', '🔔', '🦌', '❄️', '🎄', '🎉', '⛄', '✨'];
const PARTY = ['🎉', '🎊', '✨', '📣', '⭐', '🥳', '🎈', '🎉', '✨', '🎊', '🎈', '⭐'];

/** 全連提早放假公告：連長核定後，每個人打開 App 跳出一次；改了時間會再跳一次，刪除就不跳。 */
export default function EarlyReleaseCelebration({ uid }: { uid: string }) {
  const all = useEarlyReleases();
  const [seen, setSeen] = useState(() => readSeen(uid));
  const today = todayTaipei();
  const hit = nextEarlyReleaseToCelebrate(all, today, seen);
  if (!hit) return null;
  const { release: r, key } = hit;
  const close = () => { const next = [...seen, key].slice(-20); localStorage.setItem(seenKey(uid), next.join(',')); setSeen(next); };
  const xmas = /聖誕|耶誕/.test(r.note);
  const day = `${Number(r.date.slice(5, 7))}/${Number(r.date.slice(8, 10))}（${dowLabel(r.date)}）`;

  return (
    <div className="fixed inset-0 z-[79] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="全連提早放假公告" data-testid="early-celebration">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {(xmas ? XMAS : PARTY).map((c, i) => (
          <span key={i} className="honor-confetti absolute text-3xl" style={{ left: `${(i * 8.3) % 100}%`, animationDelay: `${(i % 6) * 0.35}s` }}>{c}</span>
        ))}
      </div>
      <div className={`honor-pop relative max-h-[85vh] w-full max-w-md overflow-y-auto rounded-3xl bg-gradient-to-b to-white p-5 text-center shadow-2xl ring-4 ${xmas ? 'from-red-50 ring-red-400' : 'from-emerald-50 ring-emerald-400'}`}>
        <div className="text-6xl">{xmas ? '🎅' : '📣'}</div>
        <div className="mt-2 text-2xl font-black text-stone-900">📣 全連提早放假！</div>
        <div className={`mt-4 rounded-2xl px-3 py-4 text-white ${xmas ? 'bg-red-700' : 'bg-emerald-700'}`}>
          <div className="text-xl font-black">{r.date === today ? '今天 ' : ''}{day}</div>
          <div className="text-6xl font-black leading-tight">{r.departTime}</div>
          <div className="text-lg font-black">放假，不扣假</div>
        </div>
        {r.note && <p className="mt-4 text-xl font-black text-stone-900">{r.note}</p>}
        <p className="mt-2 text-sm font-semibold text-stone-600">當天放假的人適用；留守、值勤照原本安排。路上小心，平安收假。</p>
        <button type="button" onClick={close} data-testid="early-celebration-close"
          className={`mt-4 min-h-[56px] w-full rounded-2xl text-lg font-black text-white shadow ${xmas ? 'bg-emerald-700' : 'bg-brand-800'}`}>🎉 知道了，謝謝連長！</button>
      </div>
    </div>
  );
}
