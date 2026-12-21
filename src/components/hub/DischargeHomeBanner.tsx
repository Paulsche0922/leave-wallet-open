import { CalendarClock } from 'lucide-react';
import type { RuleStatusMap } from '../../constants/leaveRulesHelp';
import { usePersonDischarge } from '../../hooks/usePersonDischarge';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import type { Personnel } from '../../types/models';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { rocDateText } from '../../utils/rocDate';
import { DISCHARGE_NOTICE_DAYS, type DischargeResult } from '../../utils/separationAndDischargeEngine';
import { daysBetween, isValidYmd } from '../../utils/taipeiTime';
import { fmtDays } from '../ui';
import DischargeDateUpdater from '../wallet/DischargeDateUpdater';

interface Props { person: Personnel; uid: string; rules: RuleStatusMap }

/** 首頁個人提醒：退伍剩 180 日內顯示退伍日、倒數、欠假還不還得完；180 日外不讀資料、不顯示 */
export default function DischargeHomeBanner(props: Props) {
  const { today } = useNetworkTaipeiClock();
  const date = resolveEffectiveProfile(props.person).expectedDischargeDate;
  if (!date || !isValidYmd(date) || daysBetween(today, date) > DISCHARGE_NOTICE_DAYS) return null;
  return <Loaded {...props} date={date} days={daysBetween(today, date)} />;
}

function Loaded({ person, uid, rules, date, days }: Props & { date: string; days: number }) {
  return <DischargeBannerView date={date} days={days} result={usePersonDischarge(person, rules)} person={person} uid={uid} />;
}

export function DischargeBannerView({ date, days, result: r, person, uid }: { date: string; days: number; result: DischargeResult | null; person: Personnel; uid: string }) {
  const past = days < 0;
  const cannotRepay = r !== null && r.owedDays > r.redDaysBeforeDischarge;
  const red = past || (r !== null && r.owedDays > 0);
  return (
    <div className={`space-y-2.5 rounded-2xl p-4 ring-2 ${red ? 'bg-red-50 ring-red-400' : 'bg-amber-50 ring-amber-300'}`} data-testid="discharge-home-banner">
      <div className="flex items-center gap-3">
        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-white ${red ? 'bg-red-600' : 'bg-amber-600'}`}><CalendarClock size={26} /></span>
        <div>
          <div className="text-lg font-black text-stone-900">
            {past ? '退伍日已經過了' : days === 0 ? '今天退伍' : <>退伍剩 <span className="text-3xl">{days}</span> 天</>}
          </div>
          <div className="text-xs font-bold text-stone-700">{rocDateText(date)}</div>
        </div>
      </div>
      {past ? (
        <p className="text-sm font-bold text-red-800">有續留營請更新退伍日，沒更新前不能請預假。</p>
      ) : r && (r.owedDays > 0 ? (
        <p className="text-sm font-bold text-red-800">
          你還欠部隊 {fmtDays(r.owedDays)}，退伍前要還完。
          {cannotRepay
            ? '剩下的假日已經不夠還，請用慰假／補假／榮譽假折抵；沒還完前不能再請預假。'
            : r.lockAdvanceLeave ? '請儘快排留守還假，現在不能再請預假。' : `最多還能再請預假 ${fmtDays(r.advanceRoomDays)}。`}
        </p>
      ) : (
        <p className="text-sm font-bold text-emerald-800">
          ✓ 沒有欠部隊假。{r.lockAdvanceLeave ? '剩下的假日不夠還新的預假，不能再請預假；自己的假照常可休。' : `要請預假最多 ${fmtDays(r.advanceRoomDays)}，退伍前還得完才能請。`}
        </p>
      ))}
      <DischargeDateUpdater person={person} uid={uid} />
    </div>
  );
}
