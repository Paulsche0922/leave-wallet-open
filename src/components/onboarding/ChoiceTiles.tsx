import { Check } from 'lucide-react';

/** 大圖示二選一；value 為 null 代表還沒選（紅框提醒，不替人預選） */
export default function ChoiceTiles<T extends string>({ label, value, options, onPick, big = false }: {
  label: string; value: T | null; options: readonly { value: T; icon: string; title: string; desc?: string }[]; onPick: (v: T) => void; big?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-2">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} onClick={() => onPick(o.value)}
            className={`flex ${big ? 'min-h-[112px]' : 'min-h-[76px]'} flex-col items-center justify-center gap-0.5 rounded-2xl p-2 text-center ring-2 ${on ? 'bg-brand-700 text-white ring-brand-800' : value === null ? 'bg-white text-stone-900 ring-red-400' : 'bg-white text-stone-600 ring-stone-200'}`}>
            {big && <span aria-hidden="true" className="text-3xl leading-tight">{o.icon}</span>}
            <span className={`flex items-center gap-1 font-black ${big ? 'text-xl' : 'text-base'}`}>{!big && <span aria-hidden="true">{o.icon}</span>}{o.title}{on && <Check size={18} />}</span>
            {o.desc && <span className={`${big ? 'text-xs' : 'text-[11px]'} font-semibold ${on ? 'text-white/90' : 'text-stone-500'}`}>{o.desc}</span>}
          </button>
        );
      })}
    </div>
  );
}
