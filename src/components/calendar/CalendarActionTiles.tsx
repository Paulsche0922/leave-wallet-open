import type { ReactNode } from 'react';
import { CalendarCheck2, CalendarPlus, ChevronRight, Clock3, GraduationCap, Inbox, ListChecks, Shield } from 'lucide-react';
import type { LeaveRequest } from '../../types/models';
import type { LeaveDurationMode } from '../../utils/leaveValidationEngine';

/** 申請狀況三分類：審核中／已核准／被退回（撤回的不算） */
export interface RequestStatusCounts { pending: number; approved: number; rejected: number }

export function countRequestStatus(reqs: readonly LeaveRequest[]): RequestStatusCounts {
  const c: RequestStatusCounts = { pending: 0, approved: 0, rejected: 0 };
  for (const r of reqs) {
    if (r.status === 'APPROVED') c.approved += 1;
    else if (r.status === 'REJECTED_BY_HR') c.rejected += 1;
    else if (r.status !== 'CANCELLED') c.pending += 1;
  }
  return c;
}

type TileTone = 'brand' | 'sky' | 'violet' | 'amber' | 'teal' | 'stone';
const TONE_CLS: Record<TileTone, { on: string; off: string; icon: string }> = {
  brand: { on: 'bg-brand-700 text-white ring-brand-800', off: 'bg-brand-50 text-brand-800 ring-brand-100', icon: 'bg-brand-600 text-white' },
  sky: { on: 'bg-sky-700 text-white ring-sky-800', off: 'bg-sky-50 text-sky-950 ring-sky-200', icon: 'bg-sky-600 text-white' },
  violet: { on: 'bg-violet-700 text-white ring-violet-800', off: 'bg-violet-50 text-violet-950 ring-violet-200', icon: 'bg-violet-600 text-white' },
  amber: { on: 'bg-amber-600 text-white ring-amber-700', off: 'bg-amber-50 text-amber-950 ring-amber-200', icon: 'bg-amber-500 text-white' },
  teal: { on: 'bg-teal-700 text-white ring-teal-800', off: 'bg-teal-50 text-teal-950 ring-teal-200', icon: 'bg-teal-600 text-white' },
  stone: { on: 'bg-stone-700 text-white ring-stone-800', off: 'bg-white text-stone-900 ring-stone-300', icon: 'bg-stone-600 text-white' },
};

export function ActionTile({
  icon, title, desc, tone, active = false, onClick, testId, extra,
}: {
  icon: ReactNode; title: string; desc: string; tone: TileTone; active?: boolean;
  onClick: () => void; testId?: string; extra?: ReactNode;
}) {
  const t = TONE_CLS[tone];
  return (
    <button
      type="button" onClick={onClick} data-testid={testId} aria-pressed={active}
      className={`flex min-h-[112px] w-full items-center gap-3.5 rounded-3xl p-3.5 text-left ring-2 transition active:scale-[0.98] ${active ? t.on : t.off}`}
    >
      <span className={`grid h-[72px] w-[72px] shrink-0 place-items-center rounded-2xl [&>svg]:h-11 [&>svg]:w-11 ${active ? 'bg-white/20 text-white' : t.icon}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1 text-[22px] font-black leading-tight">
          {title}{active && <span className="rounded-full bg-white/25 px-1.5 text-[11px]">填寫中 ↓</span>}
        </span>
        <span className={`mt-1 block text-[15px] font-semibold leading-snug ${active ? 'text-white/90' : 'opacity-80'}`}>{desc}</span>
        {extra}
      </span>
    </button>
  );
}

function SectionLabel({ step, children }: { step: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-lg font-black leading-snug text-stone-900">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-stone-800 text-base text-white">{step}</span>
      {children}
    </div>
  );
}

function StatusChips({ c }: { c: RequestStatusCounts }) {
  return (
    <span className="mt-1.5 flex flex-wrap gap-1 text-[11px] font-bold">
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900">審核中 {c.pending}</span>
      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-900">已核准 {c.approved}</span>
      <span className={`rounded-full px-2 py-0.5 ${c.rejected > 0 ? 'bg-rose-600 text-white' : 'bg-rose-100 text-rose-900'}`}>被退回 {c.rejected}</span>
    </span>
  );
}

export interface LeavePathTilesProps {
  activeMode: LeaveDurationMode | null;
  canProxy: boolean;
  onPick: (mode: LeaveDurationMode) => void;
}

/** 使用者請假流程：整日／零碎時數／結訓假 三條路，大方塊一眼分辨 */
export function LeavePathTiles({ activeMode, canProxy, onPick }: LeavePathTilesProps) {
  return (
    <div className="space-y-2" data-testid="leave-path-tiles">
      <SectionLabel step="2">我要請假：選一種方式{canProxy ? '（可替弟兄代填）' : ''}</SectionLabel>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <ActionTile
          tone="brand" icon={<CalendarCheck2 size={24} />} title="整天不在營" testId="leave-path-DAYS"
          desc="整日假：整天都不回來（回家、放假），例如週五～週一" active={activeMode === 'DAYS'} onClick={() => onPick('DAYS')}
        />
        <ActionTile
          tone="sky" icon={<Clock3 size={24} />} title="出去幾小時就回來" testId="leave-path-HOURS"
          desc="零碎假：當天會回營，例如洽公、看診、辦事" active={activeMode === 'HOURS'} onClick={() => onPick('HOURS')}
        />
        <ActionTile
          tone="violet" icon={<GraduationCap size={24} />} title="結訓假" testId="leave-path-TRAINING_END"
          desc="受訓結束後的結訓假；撞到例假會自動吃掉" active={activeMode === 'TRAINING_END'} onClick={() => onPick('TRAINING_END')}
        />
      </div>
    </div>
  );
}

export interface StaffToolTilesProps {
  activeAction: 'schedule' | 'staybehind' | 'leave' | null;
  canScheduleWeek: boolean;
  canScheduleStaybehind: boolean;
  savedScheduleDraftCount: number;
  onSchedule: () => void;
  onStaybehind: () => void;
}

/** 假參／連長：排週表、排留守 */
export function StaffToolTiles({
  activeAction, canScheduleWeek, canScheduleStaybehind, savedScheduleDraftCount, onSchedule, onStaybehind,
}: StaffToolTilesProps) {
  if (!canScheduleWeek && !canScheduleStaybehind) return null;
  return (
    <div className="space-y-2" data-testid="staff-tool-tiles">
      <SectionLabel step="★">排表工具（假參／連長）</SectionLabel>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {canScheduleWeek && (
          <ActionTile
            tone="amber" icon={<CalendarPlus size={24} />} title="排週表" testId="tile-schedule"
            desc={savedScheduleDraftCount > 0 ? `依紙本排放假梯次・已存草稿 ${savedScheduleDraftCount} 筆` : '依紙本排全連這週誰放假、放幾天'}
            active={activeAction === 'schedule'} onClick={onSchedule}
          />
        )}
        {canScheduleStaybehind && (
          <ActionTile
            tone="teal" icon={<Shield size={24} />} title="排留守" testId="tile-staybehind"
            desc="指定週末／假日留守人員與原因，自動算補假"
            active={activeAction === 'staybehind'} onClick={onStaybehind}
          />
        )}
      </div>
    </div>
  );
}

export interface StatusTilesProps {
  mine: RequestStatusCounts;
  /** 有審核權者才傳：全連待初審／待複審件數 */
  team?: { hr: number; commander: number } | null;
  onOpenMine: () => void;
  onOpenTeam?: () => void;
}

/** 申請狀況：我的申請（審核中／已核准／被退回）＋審核者的全連待審 */
export function StatusTiles({ mine, team, onOpenMine, onOpenTeam }: StatusTilesProps) {
  return (
    <div className="space-y-2" data-testid="status-tiles">
      <SectionLabel step="✓">申請狀況</SectionLabel>
      <div className={`grid gap-2 ${team ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <ActionTile
          tone="stone" icon={<ListChecks size={24} />} title="我的申請" testId="tile-my-requests"
          desc="送出後看進度、被退回的可修改重送" onClick={onOpenMine} extra={<StatusChips c={mine} />}
        />
        {team && onOpenTeam && (
          <ActionTile
            tone="stone" icon={<Inbox size={24} />} title="全連待審" testId="tile-team-review"
            desc="到簽核匣初審／複審" onClick={onOpenTeam}
            extra={(
              <span className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] font-bold">
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900">待初審 {team.hr}</span>
                <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-900">待複審 {team.commander}</span>
                <ChevronRight size={14} />
              </span>
            )}
          />
        )}
      </div>
    </div>
  );
}
