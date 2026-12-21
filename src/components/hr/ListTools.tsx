import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { YMD } from '../../types/models';
import { addDaysYmd } from '../../utils/taipeiTime';

/**
 * 長清單工具：搜尋姓名＋時間範圍＋狀態快篩，再分頁（每次 10 筆，按「再顯示」往下展開）。
 * 不論資料多少筆，頁面一開始都只長 10 筆。
 */
export type Period = 'D7' | 'D30' | 'D90' | 'ALL';
const PERIODS: { key: Period; label: string; days: number | null }[] = [
  { key: 'D7', label: '近 7 天', days: 7 },
  { key: 'D30', label: '近 30 天', days: 30 },
  { key: 'D90', label: '近 3 個月', days: 90 },
  { key: 'ALL', label: '全部', days: null },
];

/** 日期在範圍內（往後的日期，例如下週排休，一律算在內） */
export function inPeriod(date: YMD | null | undefined, period: Period, today: YMD): boolean {
  const p = PERIODS.find((x) => x.key === period)!;
  if (p.days === null || !date) return true;
  return date >= addDaysYmd(today, -p.days);
}

export function matchQuery(text: string, q: string): boolean {
  const k = q.trim();
  return !k || text.includes(k);
}

const chipCls = (on: boolean) => `min-h-[36px] rounded-full px-3 text-xs font-bold ring-1 transition ${on ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-700 ring-stone-300 active:bg-stone-100'}`;

export function FilterBar<S extends string>({
  query, onQuery, period, onPeriod, statuses, status, onStatus, testId,
}: {
  query: string; onQuery: (v: string) => void;
  period: Period; onPeriod: (p: Period) => void;
  statuses?: readonly { key: S; label: string; count: number }[]; status?: S; onStatus?: (s: S) => void;
  testId?: string;
}) {
  return (
    <div className="space-y-2" data-testid={testId}>
      <label className="flex min-h-[44px] items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-stone-300">
        <Search size={16} className="text-stone-400" />
        <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="搜尋姓名、排組" aria-label="搜尋姓名"
          className="w-full bg-transparent text-sm outline-none" data-testid={testId ? `${testId}-search` : undefined} />
      </label>
      <div className="flex flex-wrap gap-1.5">
        {PERIODS.map((p) => (
          <button key={p.key} type="button" aria-pressed={period === p.key} className={chipCls(period === p.key)} onClick={() => onPeriod(p.key)}
            data-testid={testId ? `${testId}-period-${p.key}` : undefined}>{p.label}</button>
        ))}
      </div>
      {statuses && onStatus && (
        <div className="flex flex-wrap gap-1.5">
          {statuses.map((s) => (
            <button key={s.key} type="button" aria-pressed={status === s.key} className={chipCls(status === s.key)} onClick={() => onStatus(s.key)}
              data-testid={testId ? `${testId}-status-${s.key}` : undefined}>{s.label} {s.count}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 分頁：先顯示 size 筆；條件一變就回到第一頁 */
export function usePager<T>(items: readonly T[], size = 10, resetKey = ''): { shown: readonly T[]; more: ReactNode } {
  const [n, setN] = useState(size);
  useEffect(() => { setN(size); }, [resetKey, size]);
  const shown = useMemo(() => items.slice(0, n), [items, n]);
  const left = items.length - shown.length;
  const more = left > 0 ? (
    <button type="button" onClick={() => setN((x) => x + size)} data-testid="pager-more"
      className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-1 rounded-xl bg-stone-100 text-sm font-bold text-stone-700 active:bg-stone-200">
      <ChevronDown size={16} />再顯示 {Math.min(size, left)} 筆（還有 {left} 筆）
    </button>
  ) : null;
  return { shown, more };
}
