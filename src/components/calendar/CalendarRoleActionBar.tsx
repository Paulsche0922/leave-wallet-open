import { CalendarDays, Edit3, X } from 'lucide-react';
import type { WeeklyScheduleEntry, YMD } from '../../types/models';
import { classifyRegularHolidaysInRange } from '../../utils/nationalHolidays';
import { dowLabel } from '../../utils/taipeiTime';
import type { LeaveDurationMode } from '../../utils/leaveValidationEngine';
import { Badge, Card } from '../ui';
import { LeavePathTiles, StaffToolTiles, StatusTiles, type RequestStatusCounts } from './CalendarActionTiles';
import type { CalendarAction } from './UnitCalendarPage';

export function ProxyPendingTypeFillCard({
  entries, onSelect,
}: {
  entries: readonly WeeklyScheduleEntry[];
  onSelect: (entry: WeeklyScheduleEntry) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <Card title={`排週表待補填假別（${entries.length} 筆・排表不先扣假）`}>
      <div className="flex flex-wrap gap-1.5 text-xs" data-testid="proxy-pending-fill-list">
        {entries.slice(0, 12).map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => onSelect(s)}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-amber-50 px-2.5 py-1 font-bold text-amber-950 ring-1 ring-amber-300 hover:bg-amber-100"
          >
            <Edit3 size={13} />
            {s.personDisplayName}（{s.leaveStartDate?.slice(5)}～{s.leaveEndDate?.slice(5)}・待補填 {s.nonRegularDays} 日）
          </button>
        ))}
      </div>
    </Card>
  );
}

export interface CalendarRoleActionBarProps {
  pickStart: YMD | null;
  pickEnd: YMD | null;
  pickedDaysCount: number;
  activeAction: CalendarAction;
  leaveMode: LeaveDurationMode;
  canScheduleWeek: boolean;
  canScheduleStaybehind: boolean;
  canProxy: boolean;
  myStatus: RequestStatusCounts;
  teamPending?: { hr: number; commander: number } | null;
  savedScheduleDraftCount?: number;
  onSelectAction: (action: CalendarAction) => void;
  onPickLeaveMode: (mode: LeaveDurationMode) => void;
  onJumpToWeek: (ymd: YMD) => void;
  onOpenMyRequests: () => void;
  onOpenTeamReview?: () => void;
  onClearSelection: () => void;
}

/** 點選／框選月曆日期後：① 已選日期 ② 大方塊選請假方式（整日／零碎／結訓）＋假參排表工具＋申請狀況 */
export default function CalendarRoleActionBar({
  pickStart, pickEnd, pickedDaysCount, activeAction, leaveMode, canScheduleWeek,
  canScheduleStaybehind, canProxy, myStatus, teamPending = null, savedScheduleDraftCount = 0,
  onSelectAction, onPickLeaveMode, onJumpToWeek, onOpenMyRequests, onOpenTeamReview, onClearSelection,
}: CalendarRoleActionBarProps) {
  if (pickStart === null && activeAction === null && savedScheduleDraftCount === 0) return null;

  const regSummary = pickStart && pickEnd
    ? classifyRegularHolidaysInRange(pickStart, pickEnd)
    : null;
  const regularInRange = regSummary?.regularHolidays ?? [];
  const toggle = (a: Exclude<CalendarAction, null>) => onSelectAction(activeAction === a ? null : a);

  return (
    <Card>
      <div className="space-y-4" data-testid="calendar-role-actions">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-sm font-black text-stone-800">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-stone-800 text-xs text-white">1</span>
            已選日期
          </div>
          <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
            <div className="text-base font-black text-stone-900">
              {pickStart && pickEnd
                ? <>{pickStart.slice(5).replace('-', '/')}（{dowLabel(pickStart)}）～ {pickEnd.slice(5).replace('-', '/')}（{dowLabel(pickEnd)}）<span className="ml-1 text-brand-700">共 {pickedDaysCount} 日</span></>
                : '請先在上方月曆點選／框選日期（點兩下＝起訖）'}
            </div>
            {regularInRange.length > 0 && (
              <div className="mt-1.5">
                <Badge tone="red">
                  含例假 {regularInRange.length} 日（{regularInRange.map((r) => (
                    r.nationalHoliday
                      ? `${r.date.slice(5).replace('-', '/')} ${r.nationalHoliday.shortName}`
                      : `${r.date.slice(5).replace('-', '/')} 週${dowLabel(r.date)}`
                  )).join('、')}）・免扣額度
                </Badge>
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              {pickStart && (
                <button type="button" onClick={() => onJumpToWeek(pickStart)}
                  className="tap inline-flex items-center gap-1 rounded-xl bg-white px-3 text-xs font-bold text-stone-700 ring-1 ring-stone-300">
                  <CalendarDays size={15} />看該週細項
                </button>
              )}
              {(pickStart !== null || activeAction !== null) && (
                <button type="button" onClick={onClearSelection}
                  className="tap inline-flex items-center gap-1 rounded-xl bg-white px-3 text-xs font-bold text-stone-500 ring-1 ring-stone-300">
                  <X size={15} />清除重選
                </button>
              )}
            </div>
          </div>
        </div>

        <StatusTiles mine={myStatus} team={teamPending} onOpenMine={onOpenMyRequests} onOpenTeam={onOpenTeamReview} />

        <StaffToolTiles
          activeAction={activeAction} canScheduleWeek={canScheduleWeek} canScheduleStaybehind={canScheduleStaybehind}
          savedScheduleDraftCount={savedScheduleDraftCount}
          onSchedule={() => toggle('schedule')} onStaybehind={() => toggle('staybehind')}
        />

        <LeavePathTiles
          activeMode={activeAction === 'leave' ? leaveMode : null} canProxy={canProxy}
          onPick={(m) => {
            onPickLeaveMode(m); onSelectAction('leave');
            window.setTimeout(() => document.querySelector('[data-testid="leave-request-page"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
          }}
        />
      </div>
    </Card>
  );
}
