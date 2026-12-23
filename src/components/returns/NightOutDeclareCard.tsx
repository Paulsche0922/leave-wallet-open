import { useMemo, useState } from 'react';
import type { PageProps } from '../../App';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import { usePersonLedger } from '../../hooks/useLedger';
import { useNightOutDayApproval } from '../../services/nightOutDayApprovalService';
import { usePersonNightOutDirective } from '../../services/nightOutDirectiveService';
import { useNightOutPolicy, usePersonDutyNightOutBan } from '../../services/nightOutPolicyService';
import { useMyReturns, useMyRosterEntry, writeReturn } from '../../services/returnReportService';
import { evaluateTodayNightOutEligibility } from '../../utils/nightOutEligibilityEngine';
import { NIGHT_DUE, returnDocId } from '../../utils/returnReport';
import { addDaysYmd } from '../../utils/taipeiTime';
import { Card } from '../ui';

/** 出營門前按一下：之後才會提醒返營，值星也看得到還有誰在外面。只有今晚可以出去的人按得到 */
export default function NightOutDeclareCard({ session }: { session: PageProps['session'] }) {
  const person = session.person!;
  const uid = session.account!.uid;
  const pid = person.personId;
  const { today } = useNetworkTaipeiClock();
  const { policy, loading } = useNightOutPolicy(true);
  const ban = usePersonDutyNightOutBan(today, pid, true);
  const dir = usePersonNightOutDirective(today, pid, true);
  const day = useNightOutDayApproval(today, true);
  const ledger = usePersonLedger(pid);
  const { items, calendar } = useMyReturns(pid);
  const me = useMyRosterEntry(pid);
  const [err, setErr] = useState<string | null>(null);

  const ev = useMemo(() => evaluateTodayNightOutEligibility({
    today, person, punishments: ledger.punishments, schedules: ledger.schedules, publicCalendar: calendar,
    duty: session.duty, policy, dutyBan: ban.ban, passOnlyDirective: dir.directive, awaitingDayApproval: day.approval?.status !== 'APPROVED',
  }), [today, person, ledger.punishments, ledger.schedules, calendar, session.duty, policy, ban.ban, dir.directive, day.approval]);

  if (loading || ledger.loading || ban.loading || day.loading || ev.onLeaveToday) return null;
  const tomorrow = addDaysYmd(today, 1);
  const out = items.some((i) => i.id === returnDocId(today, pid, 'NIGHT_PASS') || i.id === returnDocId(tomorrow, pid, 'NIGHT_STAY'));

  const declare = async (kind: 'NIGHT_PASS' | 'NIGHT_STAY') => {
    if (!me) return;
    const date = kind === 'NIGHT_STAY' ? tomorrow : today;
    setErr(null);
    try {
      await writeReturn({ id: returnDocId(date, pid, kind), personId: pid, kind, date, clock: NIGHT_DUE[kind] },
        { name: me.personDisplayName, department: me.department }, { checked: false, bySelf: true, uid });
    } catch { setErr('沒有送出成功，請再按一次。'); }
  };

  if (out) return null;
  const btn = 'min-h-[64px] rounded-2xl text-lg font-black text-white active:scale-[0.99] disabled:bg-stone-300';
  return (
    <Card title="今晚要外散／外宿？出營門前按一下">
      <div className="space-y-2" data-testid="nightout-declare">
        {day.approval?.status !== 'APPROVED' && !ev.canNightPass ? (
          <p className="text-base font-bold text-amber-800">⏳ 今晚名單還沒核定，核定後這裡才能按。</p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={`${btn} bg-indigo-700`} disabled={!ev.canNightPass || !me} onClick={() => declare('NIGHT_PASS')} data-testid="declare-pass">🌙 我要外散<span className="block text-xs font-bold">{ev.canNightPass ? '24:00 前回營' : '今晚不行'}</span></button>
            <button type="button" className={`${btn} bg-violet-800`} disabled={!ev.canNightStay || !me} onClick={() => declare('NIGHT_STAY')} data-testid="declare-stay">🛏 我要外宿<span className="block text-xs font-bold">{ev.canNightStay ? '明早 07:30 前回營' : '今晚不行'}</span></button>
          </div>
        )}
        {err && <p role="alert" className="text-base font-black text-red-700">{err}</p>}
      </div>
    </Card>
  );
}
