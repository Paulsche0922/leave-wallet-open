import { compareDepartment } from '../../utils/departmentOrder';
export interface PersonTile {
  id: string;
  dept: string;
  rank: string;
  name: string;
  /** 格子下方小字（如：已排、禁足、有外宿） */
  tag?: string;
  disabled?: boolean;
  /** 灰色（已處理）但還能點；不列入全選 */
  locked?: boolean;
  /** 等使用者再點一下確認 */
  armed?: boolean;
  title?: string;
}


/**
 * 依排組分區的「人員格子」：一人一格（階級＋姓名），點一下選取／取消，每組可一鍵全選；人數不設上限。
 */
export default function PersonTileGrid({
  tiles, checkedIds, onToggle, ariaPrefix = '勾選', testIdPrefix = 'person-tile-', testId, single = false,
}: {
  tiles: readonly PersonTile[];
  checkedIds: ReadonlySet<string>;
  onToggle: (id: string) => void;
  ariaPrefix?: string;
  testIdPrefix?: string;
  testId?: string;
  /** 單選（不顯示每組全選） */
  single?: boolean;
}) {
  const groups = new Map<string, PersonTile[]>();
  for (const t of tiles) {
    const d = t.dept || '未分組';
    groups.set(d, [...(groups.get(d) ?? []), t]);
  }
  return (
    <div className="space-y-3" data-testid={testId}>
      {[...groups.entries()].sort(([a], [b]) => compareDepartment(a, b)).map(([dept, people]) => {
        const selectable = people.filter((t) => !t.disabled && !t.locked);
        const picked = people.filter((t) => checkedIds.has(t.id)).length;
        const allOn = selectable.length > 0 && selectable.every((t) => checkedIds.has(t.id));
        return (
          <section key={dept} className="rounded-xl bg-stone-50 p-2.5 ring-1 ring-stone-200" data-testid={`tile-dept-${dept}`}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-black text-stone-900">{dept}<span className="ml-1.5 text-xs font-bold text-stone-500">{single ? `${people.length} 人` : `已選 ${picked}／${people.length}`}</span></span>
              {!single && <button type="button" disabled={selectable.length === 0}
                onClick={() => selectable.filter((t) => checkedIds.has(t.id) === allOn).forEach((t) => onToggle(t.id))}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-black ring-1 disabled:opacity-40 ${allOn ? 'bg-white text-stone-700 ring-stone-300' : 'bg-brand-800 text-white ring-brand-800'}`}>
                {allOn ? '取消此組' : '全選此組'}
              </button>}
            </div>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 lg:grid-cols-6">
              {people.map((t) => {
                const on = checkedIds.has(t.id);
                const tag = t.tag ?? (on ? '✓ 已選' : '');
                return (
                  <button key={t.id} type="button" data-testid={`${testIdPrefix}${t.id}`} disabled={t.disabled}
                    aria-pressed={on} aria-label={`${ariaPrefix} ${t.rank} ${t.name}`} title={t.title}
                    onClick={() => onToggle(t.id)}
                    className={`flex min-h-[64px] touch-manipulation flex-col items-center justify-center rounded-xl px-1 py-1.5 text-center ring-2 transition ${
                      t.armed ? 'bg-red-600 text-white ring-red-800'
                        : t.locked ? 'bg-stone-200 text-stone-600 ring-transparent'
                        : t.disabled ? 'cursor-not-allowed bg-stone-200 text-stone-500 ring-transparent'
                        : on ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-900 ring-stone-200'}`}>
                    <span className={`text-[10px] font-bold ${t.armed ? 'text-red-100' : on ? 'text-brand-100' : 'text-stone-500'}`}>{t.rank}</span>
                    <span className="text-sm font-black leading-tight">{t.name}</span>
                    {tag && <span className={`mt-0.5 text-[10px] font-black ${on || t.armed ? 'text-white' : t.disabled || t.locked ? 'text-stone-600' : 'text-amber-700'}`}>{on && t.tag ? `✓ ${t.tag}` : tag}</span>}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
