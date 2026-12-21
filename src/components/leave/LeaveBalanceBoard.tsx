import { Wallet } from 'lucide-react';
import type { LeaveType } from '../../types/models';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import type { WalletRow } from '../../utils/walletEngine';

const BOARD_TYPES: { t: LeaveType; label: string }[] = [
  { t: 'COMFORT', label: '慰假' },
  { t: 'COMPENSATORY', label: '補假' },
  { t: 'HONOR', label: '榮譽假' },
  { t: 'PERSONAL', label: '事假' },
  { t: 'ADVANCE', label: '預假' },
];

const half = (n: number) => Math.round(n * 2) / 2;

/**
 * 請假／回報頁頂端的「我可以用的假」大方塊：不用再回存摺查，直接看每種假還剩幾日；
 * 有傳 using（這次填的）時，同時顯示「這次用幾日 → 用完剩幾日」，不夠用的亮紅。
 */
export default function LeaveBalanceBoard({ rows, year, using = [] }: {
  rows: readonly WalletRow[];
  year: number;
  using?: readonly { leaveType: LeaveType; days: number }[];
}) {
  const usedNow = (t: LeaveType) => half(using.filter((u) => u.leaveType === t).reduce((a, u) => a + u.days, 0));
  return (
    <div className="rounded-2xl bg-white p-3 ring-2 ring-brand-200" data-testid="leave-balance-board">
      <div className="mb-2 flex items-center gap-1.5 text-sm font-black text-stone-900">
        <Wallet size={18} className="text-brand-700" />我可以用的假（{year} 年）
      </div>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
        {BOARD_TYPES.map(({ t, label }) => {
          const r = rows.find((x) => x.leaveType === t);
          const rem = r?.remaining ?? null;
          const now = usedNow(t);
          const pal = getLeaveBlockPalette(t);
          if (t === 'ADVANCE') {
            const owe = Math.max(0, rem ?? 0);
            return (
              <div key={t} data-testid={`balance-${t}`} className={`flex flex-col items-center justify-center rounded-xl px-1.5 py-2 ring-1 ${pal.blockCls}`}>
                <span className="text-xs font-black">{label}</span>
                <span className="text-[11px] font-bold">已欠</span>
                <span className="text-2xl font-black leading-none">{owe}<span className="ml-0.5 text-xs">日</span></span>
                {now > 0 && <span className="mt-1 rounded bg-white/80 px-1 text-[11px] font-black text-red-700">這次再欠 {now}</span>}
              </div>
            );
          }
          const left = rem === null ? (t === 'PERSONAL' ? 7 : 0) : Math.max(0, rem);
          const after = half(left - now);
          const empty = left <= 0;
          return (
            <div key={t} data-testid={`balance-${t}`}
              className={`flex flex-col items-center justify-center rounded-xl px-1.5 py-2 ring-1 ${empty ? 'bg-stone-100 text-stone-400 ring-stone-200' : pal.blockCls}`}>
              <span className="text-xs font-black">{label}</span>
              <span className="text-[11px] font-bold">{empty ? '沒有了' : '還剩'}</span>
              <span className="text-2xl font-black leading-none">{left}<span className="ml-0.5 text-xs">日</span></span>
              {t === 'PERSONAL' && <span className="text-[10px] font-bold opacity-80">年度 7 日</span>}
              {now > 0 && (
                <span className={`mt-1 rounded px-1 text-[11px] font-black ${after < 0 ? 'bg-red-600 text-white' : 'bg-white/80 text-stone-800'}`}>
                  {after < 0 ? `不夠 ${-after} 日` : `這次 ${now} → 剩 ${after}`}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-2 rounded-lg bg-brand-50 px-2 py-1.5 text-xs font-black text-brand-900">
        建議順序：慰假 → 補假 → 榮譽假，都用完才用事假或預假（預假＝先借部隊的假，之後要還）
      </div>
    </div>
  );
}
