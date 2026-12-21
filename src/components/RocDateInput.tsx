import { useEffect, useRef, useState } from 'react';
import type { YMD } from '../types/models';
import { daysInParts, joinYmd, rocDateText, ROC_OFFSET, splitYmd, type DateParts } from '../utils/rocDate';
import { currentYearTaipei } from '../utils/taipeiTime';

const two = (n: number) => String(n).padStart(2, '0');

/** 民國年／月／日三格選單：年份同時寫民國與西元，不用自己換算；三格選完才算填好 */
export default function RocDateInput({ label, value, onChange, yearsBack, yearsAhead, newestFirst = false, invalid = false }: {
  label: string; value: YMD; onChange: (v: YMD) => void; yearsBack: number; yearsAhead: number; newestFirst?: boolean; invalid?: boolean;
}) {
  const [parts, setParts] = useState<DateParts>(() => splitYmd(value));
  const sent = useRef(value);
  // 外部換人／清空時才同步；自己選到一半（送出空值）不能被清掉
  useEffect(() => { if (value !== sent.current) { sent.current = value; setParts(splitYmd(value)); } }, [value]);
  const pick = (patch: Partial<DateParts>) => {
    const next = { ...parts, ...patch };
    if (next.d && Number(next.d) > daysInParts(next)) next.d = ''; // 例：2/30 → 請重選日，不自動改日期
    setParts(next);
    const v = joinYmd(next);
    if (v !== sent.current) { sent.current = v; onChange(v); }
  };
  const cur = currentYearTaipei();
  const years = Array.from({ length: yearsBack + yearsAhead + 1 }, (_, i) => cur - yearsBack + i);
  if (parts.y && !years.includes(Number(parts.y))) { years.push(Number(parts.y)); years.sort((a, b) => a - b); }
  if (newestFirst) years.reverse();
  const done = joinYmd(parts);
  // 不放下拉箭頭、縮小內距：窄手機上三格的字才不會被切掉
  const cls = (empty: boolean) => `tap h-11 w-full min-w-0 appearance-none rounded-xl border px-1 text-center text-base font-bold text-stone-900 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100 ${invalid && empty ? 'border-red-400 bg-red-50' : 'border-stone-300 bg-white'}`;
  return (
    <div role="group" aria-label={label}>
      <div className="grid grid-cols-[2fr_1fr_1fr] gap-1.5">
        <select aria-label={`${label}：年`} className={cls(!parts.y)} value={parts.y} onChange={(e) => pick({ y: e.target.value })}>
          <option value="">民國年 ▾</option>
          {years.map((y) => <option key={y} value={y}>{y - ROC_OFFSET} 年（{y}）</option>)}
        </select>
        <select aria-label={`${label}：月`} className={cls(!parts.m)} value={parts.m} onChange={(e) => pick({ m: e.target.value })}>
          <option value="">月 ▾</option>
          {Array.from({ length: 12 }, (_, i) => <option key={i} value={two(i + 1)}>{i + 1} 月</option>)}
        </select>
        <select aria-label={`${label}：日`} className={cls(!parts.d)} value={parts.d} onChange={(e) => pick({ d: e.target.value })}>
          <option value="">日 ▾</option>
          {Array.from({ length: daysInParts(parts) }, (_, i) => <option key={i} value={two(i + 1)}>{i + 1} 日</option>)}
        </select>
      </div>
      {done && <div className="mt-1 text-xs font-bold text-emerald-700">✓ {rocDateText(done)}</div>}
    </div>
  );
}
