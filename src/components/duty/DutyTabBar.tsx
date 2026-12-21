import type { ReactNode } from 'react';

export type DutyTab = 'overview' | 'clock' | 'nightout' | 'report' | 'rollcall' | 'week';

export interface DutyTabItem<T extends string = DutyTab> { id: T; icon: ReactNode; label: string; count?: number; alert?: boolean }

/**
 * 值星看板底部懸浮分頁列：訊息太多時一次只看一個看板，大圖示＋數字，單手可點（≥ 44px）。
 */
export default function DutyTabBar<T extends string = DutyTab>({ items, value, onChange, label = '值星看板分頁', testPrefix = 'duty' }: {
  items: readonly DutyTabItem<T>[];
  value: T;
  onChange: (t: T) => void;
  label?: string;
  testPrefix?: string;
}) {
  return (
    <nav aria-label={label} data-testid={`${testPrefix}-tab-bar`}
      className="fixed inset-x-0 bottom-0 z-30 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1">
      <div className="mx-auto flex max-w-xl gap-1 rounded-2xl bg-stone-900/95 p-1.5 shadow-2xl ring-1 ring-black/20 backdrop-blur">
        {items.map((t) => {
          const active = t.id === value;
          return (
            <button key={t.id} type="button" onClick={() => onChange(t.id)} aria-pressed={active}
              data-testid={`${testPrefix}-tab-${t.id}`} aria-label={`${t.label}${t.count ? `（${t.count}）` : ''}`}
              className={`relative flex min-h-[56px] flex-1 flex-col items-center justify-center rounded-xl px-0.5 text-[11px] font-black transition ${
                active ? 'bg-amber-400 text-stone-950' : 'text-stone-200 active:bg-stone-700'}`}>
              <span className="text-xl leading-none">{t.icon}</span>
              <span className="mt-0.5 leading-tight">{t.label}</span>
              {t.count ? (
                <span className={`absolute -top-1.5 right-0.5 min-w-[20px] rounded-full px-1 text-[11px] font-black leading-5 ring-2 ring-stone-900 ${
                  t.alert ? 'bg-red-600 text-white' : 'bg-white text-stone-900'}`}>{t.count > 99 ? '99+' : t.count}</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
