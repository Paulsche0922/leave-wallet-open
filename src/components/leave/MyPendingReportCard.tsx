import { Edit3 } from 'lucide-react';
import type { WeeklyScheduleEntry } from '../../types/models';
import { useNowTick } from '../../hooks/useOverdueAutoFill';
import { AUTO_FALLBACK_LABEL, REPORT_DEADLINE_HOURS, reportCountdown } from '../../utils/autoLeaveFallbackEngine';
import { Card } from '../ui';

/** 本人：連長核定的排休還沒回報假別（排表只排天數，假別由本人回報） */
export default function MyPendingReportCard({
  entries, onSelect,
}: { entries: readonly WeeklyScheduleEntry[]; onSelect: (entry: WeeklyScheduleEntry) => void }) {
  const nowMs = useNowTick(60000);
  if (entries.length === 0) return null;
  return (
    <Card title={`我的休假待回報假別（${entries.length} 筆）`}>
      <p className="mb-2 text-xs text-stone-600">
        假參排的週表只排天數，請點下面的休假自己選假別（慰假、補假、榮譽假…）。
        <b className="text-red-700">⚠️ 連長核定後 {REPORT_DEADLINE_HOURS} 小時內沒填，系統會依「{AUTO_FALLBACK_LABEL}」順序直接扣你的假，存款不夠就記成預假（欠部隊假）。</b>
      </p>
      <div className="space-y-2" data-testid="my-pending-report-list">
        {entries.map((s) => (
          <button
            key={s.id} type="button" onClick={() => onSelect(s)} aria-label={`回報假別 ${s.leaveStartDate}～${s.leaveEndDate}`}
            className="tap relative flex w-full items-center gap-3 rounded-2xl bg-amber-400 px-4 py-3 text-left text-stone-950 shadow-md ring-2 ring-amber-600 active:scale-[0.99]"
          >
            <span className="absolute -right-1 -top-1 flex h-4 w-4"><span className="absolute h-full w-full animate-ping rounded-full bg-red-500 opacity-70" /><span className="relative h-4 w-4 rounded-full bg-red-600" /></span>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white"><Edit3 size={24} /></span>
            <span className="flex-1">
              <span className="block text-base font-black">👉 點這裡{s.status === 'REJECTED_BY_HR' ? '修改後重送' : '回報假別'}</span>
              <span className="block text-xs font-bold">
                {s.leaveStartDate?.slice(5).replace('-', '/')}～{s.leaveEndDate?.slice(5).replace('-', '/')}：平日 {s.nonRegularDays} 日要選用哪種假（可一鍵自動填）
                {s.status === 'REJECTED_BY_HR' ? '・被退回補正' : ''}
              </span>
              {s.status === 'APPROVED' && reportCountdown(s, nowMs).deadlineMs !== null && (
                <span className="mt-0.5 block text-xs font-black text-red-800">
                  ⏰ {reportCountdown(s, nowMs).overdue ? '已超過 24 小時，系統將自動扣假' : `${reportCountdown(s, nowMs).text}就自動扣假`}
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
    </Card>
  );
}
