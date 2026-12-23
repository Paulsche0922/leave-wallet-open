import { REST_ONLY } from '../../utils/leaveDateGuard';
import { useEffect, useState, type ReactNode } from 'react';
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Hand, X } from 'lucide-react';
import type { UnitTask, YMD } from '../../types/models';
import { overlappingTasks } from '../../utils/unitTaskOverlap';
import TaskOverlapWarning from './TaskOverlapWarning';
import type { LeaveDurationMode } from '../../utils/leaveValidationEngine';
import { classifyRegularHolidaysInRange } from '../../utils/nationalHolidays';
import { dowLabel } from '../../utils/taipeiTime';
import { LeavePathTiles, StaffToolTiles } from './CalendarActionTiles';
import type { CalendarAction } from './UnitCalendarPage';

const md = (d: YMD) => `${d.slice(5).replace('-', '/')}(${dowLabel(d)})`;
const ACTION_LABEL: Record<Exclude<CalendarAction, null>, string> = { leave: '請假', schedule: '排週表', staybehind: '排留守' };

export interface CalendarActionDockProps {
  pickStart: YMD | null;
  pickEnd: YMD | null;
  pickedDaysCount: number;
  activeAction: CalendarAction;
  leaveMode: LeaveDurationMode;
  canScheduleWeek: boolean;
  canScheduleStaybehind: boolean;
  canProxy: boolean;
  savedScheduleDraftCount: number;
  onSelectAction: (a: CalendarAction) => void;
  onPickLeaveMode: (m: LeaveDurationMode) => void;
  onJumpToWeek: (ymd: YMD) => void;
  onClearSelection: () => void;
  /** 送出成功的訊息：有值時自動收起卡片、回月曆，底部顯示綠色提示幾秒 */
  successText?: string | null;
  onSuccessShown?: () => void;
  /** 目前動作的填寫面板（一直掛著，關起卡片也不會清掉已填內容） */
  children: ReactNode;
  /** 連上公開任務：框到任務日期就跳紅色警告 */
  unitTasks?: readonly UnitTask[];
}

/**
 * 請假申請的「底部懸浮列＋滑出卡片」（類似訂房 App 選日期）：
 * 月曆選好日期 → 底部浮出「已選幾日・下一步」→ 點開從下方滑出卡片：選請假方式 → 填寫送出。
 * 關掉卡片可回月曆改日期，已填內容保留；懸浮列改成「繼續填寫」。
 */
export default function CalendarActionDock(p: CalendarActionDockProps) {
  const { pickStart, pickEnd, pickedDaysCount, activeAction } = p;
  const [open, setOpen] = useState(activeAction !== null);
  // 由外部（開始排週表、修改重送、首頁直達）切入動作時自動打開卡片
  useEffect(() => { if (activeAction !== null) setOpen(true); }, [activeAction]);
  const { successText, onSuccessShown } = p;
  useEffect(() => {
    if (!successText) return;
    setOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const t = window.setTimeout(() => onSuccessShown?.(), 6000);
    return () => window.clearTimeout(t);
  }, [successText, onSuccessShown]);
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  const reg = pickStart && pickEnd ? classifyRegularHolidaysInRange(pickStart, pickEnd).regularHolidays.length : 0;
  const restOnly = reg > 0 && reg === pickedDaysCount;
  const staffTools = p.canScheduleWeek || p.canScheduleStaybehind;
  const hitTasks = overlappingTasks(p.unitTasks ?? [], pickStart, pickEnd);
  const choosing = activeAction === null || (restOnly && activeAction === 'leave');
  const rangeText = pickStart && pickEnd
    ? (pickStart === pickEnd ? `${md(pickStart)} 單日` : `${md(pickStart)}～${md(pickEnd)}`)
    : '還沒選日期';
  const subText = restOnly ? '全為例假，無須請假。如需請假請選平日。' : pickStart
    ? `共 ${pickedDaysCount} 日${reg ? `・含例假 ${reg} 日（不扣假）` : ''}${pickStart === pickEnd ? '・再點另一天可選連續日期' : ''}`
    : '先在月曆點起日、再點迄日';

  return (
    <>
      {!open && (
        <div className="fixed inset-x-0 bottom-0 z-30 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]" data-testid="calendar-dock-bar">
          {successText && (
            <button type="button" onClick={onSuccessShown} data-testid="calendar-dock-success"
              className="mx-auto mb-2 flex w-full max-w-xl items-start gap-2 rounded-2xl bg-emerald-600 px-3 py-2.5 text-left text-sm font-black text-white shadow-2xl">
              <CheckCircle2 size={20} className="mt-0.5 shrink-0" />
              <span className="flex-1">送出成功！{successText.replace(/^已(確認)?呈報/, '已呈報')}<span className="block text-xs font-bold text-emerald-100">可在上方查看審核進度</span></span>
              <X size={16} className="mt-0.5 shrink-0 opacity-80" />
            </button>
          )}
          <TaskOverlapWarning tasks={hitTasks} className="mx-auto mb-2 w-full max-w-xl" />
          <div className="mx-auto flex max-w-xl items-center gap-2 rounded-2xl bg-stone-900/95 p-2 pl-3 text-white shadow-2xl ring-1 ring-black/20 backdrop-blur">
            {pickStart || activeAction ? (
              <>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-black">{rangeText}</div>
                  <div className={restOnly ? "text-xs font-bold text-amber-200" : "truncate text-[11px] font-bold text-stone-300"}>{subText}</div>
                </div>
                {pickStart && (
                  <button type="button" aria-label="清除重選" onClick={p.onClearSelection}
                    className="tap grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/10"><X size={18} /></button>
                )}
                {(!restOnly || staffTools) && <button type="button" onClick={() => setOpen(true)} data-testid="calendar-dock-next"
                  className="tap flex h-12 shrink-0 items-center gap-1 rounded-xl bg-amber-400 px-4 text-base font-black text-stone-950 active:scale-[0.98]">
                  {restOnly && choosing ? '排表工具' : activeAction ? `繼續${ACTION_LABEL[activeAction]}` : '下一步'}<ChevronRight size={18} />
                </button>}
              </>
            ) : (
              <button type="button" className="tap flex flex-1 items-center gap-2 text-left text-sm font-black"
                onClick={() => document.querySelector('[data-testid="unit-month-grid"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
                <Hand size={20} className="shrink-0 text-amber-300" />點月曆選日期，就可以開始請假<ChevronRight size={16} className="ml-auto" />
              </button>
            )}
          </div>
        </div>
      )}

      <div className={open ? 'fixed inset-0 z-40 flex items-end justify-center bg-black/45 sm:items-center' : 'hidden'}
        onClick={() => setOpen(false)} data-testid="calendar-dock-sheet">
        <div role="dialog" aria-label="請假申請" onClick={(e) => e.stopPropagation()}
          className="flex h-[100dvh] w-full max-w-xl flex-col bg-stone-50 pt-[env(safe-area-inset-top)] shadow-2xl sm:h-auto sm:max-h-[92vh] sm:rounded-3xl sm:pt-0">
          <div className="shrink-0 border-b border-stone-200 px-4 pb-2 pt-3">
            <div className="flex items-center gap-2">
              {!choosing && (
                <button type="button" aria-label="換別的方式" onClick={() => p.onSelectAction(null)}
                  className="tap grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white ring-1 ring-stone-200"><ChevronLeft size={20} /></button>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xl font-black leading-tight text-stone-900">{choosing ? (restOnly ? '例假' : '要做什麼？') : ACTION_LABEL[activeAction!]}・{rangeText}</div>
                <div className="text-[13px] font-bold leading-snug text-stone-500">{subText}</div>
              </div>
              <button type="button" aria-label="收起，回月曆改日期" onClick={() => setOpen(false)}
                className="tap flex h-11 shrink-0 items-center gap-1 rounded-xl bg-white px-2.5 text-xs font-black text-stone-700 ring-1 ring-stone-200">
                <CalendarDays size={16} />改日期
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-3">
            <TaskOverlapWarning tasks={hitTasks} className="mb-3" />
            {choosing && (
              <div className="space-y-4" data-testid="calendar-role-actions">
                {restOnly ? (
                  <div className="space-y-2 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200" data-testid="rest-only-guide">
                    <p className="text-sm font-bold text-amber-950">{REST_ONLY}</p>
                    <p className="text-xs font-semibold text-amber-900">想要<b>前一天中午 12:00 先放</b>，或<b>收假那天延到中午</b>？按下面，在「③ 放假／收假時間」選「多請半天」，再選要扣哪種假（扣 0.5 日，兩邊都多請扣 1 日）。</p>
                    <button type="button" onClick={() => { p.onPickLeaveMode('DAYS'); p.onSelectAction('leave'); }}
                      className="tap w-full rounded-xl bg-amber-500 px-3 py-2.5 text-sm font-black text-stone-950">多請半天（提早放／延後收）</button>
                  </div>
                ) : <LeavePathTiles activeMode={null} canProxy={p.canProxy}
                  onPick={(m) => { p.onPickLeaveMode(m); p.onSelectAction('leave'); }} />}
                <StaffToolTiles activeAction={activeAction} canScheduleWeek={p.canScheduleWeek}
                  canScheduleStaybehind={p.canScheduleStaybehind} savedScheduleDraftCount={p.savedScheduleDraftCount}
                  onSchedule={() => p.onSelectAction('schedule')} onStaybehind={() => p.onSelectAction('staybehind')} />
                {pickStart && (
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => { setOpen(false); p.onJumpToWeek(pickStart); }}
                      className="tap flex min-h-14 items-center justify-center gap-1 rounded-2xl bg-white text-base font-black text-stone-700 ring-1 ring-stone-300">
                      <CalendarDays size={16} />看這週誰放假
                    </button>
                    <button type="button" onClick={() => { setOpen(false); p.onClearSelection(); }}
                      className="tap flex min-h-14 items-center justify-center gap-1 rounded-2xl bg-white text-base font-black text-stone-500 ring-1 ring-stone-300">
                      <X size={16} />清除重選
                    </button>
                  </div>
                )}
              </div>
            )}
            {!(restOnly && activeAction === 'leave') && p.children}
          </div>
        </div>
      </div>
    </>
  );
}
