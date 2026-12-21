import type { WalletYearSlot } from '../../utils/walletEngine';

interface Props {
  slots: readonly [WalletYearSlot, WalletYearSlot, WalletYearSlot];
  value: number;
  onChange: (year: number) => void;
}

/**
 * 「我的存摺」專屬三格年度切換列（去年｜今年｜明年）：
 * - 固定等寬三格（grid-cols-3），預設選中中間的「今年」。
 * - 當「去年」早於 2026（例如今年為 2026 時，2025 不列入選項），左格留空不渲染年份或按鈕，
 *   中間維持「2026 今年」、右邊維持「2027 明年」；跨入 2027/1/1 後自動呈現「2026 去年｜2027 今年｜2028 明年」。
 */
export default function WalletThreeYearBar({ slots, value, onChange }: Props) {
  return (
    <div
      role="tablist"
      aria-label="年度"
      data-testid="wallet-three-year-bar"
      className="grid grid-cols-3 gap-1 rounded-2xl bg-stone-200 p-1"
    >
      {slots.map((slot) => {
        const testId = `wallet-year-slot-${slot.position.toLowerCase()}`;
        if (slot.year === null) {
          return (
            <div
              key={slot.position}
              data-testid={testId}
              aria-hidden="true"
              className="min-h-[44px] rounded-xl"
            />
          );
        }
        const selected = slot.year === value;
        return (
          <button
            key={slot.position}
            type="button"
            role="tab"
            data-testid={testId}
            aria-selected={selected}
            onClick={() => onChange(slot.year!)}
            className={`tap flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl px-2 text-sm font-bold ${
              selected ? 'bg-white text-brand-800 shadow' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            {slot.displayLabel}
          </button>
        );
      })}
    </div>
  );
}
