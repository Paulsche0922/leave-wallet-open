import { ChevronRight, CalendarCheck } from 'lucide-react';
import { go } from '../../hooks/useHashRoute';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import { useRitualNotices } from '../../hooks/useRitualNotices';
import { ritualYearsToConfirm } from '../../utils/ritualStanding';

/** 假參首頁提醒：今年（11 月起含明年）的祭儀日期還沒確認 */
export default function RitualYearReminder({ uid }: { uid: string }) {
  const { today } = useNetworkTaipeiClock();
  const { notices, loading } = useRitualNotices({ actorUid: uid });
  const years = loading ? [] : ritualYearsToConfirm(today, notices);
  if (!years.length) return null;
  return (
    <button type="button" onClick={() => go('rules')} data-testid="ritual-year-reminder"
      className="flex w-full items-center gap-2.5 rounded-2xl bg-violet-700 px-4 py-3 text-left text-white shadow-md active:scale-[0.99]">
      <CalendarCheck size={22} />
      <span className="flex-1">
        <span className="block text-base font-black">{years.join('、')} 年祭儀日期待確認</span>
        <span className="block text-xs font-semibold text-violet-100">系統已算好，點這裡按一下確認，弟兄才能請祭儀假</span>
      </span>
      <ChevronRight size={20} />
    </button>
  );
}
