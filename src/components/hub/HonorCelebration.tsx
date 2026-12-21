import { useMemo, useState } from 'react';
import { honorPreset, useHonorGrants, type HonorGrant } from '../../services/honorGrantService';

const DAY = 86400000;
/** 榮譽假公告與首頁榮譽榜只顯示核給後 5 日，之後自動消失 */
export const HONOR_SHOW_DAYS = 5;
const seenKey = (uid: string) => `lw_honor_seen_${uid}`;
const readSeen = (uid: string) => Number(localStorage.getItem(seenKey(uid))) || Date.now() - 3 * DAY;

interface Batch { key: string; days: number; category: HonorGrant['category']; reason: string; names: string[]; mine: boolean; atMs: number }

function toBatches(list: readonly HonorGrant[], myPersonId: string | null): Batch[] {
  const m = new Map<string, Batch>();
  for (const g of list) {
    const key = `${g.category}|${g.reason}|${g.days}|${Math.floor(g.createdAtMs / 60000)}`;
    const b = m.get(key) ?? { key, days: g.days, category: g.category, reason: g.reason, names: [], mine: false, atMs: g.createdAtMs };
    b.names.push(g.personDisplayName);
    if (g.personId === myPersonId) b.mine = true;
    m.set(key, b);
  }
  return [...m.values()].sort((a, b) => Number(b.mine) - Number(a.mine) || b.atMs - a.atMs);
}

const CONFETTI = ['🎉', '🎊', '✨', '🏅', '⭐', '🎖️', '👏', '🎉', '✨', '🎊', '⭐', '🏆'];

/**
 * 榮譽假公告：連長核給後，全連每個人打開 App 都會跳出鼓勵畫面（看過就不再跳），
 * 本人的會放最上面並寫「恭喜你」。
 */
export default function HonorCelebration({ uid, myPersonId }: { uid: string; myPersonId: string | null }) {
  const grants = useHonorGrants();
  const [seen, setSeen] = useState(() => readSeen(uid));
  const fresh = useMemo(() => grants.filter((g) => g.status === 'ACTIVE' && g.createdAtMs > seen && g.createdAtMs > Date.now() - HONOR_SHOW_DAYS * DAY), [grants, seen]);
  const batches = useMemo(() => toBatches(fresh, myPersonId), [fresh, myPersonId]);
  if (batches.length === 0) return null;
  const close = () => { const now = Date.now(); localStorage.setItem(seenKey(uid), String(now)); setSeen(now); };
  const mine = batches.some((b) => b.mine);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="榮譽假公告" data-testid="honor-celebration">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {CONFETTI.map((c, i) => (
          <span key={i} className="honor-confetti absolute text-3xl" style={{ left: `${(i * 8.3) % 100}%`, animationDelay: `${(i % 6) * 0.35}s` }}>{c}</span>
        ))}
      </div>
      <div className="honor-pop relative max-h-[85vh] w-full max-w-md overflow-y-auto rounded-3xl bg-gradient-to-b from-amber-50 to-white p-5 text-center shadow-2xl ring-4 ring-amber-300">
        <div className="text-6xl">🏆</div>
        <div className="mt-1 text-2xl font-black text-amber-900">{mine ? '恭喜你獲頒榮譽假！' : '榮譽假公告'}</div>
        <div className="text-sm font-bold text-amber-800">連長表揚・全連同賀</div>
        <ul className="mt-3 space-y-2 text-left">
          {batches.map((b) => {
            const p = honorPreset(b.category);
            return (
              <li key={b.key} className={`rounded-2xl p-3 ring-2 ${b.mine ? 'bg-amber-100 ring-amber-500' : 'bg-white ring-amber-200'}`}>
                <div className="flex items-center gap-2">
                  <span className="text-3xl">{p.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-base font-black text-stone-900">{b.names.slice(0, 6).join('、')}{b.names.length > 6 ? ` 等 ${b.names.length} 人` : ''}</div>
                    <div className="text-sm font-bold text-amber-900">榮獲榮譽假 <span className="text-lg">{b.days}</span> 日・{p.label}</div>
                  </div>
                </div>
                <div className="mt-1 text-sm text-stone-700">「{b.reason}」</div>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-sm font-semibold text-stone-600">{mine ? '辛苦了！你的努力大家都看見了，繼續加油 💪' : '表現優異就有榮譽假，大家一起向他們看齊 💪'}</p>
        <button type="button" onClick={close} data-testid="honor-celebration-close"
          className="mt-4 min-h-[52px] w-full rounded-2xl bg-amber-500 text-lg font-black text-white shadow ring-2 ring-amber-600">👏 {mine ? '謝謝連長！' : '為他們鼓掌'}</button>
      </div>
    </div>
  );
}

/** 首頁「榮譽榜」：近 5 日的榮譽假（過了就自動消失）核給，全連都看得到 */
export function HonorBoardCard() {
  const grants = useHonorGrants();
  const recent = grants.filter((g) => g.status === 'ACTIVE' && g.createdAtMs > Date.now() - HONOR_SHOW_DAYS * DAY);
  const batches = toBatches(recent, null).slice(0, 5);
  if (batches.length === 0) return null;
  return (
    <section className="rounded-2xl bg-gradient-to-r from-amber-50 to-yellow-50 p-3 ring-1 ring-amber-200" data-testid="honor-board">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-base font-black text-amber-900">🏅 榮譽榜</span>
        <span className="text-xs font-bold text-amber-700">近 5 日</span>
      </div>
      <ul className="space-y-1">
        {batches.map((b) => (
          <li key={b.key} className="text-sm text-stone-800">
            <span className="mr-1">{honorPreset(b.category).icon}</span><b>{b.names.slice(0, 4).join('、')}{b.names.length > 4 ? ` 等 ${b.names.length} 人` : ''}</b>
            ｜榮譽假 {b.days} 日｜{b.reason}
          </li>
        ))}
      </ul>
    </section>
  );
}
