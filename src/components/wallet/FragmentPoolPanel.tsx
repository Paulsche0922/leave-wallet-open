import { Hourglass } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { FragmentPoolLine } from '../../utils/fragmentPoolEngine';

/**
 * 零碎假統計（本月）：每個假別一池，已核准＋上月帶入滿 4 小時月底折 0.5 日；
 * 並提示下一次零碎假依「慰假 → 補假 → 榮譽假 → 事假 → 預假」會用哪個假別。
 */
export default function FragmentPoolPanel({ yearMonth, lines }: {
  yearMonth: string; lines: readonly FragmentPoolLine[];
}) {
  const m = Number(yearMonth.slice(5));
  return (
    <div className="mb-3 rounded-2xl bg-white p-3 ring-1 ring-stone-200" data-testid="fragment-pool-panel">
      <div className="mb-2 flex items-center gap-1.5 text-sm font-black text-stone-800"><Hourglass size={16} />{m} 月零碎假統計（零碎池）</div>
      <p className="mb-2 text-[11px] font-semibold text-stone-500">按小時請的假，每個假別各自一池（事假、家庭照顧、身心調適、病假、喪假…；公假不扣假，不算在這裡）：滿 4 小時扣 0.5 日、8 小時算 1 日；月底沒滿 4 小時的零頭帶到下個月。</p>
      {lines.length === 0 ? (
        <p className="rounded-xl bg-stone-50 p-2.5 text-xs text-stone-600">這個月還沒有零碎假。</p>
      ) : (
        <ul className="space-y-1.5">
          {lines.map((l) => (
            <li key={l.leaveType} className="rounded-xl bg-amber-50/60 p-2.5 ring-1 ring-amber-200" data-testid={`fragment-pool-${l.leaveType}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-black text-stone-900">{LEAVE_TYPES[l.leaveType].label}{l.leaveType === 'ADVANCE' && <span className="ml-1 rounded bg-rose-100 px-1.5 text-[11px] text-rose-800">欠部隊，之後要還</span>}</span>
                <span className="text-right">
                  <span className="text-2xl font-black tabular-nums text-amber-800">{l.totalHours}<span className="ml-0.5 text-xs">小時</span></span>
                  {!l.settled && l.settleDaysIfNow > 0 && <span className="block text-xs font-black text-cyan-700" data-testid={`fragment-converted-${l.leaveType}`}>已折 {l.settleDaysIfNow} 日＋零頭 {Math.round((l.totalHours % 4) * 10) / 10}h</span>}
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-amber-100">
                <div className="h-full rounded-full bg-amber-500" style={{ width: `${Math.min(100, ((l.totalHours % 4) / 4) * 100)}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-stone-600">
                已核准 {l.approvedHours} 小時{l.carryInHours > 0 ? `＋上月帶入 ${l.carryInHours} 小時` : ''}{l.pendingHours > 0 ? `・待審 ${l.pendingHours} 小時（核准後才算）` : ''}
              </div>
              <div className="text-xs font-bold text-amber-900">
                {l.settled ? `本月已結算：折 ${l.settled.settledDays} 日，帶到下月 ${l.settled.carryOutHours} 小時`
                  : <>{l.settleDaysIfNow > 0 ? `每滿 4 小時已先從${LEAVE_TYPES[l.leaveType].label}預扣 0.5 日（共 ${l.settleDaysIfNow} 日），月底月結正式入帳；` : ''}零頭再請 {l.hoursToNextHalfDay} 小時就再扣 0.5 日</>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 rounded-xl bg-stone-50 p-2.5 text-xs text-stone-700">
        每個假別各自一池，不互相抵；額度不夠的時數會記進「預假」池，是欠部隊的時數，之後要還（留守可抵）。
      </div>
    </div>
  );
}
