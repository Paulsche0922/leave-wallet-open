import { Clock, Palmtree, Shield } from 'lucide-react';
import type { PublicCalendarEntry, PublicRosterEntry, WeeklyScheduleEntry, YMD } from '../../types/models';
import { dowLabel } from '../../utils/taipeiTime';
import { restDayTextCls } from '../../utils/nationalHolidays';
import type { ClockBatchGroup } from '../../utils/unitCalendarEngine';
import { Badge, Card } from '../ui';
import { PunishmentTag } from './StatusTag';

export interface StayRowItem {
  id: string;
  person: PublicRosterEntry;
  dates: YMD[];
  entry: WeeklyScheduleEntry | PublicCalendarEntry;
  isStaffObj: boolean;
}

export interface WeekDayClockBatchesSectionProps {
  days: readonly YMD[];
  focusDay: YMD;
  onSelectDate: (ymd: YMD) => void;
  clockGroups: { departBatches: ClockBatchGroup[]; returnBatches: ClockBatchGroup[] };
  stayOnFocusDay: readonly StayRowItem[];
  generalInCampCount: number;
  canSeeStaffDetails: boolean;
  isStaffRole: boolean;
  selfPersonId: string;
}

export default function WeekDayClockBatchesSection({
  days, focusDay, onSelectDate, clockGroups, stayOnFocusDay,
  generalInCampCount, canSeeStaffDetails, isStaffRole, selfPersonId,
}: WeekDayClockBatchesSectionProps) {
  return (
    <div className="space-y-3" data-testid="week-clock-batches">
      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => (
          <button key={d} type="button" data-testid={`batch-day-btn-${d}`} onClick={() => onSelectDate(d)}
            className={`rounded-xl py-2 text-center text-xs font-bold ring-1 ${d === focusDay ? 'bg-brand-800 text-white ring-brand-800' : `bg-white ring-stone-200 ${restDayTextCls(d) || 'text-stone-700'}`}`}>
            <div>週{dowLabel(d)}</div>
            <div className="text-[11px]">{d.slice(5).replace('-', '/')}</div>
          </button>
        ))}
      </div>

      <Card title={<span className="flex items-center gap-1.5"><Clock size={17} />{focusDay} 放假鐘點梯次</span>}>
        {clockGroups.departBatches.length === 0 ? (
          <p className="text-xs text-stone-500">當日無核定放假離營梯次。</p>
        ) : (
          <div className="space-y-2">
            {clockGroups.departBatches.map((g) => (
              <div key={g.clock} className="rounded-xl bg-emerald-50/70 p-2.5 ring-1 ring-emerald-200">
                <div className="flex items-center justify-between text-xs font-black text-emerald-950">
                  <span><Palmtree size={13} className="mr-1 inline" />{g.clock} 放假梯次</span>
                  <Badge tone="green">{g.items.length} 人</Badge>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                  {g.items.map((it) => (
                    <span key={it.personId} className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 font-bold text-stone-800 ring-1 ring-emerald-200">
                      {it.personDisplayName}（{it.department}）
                      {canSeeStaffDetails && it.is0800Warning && <PunishmentTag type="CANCEL_EARLY_LEAVE" />}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title={<span className="flex items-center gap-1.5"><Clock size={17} />{focusDay} 收假返營鐘點梯次</span>}>
        {clockGroups.returnBatches.length === 0 ? (
          <p className="text-xs text-stone-500">當日無收假返營梯次。</p>
        ) : (
          <div className="space-y-2">
            {clockGroups.returnBatches.map((g) => (
              <div key={g.clock} className="rounded-xl bg-sky-50/70 p-2.5 ring-1 ring-sky-200">
                <div className="flex items-center justify-between text-xs font-black text-sky-950">
                  <span>{g.clock} 收假梯次</span>
                  <Badge tone="blue">{g.items.length} 人</Badge>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                  {g.items.map((it) => (
                    <span key={it.personId} className="rounded-lg bg-white px-2 py-1 font-bold text-stone-800 ring-1 ring-sky-200">
                      {it.personDisplayName}（{it.department}）
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card
        title={<span className="flex items-center gap-1.5"><Shield size={17} />{focusDay} 排定留守名單（{stayOnFocusDay.length} 人）</span>}
        right={<Badge tone="stone">其餘一般上班在營 {generalInCampCount} 人</Badge>}
      >
        {stayOnFocusDay.length === 0 ? (
          <p className="text-xs text-stone-500">當日無排定專案／假日留守名單（一般平日上班在營共 {generalInCampCount} 人）。</p>
        ) : (
          <div className="flex max-h-60 flex-wrap gap-1.5 overflow-y-auto text-xs" data-testid="focus-day-staybehind-list">
            {stayOnFocusDay.map(({ id, person, entry, isStaffObj }) => {
              const isSelf = person.personId === selfPersonId;
              const sched = isStaffObj ? (entry as WeeklyScheduleEntry) : null;
              return (
                <span key={id} className="inline-flex items-center gap-1 rounded-lg bg-stone-800 px-2.5 py-1 font-bold text-white">
                  <Shield size={11} />{person.personDisplayName}・{person.department}
                  {sched && (isStaffRole || isSelf) && sched.staybehindReason ? `（${sched.staybehindReason}）` : ''}
                </span>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
