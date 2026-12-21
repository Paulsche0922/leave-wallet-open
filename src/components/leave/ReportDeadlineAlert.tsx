import { AlertTriangle } from 'lucide-react';
import { go } from '../../hooks/useHashRoute';
import { useNowTick } from '../../hooks/useOverdueAutoFill';
import type { WeeklyScheduleEntry } from '../../types/models';
import { AUTO_FALLBACK_LABEL, REPORT_DEADLINE_HOURS, reportCountdown } from '../../utils/autoLeaveFallbackEngine';

const md = (d: string | null) => (d ? d.slice(5).replace('-', '/') : '');

/** 首頁置頂警告：連長核定的休假還沒回報假別，24 小時內沒填就自動扣假 */
export default function ReportDeadlineAlert({ entries }: { entries: readonly WeeklyScheduleEntry[] }) {
  const nowMs = useNowTick(60000);
  const list = entries.filter((s) => s.status === 'APPROVED');
  if (list.length === 0) return null;
  return (
    <button
      type="button" onClick={() => go('calendar')} data-testid="report-deadline-alert"
      className="tap block w-full rounded-2xl bg-red-50 p-3 text-left ring-2 ring-red-500 active:scale-[0.99]"
    >
      <div className="flex items-center gap-2 text-base font-black text-red-800">
        <AlertTriangle size={22} className="shrink-0" />⚠️ 休假還沒回報假別，{REPORT_DEADLINE_HOURS} 小時內沒填就自動扣假！
      </div>
      <ul className="mt-1.5 space-y-1">
        {list.map((s) => {
          const c = reportCountdown(s, nowMs);
          return (
            <li key={s.id} className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-red-200">
              <span className="font-bold text-stone-900">{md(s.leaveStartDate)}～{md(s.leaveEndDate)}・平日 {s.nonRegularDays} 日</span>
              {c.deadlineMs !== null && (
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-black ${c.overdue ? 'bg-red-600 text-white' : 'bg-amber-200 text-amber-950'}`}>
                  {c.overdue ? '已逾時・將自動扣' : c.text}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-1.5 text-xs font-semibold text-red-800">
        沒填就依「{AUTO_FALLBACK_LABEL}」順序直接扣你的假，存款不夠就記成預假（欠部隊假）。👉 點這裡去填
      </div>
    </button>
  );
}
