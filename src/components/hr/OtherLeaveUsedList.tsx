import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import type { LeaveType } from '../../types/models';
import type { OpeningEntryRow } from '../../hooks/useOpeningEntryRows';

const half = (n: number) => Math.max(0, Math.min(999, Math.round(n * 2) / 2));

/**
 * 其他人事總處假別（事、病、婚、喪、產、陪產、祭儀、公、結訓…）：照紙本假卡填寫。
 * - 有額度的假別（事、病、身心、婚、喪…）：填「剩幾天」（跟紙本假卡一樣），系統換算成已請 = 額度 − 剩餘。
 * - 沒有固定額度的（家庭照顧、陪產、公假、結訓）：填「今年已請幾天」。
 */
export default function OtherLeaveUsedList({ row, value, onChange }: {
  row: OpeningEntryRow; value: Partial<Record<LeaveType, number>>; onChange: (t: LeaveType, n: number) => void;
}) {
  return (
    <section className="space-y-1.5 rounded-2xl bg-stone-50 p-2.5 ring-1 ring-stone-200" data-testid="opening-other-types">
      <h4 className="text-sm font-black text-stone-800">其他假別：照紙本假卡填「剩幾天」</h4>
      <p className="text-[11px] text-stone-500">有額度的假別填<b>剩餘天數</b>（沒請過就是額度，例如事假剩 7）；沒有額度的（家庭照顧、陪產、公假、結訓）填<b>今年已請幾天</b>，沒請過保持 0。</p>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {row.otherTypes.map(({ type, icon }) => {
          const used = value[type] ?? row.used[type] ?? 0;
          const q = row.quota[type];
          const byRemain = q != null;
          // 有額度：畫面顯示／輸入剩餘，存回已請 = 額度 − 剩餘（剩餘不超過額度、不小於 0）
          const v = byRemain ? half(q - used) : used;
          const commit = (n: number) => onChange(type, byRemain ? half(q - Math.min(q, half(n))) : half(n));
          const word = byRemain ? '剩餘' : '已請';
          return (
            <div key={type} className="flex items-center gap-2 rounded-xl bg-white p-2 ring-1 ring-stone-200">
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg text-lg font-black ${getLeaveBlockPalette(type).swatchCls}`}>{icon}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-black text-stone-900">{LEAVE_TYPES[type].label}</div>
                <div className="truncate text-[10px] text-stone-500">{byRemain ? `額度 ${q}・填剩幾天` : '填已請幾天'}・App 已請 {row.used[type] ?? 0}</div>
              </div>
              <button type="button" aria-label={`${LEAVE_TYPES[type].label}${word}減 0.5`} onClick={() => commit(v - 0.5)} className="tap grid h-11 w-11 place-items-center rounded-xl bg-stone-100"><Minus size={18} /></button>
              <NumBox label={`${LEAVE_TYPES[type].label}${byRemain ? '剩餘天數' : '今年已請天數'}`} value={v} onCommit={commit} />
              <button type="button" aria-label={`${LEAVE_TYPES[type].label}${word}加 0.5`} onClick={() => commit(v + 0.5)} className="tap grid h-11 w-11 place-items-center rounded-xl bg-brand-100 text-brand-800"><Plus size={18} /></button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function NumBox({ label, value, onCommit }: { label: string; value: number; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  return (
    <input aria-label={label} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)}
      onBlur={() => { const n = Number(text); const v = Number.isFinite(n) ? half(n) : value; setText(String(v)); onCommit(v); }}
      className="h-11 w-14 rounded-xl text-center text-lg font-black ring-2 ring-stone-300 focus:ring-brand-600" />
  );
}
