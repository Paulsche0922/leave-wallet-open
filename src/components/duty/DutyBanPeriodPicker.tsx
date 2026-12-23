import { useState } from 'react';
import type { YMD } from '../../types/models';
import { dateList, MAX_RANGE_DAYS, rangeLabel } from '../../utils/dutyRange';
import { addDaysYmd } from '../../utils/taipeiTime';
import { Input } from '../ui';

const PRESETS = [['只有今晚', 1], ['一週', 7], ['一個月', 30]] as const;

/** 勤務要管制幾天：快選，或自己選到哪天 */
export default function DutyBanPeriodPicker({ from, until, onChange }: { from: YMD; until: YMD; onChange: (v: YMD) => void }) {
  const [custom, setCustom] = useState(false);
  const days = dateList(from, until).length;
  const cls = (on: boolean) => `min-h-[44px] rounded-xl px-1 text-sm font-black ring-2 ${on ? 'bg-amber-700 text-white ring-amber-800' : 'bg-white text-stone-800 ring-stone-200'}`;
  return (
    <div className="space-y-1.5" data-testid="duty-ban-period">
      <div className="text-sm font-black text-stone-800">這個勤務做幾天？{days > 1 && <span className="text-amber-800">　{rangeLabel(dateList(from, until))}</span>}</div>
      <div className="grid grid-cols-4 gap-1.5">
        {PRESETS.map(([label, n]) => (
          <button key={label} type="button" aria-pressed={!custom && days === n} className={cls(!custom && days === n)}
            onClick={() => { setCustom(false); onChange(addDaysYmd(from, n - 1)); }}>{label}</button>
        ))}
        <button type="button" aria-pressed={custom} className={cls(custom)} onClick={() => setCustom(true)}>選日期</button>
      </div>
      {custom && (
        <label className="block text-sm font-bold text-stone-700">做到哪一天
          <Input type="date" aria-label="勤務做到哪一天" min={from} max={addDaysYmd(from, MAX_RANGE_DAYS - 1)} value={until} onChange={(e) => e.target.value >= from && onChange(e.target.value)} />
        </label>
      )}
    </div>
  );
}
