import type { AbsencePeriod, YMD } from '../../types/models';
import { computeComfortLeaveCKPage } from '../../utils/comfortLeaveEngine';
import { reenlistFromBreak } from '../../utils/reenlistEngine';
import { rocDateText } from '../../utils/rocDate';
import { currentYearTaipei } from '../../utils/taipeiTime';

const roc = (d: YMD) => rocDateText(d).split('（')[0];

/** 再入營三個日期＋算出來的年資與慰勞假；checklist＝核定者要對哪幾份文件 */
export default function ReenlistTimeline({ commissionDate, periods, checklist = false }: {
  commissionDate: YMD | null; periods: readonly AbsencePeriod[]; checklist?: boolean;
}) {
  const brk = periods.find((p) => p.kind === 'SUSPENSION_BREAK');
  if (!brk || !commissionDate) return null;
  const a = reenlistFromBreak(brk);
  const y = currentYearTaipei();
  const calc = (year: number) => computeComfortLeaveCKPage({ targetYear: year, commissionDate, absencePeriods: periods });
  const next = calc(y + 1);
  const rows: [string, YMD, string][] = [
    ['① 第一次志願役', commissionDate, '任官令／志願役核定令'],
    ['② 第一次退伍', a.dischargeDate, '退伍令'],
    ['③ 再入營', a.reentryDate, '再入營人事命令'],
  ];
  return (
    <div className="rounded-xl bg-sky-50 p-2.5 text-xs text-stone-800 ring-1 ring-sky-200" data-testid="reenlist-timeline">
      <div className="mb-1 text-sm font-black">🔁 退伍後再入營</div>
      <ul className="space-y-1">
        {rows.map(([label, d, docName]) => (
          <li key={label}>
            <b>{label}</b>：{roc(d)}（{d.slice(0, 4)}）
            {checklist && <span className="block pl-4 font-semibold text-amber-800">☐ 對「{docName}」上的日期</span>}
          </li>
        ))}
      </ul>
      <div className="mt-1.5 border-t border-sky-200 pt-1.5">
        扣掉離開的 <b>{next.deductedBreakMonths} 個月</b>，年資 <b>{next.seniorityText}</b>（算到今年底）。<br />
        慰勞假：{y} 年 <b>{calc(y).finalDays} 日</b>、{y + 1} 年 <b>{next.finalDays} 日</b>
      </div>
    </div>
  );
}
