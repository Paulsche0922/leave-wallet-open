import { AlarmClock } from 'lucide-react';
import { comfortYearEndReminder } from '../../utils/comfortYearEnd';
import { todayTaipei } from '../../utils/taipeiTime';

/** 第 4 季（10～12 月）提醒：今年慰勞假還有剩，12/31 後歸零、不能帶到明年 */
export default function ComfortYearEndNotice({ year, remaining, today = todayTaipei() }: { year: number; remaining: number | null; today?: string }) {
  const r = comfortYearEndReminder(year, remaining, today);
  if (!r) return null;
  return (
    <div role="alert" data-testid="comfort-year-end" className="mb-2 flex items-start gap-3 rounded-2xl bg-amber-50 p-3 text-amber-950 ring-2 ring-amber-400">
      <AlarmClock size={26} className="mt-0.5 shrink-0 text-amber-600" />
      <div>
        <div className="text-base font-black">慰勞假還剩 {r.remaining} 日，{year}/12/31 後歸零！</div>
        <div className="mt-0.5 text-xs font-semibold">
          距離年底剩 {r.daysLeft} 天，慰勞假不能帶到明年，記得找假參排休。（補假、榮譽假、欠預假會自動結轉，不受影響）
        </div>
      </div>
    </div>
  );
}
