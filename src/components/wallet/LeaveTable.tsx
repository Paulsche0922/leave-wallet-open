import type { WalletRow } from '../../utils/walletEngine';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import { Badge, fmtDays } from '../ui';

/** 假別大圖示字（和請假選單同一套） */
export const LEAVE_ICON_CHAR: Partial<Record<string, string>> = {
  COMFORT: '慰', COMPENSATORY: '補', ADVANCE: '預', PERSONAL: '事', HONOR: '榮', OFFICIAL: '公', INDIGENOUS: '祭',
  SICK: '病', MARRIAGE: '婚', BEREAVEMENT: '喪', FAMILY_CARE: '家', MENTAL_HEALTH: '心', MENSTRUAL: '生',
  MATERNITY: '產', PRENATAL: '檢', PATERNITY: '陪', TRAINING_END: '訓',
};

/**
 * 手機大字假別卡：每種假別同一個版型、同樣字級，用假別顏色區分（和月曆、請假選單同色）。
 * 右邊大字＝剩餘（預假顯示目前欠），下面小字＝期初、已用。休假只計日數、不計次數。
 */
export default function LeaveTable({ rows }: { rows: WalletRow[] }) {
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {rows.map((r) => <LeaveCard key={r.leaveType} r={r} />)}
    </ul>
  );
}

export function LeaveCard({ r }: { r: WalletRow }) {
  const pal = getLeaveBlockPalette(r.leaveType);
  const isAdv = r.leaveType === 'ADVANCE';
  const warn = isAdv ? (r.remaining ?? 0) > 0 : (r.remaining ?? 0) < 0;
  return (
    <li className={`rounded-2xl p-3 ring-1 ${pal.blockCls}`} data-testid={`leave-${r.leaveType}`}>
      <div className="flex items-center gap-3">
        <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-2xl font-black ${pal.swatchCls}`}>{LEAVE_ICON_CHAR[r.leaveType] ?? r.label.slice(0, 1)}</span>
        <div className="min-w-0 flex-1">
          <div className="text-lg font-black leading-tight">{r.label}</div>
          <div className="mt-0.5 text-xs font-semibold opacity-75">
            {isAdv ? '期初欠' : '期初'} {fmtDays(r.opening)}・已用 {fmtDays(r.usedDays)}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[11px] font-bold opacity-75">{isAdv ? '目前欠' : '剩餘'}</div>
          <div className={`text-3xl font-black leading-none tabular-nums ${warn ? 'text-red-600' : ''}`}>
            {r.remaining === null ? '—' : fmtDays(r.remaining).replace(/\s*日$/, '')}<span className="ml-0.5 text-sm">{r.remaining === null ? '' : '日'}</span>
          </div>
        </div>
      </div>
      {r.sources.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">{r.sources.map((s) => <Badge key={s} tone={s === '正式假單' ? 'green' : 'stone'}>{s}</Badge>)}</div>
      )}
      {r.note && (
        <p className={
          r.leaveType === 'HONOR' && r.usedDays > (r.opening ?? 0)
            ? 'mt-1.5 rounded-lg bg-red-50 px-2 py-1 text-xs font-bold text-red-800'
            : r.insufficientProfile
              ? 'mt-1.5 rounded-lg bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900 ring-1 ring-amber-200'
              : 'mt-1.5 text-xs opacity-70'
        }>{r.note}</p>
      )}
    </li>
  );
}
