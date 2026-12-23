import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { LeaveType } from '../../types/models';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';

/** 常用假別依使用者習慣排列：慰、補、預、事、榮、公（大圖示，6 顆排兩列），其他收在下拉選單 */
const MAIN_TYPES: LeaveType[] = ['COMFORT', 'COMPENSATORY', 'ADVANCE', 'PERSONAL', 'HONOR', 'OFFICIAL'];
const ICON_CHAR: Partial<Record<LeaveType, string>> = { COMFORT: '慰', COMPENSATORY: '補', ADVANCE: '預', PERSONAL: '事', HONOR: '榮', OFFICIAL: '公' };
const GRID_COLS = ['grid-cols-1', 'grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-4', 'grid-cols-5', 'grid-cols-3'];

/** 假別大圖示按鈕：慰／補／預／事／榮，每顆顯示存摺剩餘額度；額度不夠的直接反灰不能點；其他假別收在下拉選單 */
export default function LeaveTypeChips({
  value, onPick, types, remainText, disabledReason, label = '', noteFor,
}: {
  value: LeaveType | null;
  onPick: (t: LeaveType) => void;
  /** 可選假別（主要四種以外的會放進「其他假別」） */
  types: readonly LeaveType[];
  remainText: (t: LeaveType) => string;
  /** 回傳非空字串＝此假別不可選（顯示原因） */
  disabledReason: (t: LeaveType) => string;
  label?: string;
  /** 這次要用掉多少（例：「這次 3 → 剩 2」），bad＝額度不夠亮紅 */
  noteFor?: (t: LeaveType) => { text: string; bad: boolean } | null;
}) {
  const main = MAIN_TYPES.filter((t) => types.includes(t));
  const others = types.filter((t) => !MAIN_TYPES.includes(t));
  return (
    <div className="space-y-1.5">
      <div className={`grid gap-1.5 ${GRID_COLS[main.length] ?? 'grid-cols-5'}`}>
        {main.map((t) => {
          const pal = getLeaveBlockPalette(t);
          const why = disabledReason(t);
          return (
            <button key={t} type="button" disabled={Boolean(why)} onClick={() => onPick(t)} aria-pressed={value === t}
              aria-label={`${label}${LEAVE_TYPES[t].label}`}
              className={`relative flex min-h-[92px] flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-2 font-black ring-2 transition disabled:opacity-35 ${pal.blockCls} ${value === t ? 'ring-[3px] ring-stone-900 shadow-md' : 'ring-black/5'}`}>
              {value === t && <span className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-stone-900 text-[11px] text-white">✓</span>}
              <span className={`grid h-10 w-10 place-items-center rounded-full text-xl leading-none ${pal.swatchCls}`}>{ICON_CHAR[t] ?? LEAVE_TYPES[t].label.slice(0, 1)}</span>
              <span className="text-[12px] leading-tight">{t === 'OFFICIAL' ? '洽公（公假）' : LEAVE_TYPES[t].label}</span>
              <span className="text-[11px] font-bold leading-tight opacity-80">{why || remainText(t)}</span>
              {!why && noteFor?.(t) && (
                <span data-testid={`chip-note-${t}`} className={`mt-0.5 rounded px-1 text-[11px] font-black leading-tight ${noteFor(t)!.bad ? 'bg-red-600 text-white' : 'bg-white/90 text-stone-800'}`}>{noteFor(t)!.text}</span>
              )}
            </button>
          );
        })}
      </div>
      {others.length > 0 && (
        <select aria-label={`${label}其他假別`} value={value && others.includes(value) ? value : ''}
          onChange={(e) => e.target.value && onPick(e.target.value as LeaveType)}
          className="min-h-[40px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm">
          <option value="">其他假別（病假、喪假、婚假…）</option>
          {others.map((t) => {
            const why = disabledReason(t);
            const extra = why || remainText(t);
            return <option key={t} value={t} disabled={Boolean(why)}>{LEAVE_TYPES[t].label}{extra ? `（${extra}）` : ''}</option>;
          })}
        </select>
      )}
    </div>
  );
}
