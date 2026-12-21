import { usePersonNightOutDirective } from '../../services/nightOutDirectiveService';
import { useMemo } from 'react';
import { ChevronRight, Moon } from 'lucide-react';
import { usePublicCalendar } from '../../hooks/useCalendarAndCalculator';
import { go } from '../../hooks/useHashRoute';
import { usePersonLedger } from '../../hooks/useLedger';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import { useNightOutPolicy, usePersonDutyNightOutBan } from '../../services/nightOutPolicyService';
import { useNightOutDayApproval } from '../../services/nightOutDayApprovalService';
import type { DutyRoster, Personnel } from '../../types/models';
import { evaluateTodayNightOutEligibility } from '../../utils/nightOutEligibilityEngine';

/** 存摺最上方：「我今天能不能外散／外宿」一眼可見，點擊看完整原因 */
export default function MyNightOutQuickCard({ person, duty }: { person: Personnel; duty: DutyRoster | null }) {
  const { today } = useNetworkTaipeiClock();
  const { policy, loading } = useNightOutPolicy(true);
  const myBan = usePersonDutyNightOutBan(today, person.personId, true);
  const myDir = usePersonNightOutDirective(today, person.personId, true);
  const dayAp = useNightOutDayApproval(today, true);
  const publicCalendar = usePublicCalendar(true);
  const ledger = usePersonLedger(person.personId);
  const ev = useMemo(() => evaluateTodayNightOutEligibility({
    today, person, punishments: ledger.punishments, schedules: ledger.schedules,
    publicCalendar: publicCalendar.data, duty, policy, dutyBan: myBan.ban, passOnlyDirective: myDir.directive, awaitingDayApproval: dayAp.approval?.status !== 'APPROVED',
  }), [today, person, ledger.punishments, ledger.schedules, publicCalendar.data, duty, policy, myBan.ban, myDir.directive, dayAp.approval]);
  if (loading || myBan.loading || ledger.loading || dayAp.loading) return null;
  const pill = (ok: boolean, yes: string, no: string) => (
    <span className={`rounded-full px-2.5 py-1 text-sm font-black ${ok ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-900'}`}>{ok ? yes : no}</span>
  );
  return (
    <button type="button" data-testid="wallet-nightout-quick" onClick={() => go('nightout')}
      className="tap flex w-full items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 text-left shadow-sm ring-1 ring-stone-200">
      <span className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 text-sm font-bold text-stone-700"><Moon size={16} className="text-brand-700" />今天</span>
        {ev.onLeaveToday ? (
          <>
            <span className="rounded-full bg-sky-100 px-2.5 py-1 text-sm font-black text-sky-900" data-testid="wallet-nightout-onleave">休假中</span>
            <span className="w-full text-xs font-semibold text-sky-900">{ev.restDayLabel ? `今天${ev.restDayLabel}，預設休假中，不用外散／外宿` : '今天已在休假（已核准），休假期間不用外散／外宿'}</span>
          </>
        ) : ev.awaitingDayApproval ? (
          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-sm font-black text-amber-900" data-testid="wallet-nightout-awaiting">⏳ 今晚外散宿待連長核定</span>
        ) : (
          <>
            {pill(ev.canNightPass, '可外散', '不可外散')}
            {pill(ev.canNightStay, '可外宿', '不可外宿')}
          </>
        )}
        {!ev.restDayLabel && ev.reasons.filter((r) => /^(🚫|🔴|🟡|🛡️|📋)/u.test(r)).map((r) => (
          <span key={r} className="w-full text-xs font-semibold text-red-800" data-testid="wallet-nightout-reason">{r}</span>
        ))}
      </span>
      <ChevronRight size={18} className="shrink-0 text-stone-400" />
    </button>
  );
}
