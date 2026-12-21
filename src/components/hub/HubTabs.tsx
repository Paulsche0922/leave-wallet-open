import type { ReactNode } from 'react';
import { LayoutGrid } from 'lucide-react';
import { go, type Route } from '../../hooks/useHashRoute';

export interface HubTab { key: string; label: string; show: boolean; render: () => ReactNode; icon?: ReactNode; desc?: string; badge?: number }

/** 合併頁共用：上方大圖示方塊切換分頁（以網址 #/{route}/{tab} 記住目前分頁，重新整理或分享連結都停在同一分頁） */
export default function HubTabs({ route, tabs, current, ariaLabel }: { route: Route; tabs: HubTab[]; current: string | null; ariaLabel: string }) {
  const visible = tabs.filter((t) => t.show);
  const active = visible.find((t) => t.key === current) ?? visible[0];
  if (!active) return null;
  return (
    <div className="space-y-3">
      {visible.length > 1 && (
        <div role="tablist" aria-label={ariaLabel} className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid={`hub-tiles-${route}`}>
          {visible.map((t) => {
            const on = t.key === active.key;
            return (
              <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => go(route, t.key)} data-testid={`hub-tile-${t.key}`}
                className={`flex min-h-[84px] flex-col justify-between rounded-2xl p-3 text-left ring-2 transition ${on ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-900 ring-stone-200 active:bg-stone-100'}`}>
                <span className="flex w-full items-center justify-between">
                  {t.icon ?? <LayoutGrid size={22} />}
                  {!!t.badge && <span className="min-w-[2rem] rounded-full bg-red-600 px-2 text-center text-base font-black text-white">{t.badge}</span>}
                </span>
                <span>
                  <span className="block text-base font-black leading-tight">{t.label}</span>
                  {t.desc && <span className={`block text-[11px] font-semibold ${on ? 'text-brand-100' : 'text-stone-500'}`}>{t.desc}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <div key={active.key} className="space-y-4">{active.render()}</div>
    </div>
  );
}
