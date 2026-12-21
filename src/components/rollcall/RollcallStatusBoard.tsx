import { Check } from 'lucide-react'; import { compareDepartment } from '../../utils/departmentOrder';
import type { RosterMatchRow, RosterMatchStatus } from '../../utils/rollcallRosterMatcher';

export const STATUS_META: Record<RosterMatchStatus, { dot: string; label: string; hint: string; tile: string }> = {
  MATCHED: { dot: '🟢', label: '已對上', hint: '休假會自動帶到點名簿', tile: 'bg-emerald-50 text-emerald-950 ring-emerald-300' },
  PROPOSED: { dot: '🟡', label: '建議對上', hint: '直接按上方「對上」即可', tile: 'bg-yellow-50 text-yellow-950 ring-yellow-400' },
  NEEDS_REVIEW: { dot: '🟠', label: '同名／階級不同', hint: '選好存摺人員即可直接對上', tile: 'bg-orange-50 text-orange-950 ring-orange-300' },
  TO_CREATE: { dot: '⚪', label: '存摺沒有此人', hint: '還沒開通休假存摺；已離開本連的人點一下可移除', tile: 'bg-stone-50 text-stone-500 ring-stone-200' },
};
const ORDER: RosterMatchStatus[] = ['MATCHED', 'PROPOSED', 'NEEDS_REVIEW', 'TO_CREATE'];

/** 圖示說明：四種顏色＋人數，點一下只看該狀態 */
export function RollcallLegend({ counts, filter, onFilter }: {
  counts: Record<RosterMatchStatus, number>; filter: RosterMatchStatus | null; onFilter: (s: RosterMatchStatus | null) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2" data-testid="rollcall-legend">
      {ORDER.map((s) => (
        <button key={s} type="button" aria-pressed={filter === s} onClick={() => onFilter(filter === s ? null : s)}
          className={`min-h-[64px] rounded-2xl p-2.5 text-left ring-2 ${STATUS_META[s].tile} ${filter === s ? '!ring-brand-700' : ''}`}>
          <div className="flex items-baseline gap-1.5"><span className="text-lg">{STATUS_META[s].dot}</span><span className="text-2xl font-black">{counts[s]}</span><span className="text-sm font-black">{STATUS_META[s].label}</span></div>
          <div className="text-[11px] font-semibold opacity-80">{STATUS_META[s].hint}</div>
        </button>
      ))}
    </div>
  );
}

/** 依點名簿排組分區的人名方塊，顏色＝對應狀態；「建議對上」可點選，「已對上」可點解除，「存摺沒有此人」可點移除 */
export default function RollcallStatusBoard({ rows, picked, onToggle, onTapMatched, onTapUnknown, filter }: {
  rows: readonly RosterMatchRow[]; picked: ReadonlySet<string>; onToggle?: (rosterId: string) => void;
  onTapMatched?: (row: RosterMatchRow) => void; onTapUnknown?: (row: RosterMatchRow) => void; filter: RosterMatchStatus | null;
}) {
  const shown = filter ? rows.filter((r) => r.status === filter) : rows;
  const groups = new Map<string, RosterMatchRow[]>();
  for (const r of shown) { const k = r.roster.squad || '未分組'; groups.set(k, [...(groups.get(k) ?? []), r]); }
  if (shown.length === 0) {
    const empty: Partial<Record<RosterMatchStatus, string>> = {
      NEEDS_REVIEW: '目前沒有「同名／階級不同」的人，不用處理 👍\n有的話，上方會出現橘色框：每人一個下拉選單，選好存摺人員再按「對上」。',
      PROPOSED: '目前沒有「建議對上」的人，不用處理 👍',
    };
    return <p className="whitespace-pre-line py-4 text-center text-sm font-bold text-stone-600" data-testid="rollcall-board-empty">{(filter && empty[filter]) ?? '沒有符合的人'}</p>;
  }
  return (
    <div className="space-y-3" data-testid="rollcall-board">
      {[...groups.entries()].sort(([a], [b]) => compareDepartment(a, b)).map(([squad, list]) => (
        <div key={squad} className="rounded-2xl bg-stone-50/70 p-2.5 ring-1 ring-stone-200">
          <div className="mb-2 text-sm font-black text-stone-800">{squad} <span className="text-xs font-bold text-stone-500">{list.length} 人</span></div>
          <div className="grid grid-cols-3 gap-1.5">
            {list.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)).map((r) => {
              const pickable = r.status === 'PROPOSED' && !!onToggle;
              const unlinkable = r.status === 'MATCHED' && !!r.personId && !!onTapMatched;
              const removable = r.status === 'TO_CREATE' && !!onTapUnknown;
              const on = picked.has(r.roster.id);
              return (
                <button key={r.roster.id} type="button" disabled={!pickable && !unlinkable && !removable} aria-pressed={on} data-testid={`rc-tile-${r.roster.id}`}
                  onClick={() => (pickable ? onToggle!(r.roster.id) : unlinkable ? onTapMatched!(r) : removable ? onTapUnknown!(r) : undefined)}
                  className={`relative flex min-h-[64px] flex-col items-center justify-center rounded-xl px-1 ring-2 ${on ? 'bg-brand-700 text-white ring-brand-800' : STATUS_META[r.status].tile} disabled:cursor-default`}>
                  {on && <Check size={14} className="absolute right-1 top-1" />}
                  <span className="text-[11px] font-bold opacity-80">{r.roster.rank}</span>
                  <span className="text-sm font-black leading-tight">{r.roster.name}</span>
                  <span className="text-[10px] font-bold">{STATUS_META[r.status].dot}{STATUS_META[r.status].label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
