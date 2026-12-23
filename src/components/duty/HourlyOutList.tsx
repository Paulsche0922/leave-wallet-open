export interface HourlyOutItem { key: string; name: string; department: string; clock: string; official?: boolean; reason?: string }

/** 洽公與只出去幾小時的人：另外列出，不混在「休假」名單裡 */
export default function HourlyOutList({ items, className = '' }: { items: readonly HourlyOutItem[]; className?: string }) {
  if (items.length === 0) return null;
  return (
    <div className={`rounded-2xl bg-sky-50 p-3 ring-2 ring-sky-300 ${className}`} data-testid="hourly-out-list">
      <div className="text-sm font-black text-sky-950">💼 洽公／外出 {items.length} 人（不是休假）</div>
      <ul className="mt-1.5 space-y-1">
        {items.map((i) => (
          <li key={i.key} className="flex flex-wrap items-center justify-between gap-1 rounded-xl bg-white px-2.5 py-2 ring-1 ring-sky-200">
            <span className="text-base font-black text-stone-900">{i.official ? '💼 洽公' : '⏱ 外出'}｜{i.department}・{i.name}</span>
            <span className="text-sm font-black text-sky-800">{i.clock}</span>
            {i.reason && <span className="w-full break-words text-sm font-bold text-stone-700">事由：{i.reason}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
