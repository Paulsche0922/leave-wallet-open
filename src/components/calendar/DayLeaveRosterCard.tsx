import { isOfficialOn, outingsOn } from '../../utils/outing'; import { usePublicAway } from '../../hooks/useCalendarAndCalculator'; import HourlyOutList from '../duty/HourlyOutList';
import { useMemo } from 'react'; import { compareDepartment } from '../../utils/departmentOrder';
import { Palmtree, Shield, Users } from 'lucide-react';
import type { PublicCalendarEntry, PublicRosterEntry, WeeklyScheduleEntry, YMD } from '../../types/models';
import { mergeApprovedDutySlots, type MergedDutySlot } from '../../utils/dutyReportEngine';
import { isPersonOnLeaveOnDate } from '../../utils/manningCalculator';
import { dowLabel, formatShortIso } from '../../utils/taipeiTime';
import { Badge, Card, Empty } from '../ui';

export interface DayLeaveRosterCardProps {
  date: YMD;
  activeRoster: readonly PublicRosterEntry[];
  schedules: readonly WeeklyScheduleEntry[];
  publicEntries: readonly PublicCalendarEntry[];
  /** 連長／管理者／假參另外看到尚在審核中的排假 */
  showPending: boolean;
}

const PENDING = new Set(['PENDING_HR', 'PENDING_COMMANDER', 'AWAITING_BATTALION']);
const byName = (a: { department: string; personDisplayName: string }, b: { department: string; personDisplayName: string }) =>
  compareDepartment(a.department, b.department) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant');

function timeSpan(s: MergedDutySlot): string {
  if (s.startAt && s.endAt) return `${formatShortIso(s.startAt)} ～ ${formatShortIso(s.endAt)}`;
  if (s.leaveStartDate && s.leaveEndDate) return `${s.leaveStartDate.slice(5)} ～ ${s.leaveEndDate.slice(5)}`;
  return '';
}

/** 月曆點某一天：連長、管理者、假參、值星看到當天誰休假、誰留守（只顯示已核定；幹部另見審核中） */
export default function DayLeaveRosterCard({ date, activeRoster, schedules, publicEntries, showPending }: DayLeaveRosterCardProps) {
  const away = usePublicAway(true).data;
  const { onLeave, staying, pending, out } = useMemo(() => {
    const active = activeRoster.filter((r) => r.employmentStatus === 'ACTIVE');
    const merged = mergeApprovedDutySlots(schedules.filter((s) => s.status === 'APPROVED'), publicEntries, active, [], away);
    const leave = merged.filter((s) => s.mode === 'LEAVE' && isPersonOnLeaveOnDate(s, date) && !isOfficialOn(s, date)).sort(byName);
    const stay = merged.filter((s) => s.mode === 'STAYBEHIND' && s.staybehindDates.includes(date)).sort(byName);
    const rosterByPid = new Map(active.map((r) => [r.personId, r]));
    const pend = showPending
      ? schedules
        .filter((s) => PENDING.has(s.status) && s.mode === 'LEAVE' && isPersonOnLeaveOnDate(s, date) && rosterByPid.has(s.personId))
        .map((s) => rosterByPid.get(s.personId)!)
        .sort(byName)
      : [];
    const hourly = outingsOn(date, merged, new Set(rosterByPid.keys())).map((o) => ({ ...o, key: o.personId }));
    return { onLeave: leave, staying: stay, pending: pend, out: hourly };
  }, [date, activeRoster, schedules, publicEntries, showPending, away]);

  return (
    <Card
      title={<span className="flex items-center gap-1.5"><Users size={17} />{date.slice(5).replace('-', '/')}（{dowLabel(date)}）當天名單</span>}
      right={<Badge tone="green">休假 {onLeave.length} 人</Badge>}
    >
      <div className="space-y-3" data-testid="day-leave-roster">
        <section>
          <h3 className="mb-1 flex items-center gap-1 text-sm font-black text-emerald-900"><Palmtree size={15} />休假（已核定）</h3>
          {onLeave.length === 0 ? <Empty>當天沒有人休假</Empty> : (
            <ul className="divide-y divide-stone-100 rounded-xl ring-1 ring-stone-200">
              {onLeave.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-1 px-3 py-2 text-sm">
                  <span className="font-bold text-stone-900">{s.department}・{s.personDisplayName}</span>
                  <span className="text-xs text-stone-600">
                    {s.batchLabel}{timeSpan(s) ? `｜${timeSpan(s)}` : ''}
                    {s.cancelEarlyLeaveApplied && <Badge tone="red">08:00 起假</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <HourlyOutList items={out} />
        {staying.length > 0 && (
          <section>
            <h3 className="mb-1 flex items-center gap-1 text-sm font-black text-stone-800"><Shield size={15} />留守（{staying.length} 人）</h3>
            <p className="text-sm text-stone-700">{staying.map((s) => `${s.department}・${s.personDisplayName}`).join('、')}</p>
          </section>
        )}
        {pending.length > 0 && (
          <section>
            <h3 className="mb-1 text-sm font-black text-amber-800">審核中（尚未核定，{pending.length} 人）</h3>
            <p className="text-sm text-stone-700">{pending.map((p) => `${p.department}・${p.personDisplayName}`).join('、')}</p>
          </section>
        )}
      </div>
    </Card>
  );
}
