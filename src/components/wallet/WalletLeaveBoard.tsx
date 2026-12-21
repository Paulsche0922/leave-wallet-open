import { ChevronDown } from 'lucide-react';
import type { LeaveType } from '../../types/models';
import type { WalletYear } from '../../utils/walletEngine';
import type { FragmentPoolLine } from '../../utils/fragmentPoolEngine';
import CompAdvancePanel from './CompAdvancePanel';
import FragmentPoolPanel from './FragmentPoolPanel';
import LeaveTable from './LeaveTable';
import ComfortYearEndNotice from './ComfortYearEndNotice';

/** 主面板：大家會用到的假別；其他（病假、婚喪、產假…）摺疊，連長在後台設定額度後才出現 */
const MAIN: LeaveType[] = ['COMFORT', 'HONOR', 'PERSONAL', 'INDIGENOUS'];
const IN_PANEL: LeaveType[] = ['COMPENSATORY', 'ADVANCE'];

export default function WalletLeaveBoard({ wallet, fragment }: {
  wallet: WalletYear;
  fragment: { yearMonth: string; lines: readonly FragmentPoolLine[] } | null;
}) {
  const main = wallet.rows.filter((r) => MAIN.includes(r.leaveType));
  const others = wallet.rows.filter((r) => !MAIN.includes(r.leaveType) && !IN_PANEL.includes(r.leaveType));
  const remOf = (t: LeaveType) => wallet.rows.find((r) => r.leaveType === t)?.remaining ?? null;
  return (
    <>
      <ComfortYearEndNotice year={wallet.year} remaining={remOf('COMFORT')} />
      <div className="mb-2"><LeaveTable rows={main.filter((r) => r.leaveType === 'COMFORT')} /></div>
      <CompAdvancePanel ledger={wallet.compAdvance} />
      <LeaveTable rows={main.filter((r) => r.leaveType !== 'COMFORT')} />
      {fragment && <div className="mt-3"><FragmentPoolPanel yearMonth={fragment.yearMonth} lines={fragment.lines} /></div>}
      <details className="group mt-3 rounded-xl ring-1 ring-stone-200" data-testid="wallet-other-types">
        <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between px-3 text-sm font-black text-stone-800">
          其他假別（病假、婚喪、產假…）{others.length > 0 ? `・${others.length} 種` : ''}
          <ChevronDown size={18} className="transition group-open:rotate-180" />
        </summary>
        <div className="p-3 pt-0">
          {others.length === 0
            ? <p className="text-xs text-stone-500">連長在後台「規則」設定額度後，這裡才會出現病假、婚假、喪假等假別。</p>
            : <LeaveTable rows={others} />}
        </div>
      </details>
    </>
  );
}
