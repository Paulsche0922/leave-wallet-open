import { useState } from 'react';
import { OFFICIAL_PLACES } from '../../utils/officialPlace';
import { Input } from '../ui';

/** 洽公地點：大按鈕快選，不在清單裡按「其他」自己打 */
export default function OfficialPlacePicker({ place, onPick }: { place: string; onPick: (v: string) => void }) {
  const [other, setOther] = useState(() => place !== '' && !OFFICIAL_PLACES.includes(place));
  const cls = (on: boolean) => `min-h-[52px] rounded-xl px-1 text-base font-black ring-2 ${on ? 'bg-sky-800 text-white ring-sky-900' : 'bg-white text-stone-800 ring-stone-300'}`;
  return (
    <div className="space-y-1.5" data-testid="official-place">
      <div className="text-sm font-black text-stone-800">洽公地點（必選）</div>
      <div className="grid grid-cols-2 gap-1.5">
        {OFFICIAL_PLACES.map((p) => (
          <button key={p} type="button" aria-pressed={!other && place === p} className={cls(!other && place === p)}
            onClick={() => { setOther(false); onPick(p); }}>{p}</button>
        ))}
        <button type="button" aria-pressed={other} className={cls(other)} onClick={() => { setOther(true); onPick(''); }}>其他</button>
      </div>
      {other && <Input aria-label="其他洽公地點" value={place} maxLength={20} placeholder="打地點名稱" onChange={(e) => onPick(e.target.value.replace(/[【】]/g, ''))} />}
    </div>
  );
}
