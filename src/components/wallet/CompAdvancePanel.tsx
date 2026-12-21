import type { ReactNode } from 'react';
import { HandCoins, PiggyBank, Plane, ShieldCheck } from 'lucide-react';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import type { CompAdvanceLedger } from '../../utils/walletEngine';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * 補假／預假一本帳（圖示面板）：
 * ＋ 留守換來的補假、期初補假；－ 休掉的補假、預假（多放的假）。
 * 結果 ＋N＝還有 N 日補假可休；－N＝多放了 N 日（欠預假），要排留守還。
 */
export default function CompAdvancePanel({ ledger }: { ledger: CompAdvanceLedger }) {
  const { net } = ledger;
  const items: { key: string; icon: ReactNode; label: string; days: number; sign: 1 | -1 }[] = [
    { key: 'stay', icon: <ShieldCheck size={20} />, label: '留守換補假', days: ledger.stayDays, sign: 1 },
    { key: 'compOpen', icon: <PiggyBank size={20} />, label: '期初補假', days: ledger.compOpening, sign: 1 },
    { key: 'compUsed', icon: <Plane size={20} />, label: '已休補假', days: ledger.compUsed, sign: -1 },
    { key: 'advOpen', icon: <HandCoins size={20} />, label: '期初欠預假', days: ledger.advOpening, sign: -1 },
    { key: 'advUsed', icon: <HandCoins size={20} />, label: '已休預假', days: ledger.advUsed, sign: -1 },
  ];
  const shown = items.filter((i) => i.days > 0);
  const pal = getLeaveBlockPalette(net < 0 ? 'ADVANCE' : 'COMPENSATORY');

  return (
    <div className={`mb-2 rounded-2xl p-3 ring-1 ${pal.blockCls}`} data-testid="comp-advance-panel">
      <div className="flex items-center gap-3" data-testid="comp-advance-net">
        <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-2xl font-black ${pal.swatchCls}`}>{net < 0 ? '預' : '補'}</span>
        <div className="min-w-0 flex-1">
          <div className="text-lg font-black leading-tight">{net < 0 ? '預假（多放的假）' : '補假'}</div>
          <div className="mt-0.5 text-xs font-semibold opacity-75">
            {net > 0 && '補假可休，含留守換來的'}
            {net < 0 && '要排留守還給部隊'}
            {net === 0 && '沒有補假，也不欠假'}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[11px] font-bold opacity-75">{net < 0 ? '目前欠' : '剩餘'}</div>
          <div className={`text-3xl font-black leading-none tabular-nums ${net < 0 ? 'text-red-600' : ''}`}>{fmt(Math.abs(net))}<span className="ml-0.5 text-sm">日</span></div>
        </div>
      </div>
      {shown.length > 0 && (
        <ul className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {shown.map((i) => (
            <li key={i.key} data-testid={`comp-advance-${i.key}`}
              className={`flex items-center gap-2 rounded-xl bg-white/70 p-2 ring-1 ring-black/5 ${i.sign > 0 ? '' : 'opacity-80'}`}>
              {i.icon}
              <div className="min-w-0">
                <div className="text-[11px] font-semibold opacity-80">{i.label}</div>
                <div className="text-base font-black tabular-nums">{i.sign > 0 ? '+' : '−'}{fmt(i.days)} 日</div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] opacity-70">留守 1 日＝補假 1 日，會先還掉欠的預假；慰假、榮譽假、補假都休完還要放，就是預假。</p>
    </div>
  );
}
