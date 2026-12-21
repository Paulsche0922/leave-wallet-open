import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Edit3 } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { HistoryEntry, LeaveRecord, Personnel, Punishment, WeeklyScheduleEntry, WeeklyScheduleStatus, YMD } from '../../types/models';
import {
  buildAllDailyLeaveItems, buildAllStaybehindDayItems, summarizeItemsByTag, type DayLeaveTag,
} from '../../utils/dailyLeaveAllocator';
import { addDaysYmd, dowLabel, formatShortIso, startOfWeekMonday, weekDaysOf } from '../../utils/taipeiTime';
import { isRegularHolidayYmd } from '../../utils/nationalHolidays';
import type { WalletYear } from '../../utils/walletEngine';
import { dateInRange } from '../../utils/weeklyScheduleEngine';
import { Badge, Button, Card, Notice } from '../ui';
import ScheduleReportSheet from '../leave/ScheduleReportSheet';

export const SCHEDULE_STATUS_META: Record<WeeklyScheduleStatus, { label: string; tone: 'stone' | 'amber' | 'blue' | 'red' | 'violet' | 'green' }> = {
  DRAFT: { label: '排表草稿（未送審）', tone: 'stone' },
  AWAITING_REPORT: { label: '待弟兄回報假別', tone: 'amber' },
  PENDING_HR: { label: '待假參初審', tone: 'blue' },
  REJECTED_BY_HR: { label: '遭剔退待補正', tone: 'red' },
  PENDING_COMMANDER: { label: '待連長核定', tone: 'violet' },
  APPROVED: { label: '已核定公告', tone: 'green' },
};

export function tagTone(tag: DayLeaveTag, isApproved: boolean): 'red' | 'green' | 'amber' | 'blue' {
  if (!isApproved || tag === 'UNREPORTED') return 'amber';
  if (tag === 'REGULAR') return 'red';
  return 'green';
}

export interface WeekViewProps {
  today: YMD;
  person: Personnel;
  allPeople: readonly Personnel[];
  schedules: readonly WeeklyScheduleEntry[];
  records: readonly LeaveRecord[];
  history: readonly HistoryEntry[];
  punishments: readonly Punishment[];
  walletForYear: (y: number) => WalletYear;
  lockAdvanceLeave: boolean;
  actorUid: string;
  isSelf: boolean;
  canProxy: boolean;
}

/**
 * [週] 視角：
 * - 一眼看出本週哪幾天排假、各天是什麼假（例假／慰勞假／補假／事假…）。
 * - 跨週排假自動按實際休假日期切分至各該週，不把下週天數整筆算進起假週。
 */
export default function WeekView({
  today, person, allPeople, schedules, records, history, punishments,
  walletForYear, lockAdvanceLeave, actorUid, isSelf, canProxy,
}: WeekViewProps) {
  const [weekStart, setWeekStart] = useState<YMD>(() => startOfWeekMonday(today));
  const [reportEntry, setReportEntry] = useState<WeeklyScheduleEntry | null>(null);

  const days = weekDaysOf(weekStart);
  const weekEnd = days[6];

  const allDaily = useMemo(() => buildAllDailyLeaveItems(schedules, records, history), [schedules, records, history]);
  const allStay = useMemo(() => buildAllStaybehindDayItems(schedules), [schedules]);

  const weekLeaves = useMemo(
    () => allDaily.filter((it) => it.date >= weekStart && it.date <= weekEnd),
    [allDaily, weekStart, weekEnd],
  );
  const weekStays = useMemo(
    () => allStay.filter((st) => st.date >= weekStart && st.date <= weekEnd),
    [allStay, weekStart, weekEnd],
  );

  const weekTotalDays = weekLeaves.reduce((acc, it) => Math.round((acc + it.days) * 2) / 2, 0);
  const weekByTag = useMemo(() => summarizeItemsByTag(weekLeaves), [weekLeaves]);

  // 與本週有交集之所有週排表（含跨週延續過來的排表）
  const overlappingSchedules = useMemo(
    () => schedules.filter((s) =>
      s.weekStart === weekStart
      || (s.mode === 'LEAVE' && s.leaveStartDate && s.leaveEndDate && s.leaveStartDate <= weekEnd && s.leaveEndDate >= weekStart),
    ),
    [schedules, weekStart, weekEnd],
  );

  const deputyNameOf = (id: string | null) => {
    if (!id) return null;
    const dp = allPeople.find((p) => p.personId === id);
    const pr = dp ? (dp.approvedProfile ?? dp.submittedProfile) : null;
    return pr ? `${pr.rank} ${pr.name}` : '已指派同袍代理';
  };

  return (
    <div className="space-y-3">
      <Card>
        <div className="flex items-center justify-between gap-2">
          <Button variant="secondary" aria-label="上一週" className="!px-3" onClick={() => setWeekStart(addDaysYmd(weekStart, -7))}>
            <ChevronLeft size={18} />
          </Button>
          <div className="text-center">
            <div className="text-base font-black text-stone-900">{weekStart.replaceAll('-', '/')} ～ {weekEnd.slice(5).replace('-', '/')}</div>
            <button type="button" className="text-xs font-semibold text-brand-700 underline" onClick={() => setWeekStart(startOfWeekMonday(today))}>
              回到本週（今日 {today}）
            </button>
          </div>
          <Button variant="secondary" aria-label="下一週" className="!px-3" onClick={() => setWeekStart(addDaysYmd(weekStart, 7))}>
            <ChevronRight size={18} />
          </Button>
        </div>
      </Card>

      <Card
        title="本週排假與各假別日數"
        right={<Badge tone={weekTotalDays > 0 ? 'green' : 'stone'}>本週排假 {weekTotalDays} 日</Badge>}
      >
        {weekLeaves.length === 0 ? (
          <p className="text-sm text-stone-500">本週無排假日期。</p>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5" data-testid="week-type-summary">
              {weekByTag.map((b) => (
                <Badge key={b.tag} tone={b.tag === 'REGULAR' ? 'red' : b.tag === 'UNREPORTED' ? 'amber' : 'green'}>
                  {b.label} {b.days} 日
                </Badge>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs" data-testid="week-leave-days-list">
              {weekLeaves.map((it, idx) => (
                <span key={`${it.date}-${it.tag}-${idx}`}
                  className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2 py-1 font-semibold text-stone-800">
                  {it.date.slice(5).replace('-', '/')}({dowLabel(it.date)})：<b className="text-brand-800">{it.label}</b> {it.days}日
                  {it.ritualMeta?.tribe && (
                    <span className="text-violet-800">（{it.ritualMeta.tribe}{it.ritualMeta.name ? `・${it.ritualMeta.name.split(' ')[0]}` : ''}｜歸{it.ritualMeta.noticeYear}年額度）</span>
                  )}
                  {!it.isApproved && <span className="text-amber-700">（簽核中）</span>}
                </span>
              ))}
            </div>
          </div>
        )}

        {overlappingSchedules.map((entry) => {
          const deputyName = deputyNameOf(entry.dutyDeputyId);
          const needsPostApprovalReport = ['PENDING_COMMANDER', 'APPROVED'].includes(entry.status) && entry.nonRegularDays > 0 && (entry.allocations.length === 0 || !entry.dutyDeputyId);
          const canReport = entry.mode === 'LEAVE'
            && (['AWAITING_REPORT', 'REJECTED_BY_HR', 'PENDING_HR'].includes(entry.status) || needsPostApprovalReport)
            && (isSelf || canProxy);
          return (
            <div key={entry.id} className="mt-3 border-t border-stone-100 pt-2.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="text-xs font-bold text-stone-600">排表單（{entry.weekStart} 週）</span>
                <Badge tone={SCHEDULE_STATUS_META[entry.status].tone}>{SCHEDULE_STATUS_META[entry.status].label}</Badge>
              </div>
              {entry.status === 'REJECTED_BY_HR' && entry.rejectionReason && (
                <div className="mt-1.5"><Notice tone="red" title="假參／副管理者退回補正">{entry.rejectionReason}</Notice></div>
              )}
              {entry.mode === 'STAYBEHIND' ? (
                <div className="mt-1 font-bold text-stone-800">
                  在營留守 {entry.staybehindDays} 日｜原因：{entry.staybehindReason || '勤務留守'}
                </div>
              ) : (
                <div className="mt-1 space-y-1">
                  <div className="font-black text-brand-800">
                    實際離收假：{entry.startAt ? formatShortIso(entry.startAt) : entry.leaveStartDate} 放 ～ {entry.endAt ? formatShortIso(entry.endAt) : entry.leaveEndDate} 收
                  </div>
                  {entry.cancelEarlyLeaveApplied && !entry.restoreEarlyLeave && (
                    <div className="flex items-center gap-1 text-xs font-bold text-amber-700">
                      <AlertTriangle size={14} />🟠 取消提早假處罰生效：改休假首日 08:00 起假
                    </div>
                  )}
                  {entry.restoreEarlyLeave && (
                    <div className="text-xs font-bold text-emerald-700">
                      ✓ 已申報扣 {LEAVE_TYPES[entry.restoreEarlyLeave.leaveType].label} 0.5 日恢復原居住地提早假
                    </div>
                  )}
                </div>
              )}
              {(deputyName || entry.taskNote || entry.approvalMode) && (
                <div className="mt-1 text-xs text-stone-600">
                  {deputyName && <span>職務代理人：<b>{deputyName}</b>　</span>}
                  {entry.taskNote && <span>當週任務：<b>{entry.taskNote}</b>　</span>}
                  {entry.approvalMode === 'DELEGATE_MANAGER' && <Badge tone="blue">管理者代理複審核准</Badge>}
                  {entry.approvalMode === 'COMMANDER_DIRECT_OVERRIDE' && <Badge tone="violet">⚡連長越級直批</Badge>}
                </div>
              )}
              {canReport && (
                <Button className="mt-2.5 w-full" onClick={() => setReportEntry(entry)}>
                  <Edit3 size={16} />{entry.status === 'REJECTED_BY_HR' ? '立即補正假別回報' : '回報／修改核銷假別'}
                </Button>
              )}
            </div>
          );
        })}
      </Card>

      <ul className="space-y-2" aria-label="一週七日明細卡">
        {days.map((d) => {
          const isToday = d === today;
          const weekend = isRegularHolidayYmd(d);
          const dayLeaves = weekLeaves.filter((it) => it.date === d);
          const dayStays = weekStays.filter((st) => st.date === d);
          const hasLeave = dayLeaves.length > 0;
          const earlyDepartEntry = overlappingSchedules.find((s) => s.mode === 'LEAVE' && s.status !== 'REJECTED_BY_HR' && s.startAt?.slice(0, 10) === d && d !== s.leaveStartDate);
          const returnEntry = overlappingSchedules.find((s) => s.mode === 'LEAVE' && s.status !== 'REJECTED_BY_HR' && s.endAt?.slice(0, 10) === d && !hasLeave);
          const cut0800 = overlappingSchedules.some((s) => s.mode === 'LEAVE' && s.status !== 'REJECTED_BY_HR' && s.leaveStartDate === d && s.cancelEarlyLeaveApplied && !s.restoreEarlyLeave);
          const activePuns = punishments.filter((p) => p.status === 'ACTIVE' && (
            (p.type === 'BAN_NIGHTOUT' && dateInRange(d, p.startDate, p.endDate))
            || (p.type === 'CONFINEMENT' && (p.days ?? 0) > p.executedDays && d >= p.startDate)
          ));
          const taskForDay = overlappingSchedules.find((s) => s.weekStart === d && s.taskNote)?.taskNote;

          return (
            <li
              key={d}
              data-testid={`weekday-${d}`}
              className={`rounded-2xl p-3.5 shadow-sm ring-1 ${
                hasLeave
                  ? 'bg-emerald-50/70 ring-emerald-300'
                  : isToday
                    ? 'bg-white ring-2 ring-brand-600'
                    : activePuns.length
                      ? 'bg-white ring-red-300'
                      : 'bg-white ring-stone-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className={`inline-flex h-9 w-9 items-center justify-center rounded-xl text-sm font-black ${
                    hasLeave ? 'bg-brand-700 text-white' : weekend ? 'bg-red-50 text-red-700' : 'bg-stone-100 text-stone-800'
                  }`}>
                    週{dowLabel(d)}
                  </span>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-base font-black text-stone-900">{d.slice(5).replace('-', '/')}</span>
                      {hasLeave && <span className="rounded-md bg-brand-700 px-1.5 py-0.5 text-[11px] font-black text-white">排假</span>}
                      {isToday && <span className="text-[11px] font-bold text-brand-700">今日</span>}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-1">
                  {dayLeaves.map((it, idx) => (
                    <Badge key={`${it.tag}-${idx}`} tone={tagTone(it.tag, it.isApproved)}>
                      {it.label} {it.days} 日{!it.isApproved ? '（簽核中）' : ''}
                    </Badge>
                  ))}
                  {earlyDepartEntry && <Badge tone="blue">{earlyDepartEntry.startAt!.slice(11, 16)} 提早離營</Badge>}
                  {cut0800 && <Badge tone="amber">08:00 起假（取消提早假）</Badge>}
                  {returnEntry && <Badge tone="stone">{returnEntry.endAt!.slice(11, 16)} 收假返營</Badge>}
                  {dayStays.map((st, idx) => (
                    <Badge key={`stay-${idx}`} tone="stone">留守 {st.days} 日：{st.reason}</Badge>
                  ))}
                  {activePuns.map((p) => (
                    <Badge key={p.id} tone="red">{p.type === 'CONFINEMENT' ? '🔴禁足管制' : '🟡禁外散宿'}</Badge>
                  ))}
                  {!hasLeave && !earlyDepartEntry && !returnEntry && dayStays.length === 0 && (
                    <span className="text-xs text-stone-400">在營正常勤務</span>
                  )}
                </div>
              </div>
              {taskForDay && (
                <div className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1 text-xs text-amber-900">📌 當週任務：{taskForDay}</div>
              )}
            </li>
          );
        })}
      </ul>

      {reportEntry && (
        <ScheduleReportSheet
          key={`${reportEntry.id}-${reportEntry.revision}`}
          open={reportEntry !== null}
          onClose={() => setReportEntry(null)}
          entry={reportEntry}
          person={person}
          wallet={walletForYear(reportEntry.year)}
          walletForYear={walletForYear}
          lockAdvanceLeave={lockAdvanceLeave}
          actorUid={actorUid}
          isSelfOnly={isSelf && !canProxy}
        />
      )}
    </div>
  );
}
