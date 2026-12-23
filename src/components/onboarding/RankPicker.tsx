import { Check } from 'lucide-react';
import { RANKS, rankTierOf } from '../../constants/leaveTypes';
import type { RankTier } from '../../types/models';

/** 常用階級：大字方塊，依兵／士官／軍官分三列（顏色不同），不預選 */
const GROUPS: { tier: RankTier; title: string; ranks: string[]; on: string; off: string }[] = [
  { tier: 'ENLISTED', title: '🪖 兵', ranks: ['二兵', '一兵', '上兵'], on: 'bg-emerald-700 text-white ring-emerald-900', off: 'bg-emerald-50 text-emerald-950 ring-emerald-300' },
  { tier: 'NCO', title: '🎗️ 士官', ranks: ['下士', '中士', '上士', '三等士官長', '二等士官長', '一等士官長'], on: 'bg-sky-700 text-white ring-sky-900', off: 'bg-sky-50 text-sky-950 ring-sky-300' },
  { tier: 'OFFICER', title: '⭐ 軍官', ranks: ['少尉', '中尉', '上尉', '少校', '中校', '上校'], on: 'bg-amber-600 text-white ring-amber-800', off: 'bg-amber-50 text-amber-950 ring-amber-300' },
];
const SHOWN = new Set(GROUPS.flatMap((g) => g.ranks));
const OTHERS = RANKS.filter((r) => !SHOWN.has(r));

export default function RankPicker({ value, locked, onChange }: { value: string; locked: boolean; onChange: (rank: string, tier: RankTier) => void }) {
  if (locked) {
    return (
      <div className="sm:col-span-2">
        <div className="mb-1 text-sm font-bold text-stone-700">階級</div>
        <div className="rounded-xl bg-stone-100 px-3 py-2.5 text-lg font-black text-stone-700">{value}</div>
      </div>
    );
  }
  const missing = !rankTierOf(value);
  const pick = (r: string) => onChange(r, rankTierOf(r)!);
  return (
    <div className={`space-y-2 rounded-2xl p-3 ring-2 sm:col-span-2 ${missing ? 'bg-red-50 ring-red-400' : 'bg-stone-50 ring-stone-200'}`} data-testid="rank-picker">
      <div className="text-base font-black text-stone-900">你的階級？點一下（必選）{!missing && <span className="ml-1 text-brand-700">：{value}</span>}</div>
      <div role="radiogroup" aria-label="階級" className="space-y-2">
        {GROUPS.map((g) => (
          <div key={g.tier}>
            <div className="mb-1 text-xs font-black text-stone-600">{g.title}</div>
            <div className="grid grid-cols-3 gap-1.5">
              {g.ranks.map((r) => {
                const on = value === r;
                return (
                  <button key={r} type="button" role="radio" aria-checked={on} onClick={() => pick(r)}
                    className={`flex min-h-[56px] items-center justify-center gap-1 rounded-xl px-1 font-black ring-2 ${r.length > 2 ? 'text-base' : 'text-2xl'} ${on ? g.on : g.off}`}>
                    {r}{on && <Check size={18} className="shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <select aria-label="其他階級" value={OTHERS.includes(value as typeof OTHERS[number]) ? value : ''} onChange={(e) => e.target.value && pick(e.target.value)}
        className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm">
        <option value="">上面沒有？其他階級（將官、舊寫法）</option>
        {OTHERS.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
    </div>
  );
}
