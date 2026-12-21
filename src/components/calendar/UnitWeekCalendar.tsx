import { useMemo, useState } from 'react'; import { compareDepartment } from '../../utils/departmentOrder';
import { ChevronLeft, ChevronRight, Edit3, Palmtree, Search, Shield } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type {
  PublicCalendarEntry, PublicRosterEntry, UnitTask, WeeklyScheduleEntry, YMD,
} from '../../types/models';
import { isPersonOnLeaveOnDate } from '../../utils/manningCalculator';
import { addDaysYmd, dowLabel, formatShortIso, startOfWeekMonday, weekDaysOf } from '../../utils/taipeiTime'; import { restDayTextCls } from '../../utils/nationalHolidays';
import { groupDayClockBatches } from '../../utils/unitCalendarEngine';
import { dateInRange } from '../../utils/weeklyScheduleEngine';
import { Badge, Button, Card, Empty, Input, Notice, Segmented, Select } from '../ui';
import { PublicPresenceTag, PunishmentTag, ScheduleStatusTag, TaskTag } from './StatusTag';
import WeekDayClockBatchesSection from './WeekDayClockBatchesSection';
import WeekClockSummary from './WeekClockSummary';

type WeekSubMode = 'summary' | 'timeline' | 'batches';

export interface UnitWeekCalendarProps {
  weekStart: YMD; selectedDate: YMD; today: YMD;
  onChangeWeek: (nextWeekMon: YMD) => void; onSelectDate: (ymd: YMD) => void;
  activeRoster: readonly PublicRosterEntry[]; publicEntries: readonly PublicCalendarEntry[];
  staffSchedules: readonly WeeklyScheduleEntry[]; canSeeStaffDetails: boolean;
  isStaffRole: boolean; canProxy: boolean; selfPersonId: string;
  myOwnSchedules: readonly WeeklyScheduleEntry[]; unitTasks: readonly UnitTask[];
  onFillLeaveTypes?: (entry: WeeklyScheduleEntry) => void;
  /** 只顯示本人的放假與留守（一般使用者與值星看不到他人排假） */
  onlySelf?: boolean;
}

/** 統一月行事曆［週表］：分開顯示「各梯次／區塊放假安排」與「排定留守（留守不扣假）」，並維持同袍個資遮罩 */
export default function UnitWeekCalendar({
  weekStart, selectedDate, today, onChangeWeek, onSelectDate,
  activeRoster, publicEntries, staffSchedules, canSeeStaffDetails,
  isStaffRole, canProxy, selfPersonId, myOwnSchedules, unitTasks, onFillLeaveTypes, onlySelf = false,
}: UnitWeekCalendarProps) {
  const [subMode, setSubMode] = useState<WeekSubMode>('summary');
  const [dept, setDept] = useState('');
  const [q, setQ] = useState('');

  const weekMon = startOfWeekMonday(weekStart);
  const days = weekDaysOf(weekMon);
  const weekEnd = days[6];

  const depts = useMemo(() => [...new Set(activeRoster.map((p) => p.department))].sort(), [activeRoster]);

  const filteredRoster = useMemo(() => {
    const kw = q.trim();
    return activeRoster
      .filter((p) => p.employmentStatus === 'ACTIVE')
      .filter((p) => (!dept || p.department === dept) && (!kw || p.personDisplayName.includes(kw)))
      .sort((a, b) => compareDepartment(a.department, b.department) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant'));
  }, [activeRoster, dept, q]);
  const filteredPidSet = useMemo(() => new Set(filteredRoster.map((p) => p.personId)), [filteredRoster]);

  const publishedOnly = useMemo(() => publicEntries.filter((e) => e.state === 'PUBLISHED'), [publicEntries]);
  const weekTasks = useMemo(() => unitTasks.filter((t) => t.startDate <= weekEnd && t.endDate >= weekMon), [unitTasks, weekMon, weekEnd]);
  const focusDay = days.includes(selectedDate) ? selectedDate : days[0];

  // 取得本週可見之「放假梯次」與「排定留守」兩套獨立清單（絕不混在同一區）
  const { weekLeaveItems, weekStayItems } = useMemo(() => {
    type LeaveRow = { id: string; person: PublicRosterEntry; entry: WeeklyScheduleEntry | PublicCalendarEntry; isStaffObj: boolean };
    type StayRow = { id: string; person: PublicRosterEntry; dates: YMD[]; entry: WeeklyScheduleEntry | PublicCalendarEntry; isStaffObj: boolean };
    const leaves: LeaveRow[] = [];
    const stays: StayRow[] = [];
    const rosterByPid = new Map(filteredRoster.map((p) => [p.personId, p]));

    for (const person of filteredRoster) {
      const isSelf = person.personId === selfPersonId;
      if (onlySelf && !isSelf) continue;
      const useFull = canSeeStaffDetails || isSelf;
      const fullList = canSeeStaffDetails
        ? staffSchedules.filter((s) => s.personId === person.personId && s.status !== 'REJECTED_BY_HR' && (isStaffRole || s.status !== 'DRAFT'))
        : isSelf
          ? myOwnSchedules.filter((s) => s.status !== 'REJECTED_BY_HR' && s.status !== 'DRAFT')
          : [];
      const pubList = publishedOnly.filter((e) => e.personId === person.personId);

      if (useFull) {
        const coveredIds = new Set(fullList.map((s) => s.id));
        for (const s of fullList) {
          if (s.mode === 'LEAVE' && s.leaveStartDate && s.leaveEndDate && s.leaveStartDate <= weekEnd && s.leaveEndDate >= weekMon) {
            leaves.push({ id: s.id, person, entry: s, isStaffObj: true });
          } else if (s.mode === 'STAYBEHIND') {
            const sb = s.staybehindDates?.length ? s.staybehindDates : [addDaysYmd(s.weekStart, 5), addDaysYmd(s.weekStart, 6)];
            const hit = sb.filter((d) => d >= weekMon && d <= weekEnd);
            if (hit.length > 0) stays.push({ id: s.id, person, dates: hit, entry: s, isStaffObj: true });
          }
        }
        // 補入獨立核定假單（LR_*）對應之公開行事曆項目
        for (const pe of pubList) {
          if (coveredIds.has(pe.entryId)) continue;
          if (pe.mode === 'LEAVE' && pe.leaveStartDate && pe.leaveEndDate && pe.leaveStartDate <= weekEnd && pe.leaveEndDate >= weekMon) {
            leaves.push({ id: pe.entryId, person, entry: pe, isStaffObj: false });
          }
        }
      } else {
        for (const pe of pubList) {
          if (!rosterByPid.has(pe.personId)) continue;
          if (pe.mode === 'LEAVE' && pe.leaveStartDate && pe.leaveEndDate && pe.leaveStartDate <= weekEnd && pe.leaveEndDate >= weekMon) {
            leaves.push({ id: pe.entryId, person, entry: pe, isStaffObj: false });
          } else if (pe.mode === 'STAYBEHIND') {
            const sb = pe.staybehindDates?.length ? pe.staybehindDates : [addDaysYmd(pe.weekStart, 5), addDaysYmd(pe.weekStart, 6)];
            const hit = sb.filter((d) => d >= weekMon && d <= weekEnd);
            if (hit.length > 0) stays.push({ id: pe.entryId, person, dates: hit, entry: pe, isStaffObj: false });
          }
        }
      }
    }
    return { weekLeaveItems: leaves, weekStayItems: stays };
  }, [filteredRoster, selfPersonId, canSeeStaffDetails, isStaffRole, staffSchedules, myOwnSchedules, publishedOnly, weekMon, weekEnd, onlySelf]);

  const leaveBatchGroups = useMemo(() => {
    const map = new Map<string, { key: string; title: string; items: typeof weekLeaveItems }>();
    for (const item of weekLeaveItems) {
      const lbl = (item.entry.batchLabel ?? '').trim() || '一般排休';
      const s = item.entry.leaveStartDate ?? '';
      const e = item.entry.leaveEndDate ?? '';
      const d = item.entry.scheduledDays ?? 0;
      const key = `${lbl}__${s}__${e}__${d}`;
      const shortSpan = s && e ? `${s.slice(5).replace('-', '/')}–${e.slice(5).replace('-', '/')}` : '';
      const cur = map.get(key);
      if (cur) cur.items.push(item);
      else map.set(key, { key, title: `${lbl}${shortSpan ? `｜${shortSpan}` : ''}${d > 0 ? `｜${d} 日` : ''}`, items: [item] });
    }
    return [...map.values()].sort((a, b) => a.title.localeCompare(b.title, 'zh-Hant'));
  }, [weekLeaveItems]);

  // 鐘點來源：幹部看已核定排表＋獨立核定假單（LR_*，只在公開行事曆）；其他人只看公開行事曆
  const batchSource = useMemo(() => {
    if (!canSeeStaffDetails) return publishedOnly.filter((e) => filteredPidSet.has(e.personId));
    const approved = staffSchedules.filter((s) => s.status === 'APPROVED');
    const ids = new Set(staffSchedules.map((s) => s.id));
    return [...approved, ...publishedOnly.filter((e) => !ids.has(e.entryId))].filter((e) => filteredPidSet.has(e.personId));
  }, [canSeeStaffDetails, staffSchedules, publishedOnly, filteredPidSet]);

  const clockGroups = useMemo(
    () => groupDayClockBatches(focusDay, onlySelf ? batchSource.filter((e) => e.personId === selfPersonId) : batchSource),
    [focusDay, batchSource, onlySelf, selfPersonId],
  );
  const stayOnFocusDay = useMemo(() => weekStayItems.filter((st) => st.dates.includes(focusDay)), [weekStayItems, focusDay]);
  const generalInCampCount = useMemo(() => {
    const stayPids = new Set(stayOnFocusDay.map((s) => s.person.personId));
    return filteredRoster.filter((p) => {
      if (stayPids.has(p.personId)) return false;
      return !batchSource.some((e) => e.personId === p.personId && isPersonOnLeaveOnDate(e, focusDay));
    }).length;
  }, [filteredRoster, stayOnFocusDay, batchSource, focusDay]);

  return (
    <div className="space-y-3" data-testid="unit-week-calendar">
      <Card>
        <div className="flex items-center justify-between gap-2">
          <Button variant="secondary" aria-label="上一週" className="!px-3" onClick={() => onChangeWeek(addDaysYmd(weekMon, -7))}><ChevronLeft size={18} /></Button>
          <div className="text-center">
            <div className="text-base font-black text-stone-900">{weekMon.replaceAll('-', '/')} ～ {weekEnd.slice(5).replace('-', '/')}</div>
            <button type="button" className="text-xs font-semibold text-brand-700 underline"
              onClick={() => { const m = startOfWeekMonday(today); onChangeWeek(m); onSelectDate(today); }}>回到本週（今日 {today}）</button>
          </div>
          <Button variant="secondary" aria-label="下一週" className="!px-3" onClick={() => onChangeWeek(addDaysYmd(weekMon, 7))}><ChevronRight size={18} /></Button>
        </div>

        {weekTasks.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {weekTasks.map((t) => <TaskTag key={t.id} title={`${t.title}（${t.startDate.slice(5)}～${t.endDate.slice(5)}）`} />)}
          </div>
        )}

        <div className="mt-3">
          <Segmented ariaLabel="週表檢視切換" value={subMode} onChange={setSubMode}
            options={[{ value: 'summary', label: '重點' }, { value: 'timeline', label: '梯次明細' }, { value: 'batches', label: '單日鐘點' }]} />
        </div>

        {!onlySelf && <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="relative block sm:col-span-2">
            <Search size={15} className="pointer-events-none absolute left-3 top-3.5 text-stone-400" />
            <Input aria-label="週表搜尋姓名" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋姓名／階級" />
          </label>
          <Select aria-label="週表排組篩選" value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">全部排組</option>
            {depts.map((d) => <option key={d} value={d}>{d}</option>)}
          </Select>
        </div>}
      </Card>

      {onlySelf ? (
        <Notice tone="stone">這裡只顯示你自己的放假與留守；全連排假只有連長、管理者、假參可以查看。</Notice>
      ) : !canSeeStaffDetails && (
        <Notice tone="stone">個資與資料權限遮罩生效中：同袍欄位僅顯示連長已核定公告之<b>「休假（含放收假鐘點）」</b>與<b>「排定留守」</b>，不傳送未核定草稿、他人具體假別與處罰事由。</Notice>
      )}

      {subMode === 'summary' ? (
        <WeekClockSummary days={days} today={today} entries={onlySelf ? batchSource.filter((e) => e.personId === selfPersonId) : batchSource} />
      ) : subMode === 'timeline' ? (
        <>
          {/* 區塊一：本週放假梯次（與留守明確分開） */}
          <Card
            title={<span className="flex items-center gap-1.5"><Palmtree size={17} className="text-emerald-700" />本週放假梯次（{weekLeaveItems.length} 筆）</span>}
            right={<Badge tone="green">放假梯次</Badge>}
          >
            <div data-testid="week-leave-batches-section">
              {weekLeaveItems.length === 0 ? (
                <Empty>本週尚無已排定或已公告之放假梯次</Empty>
              ) : (
                <div className="space-y-2.5" data-testid="week-timeline-list">
                  <div className="grid grid-cols-12 items-center gap-1 text-[11px] font-bold text-stone-500">
                    <div className="col-span-5">排組・姓名・梯次</div>
                    <div className="col-span-7 grid grid-cols-7 text-center">
                      {days.map((d) => (
                        <button key={d} type="button" onClick={() => { onSelectDate(d); setSubMode('batches'); }}
                          className={`rounded py-0.5 hover:bg-stone-100 ${d === today ? 'font-black text-brand-700 underline' : restDayTextCls(d)}`}>
                          {dowLabel(d)}<div className="text-[9px]">{d.slice(8)}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {leaveBatchGroups.map((grp, gIdx) => (
                    <div key={grp.key} data-testid={`week-leave-batch-group-${gIdx}`} className="space-y-1.5 rounded-2xl bg-stone-50/90 p-2 ring-1 ring-emerald-200">
                      <div className="flex flex-wrap items-center justify-between gap-1 px-1 text-xs font-black text-emerald-950">
                        <span>📌 {grp.title}</span>
                        <Badge tone="green">共 {grp.items.length} 人</Badge>
                      </div>
                      {grp.items.map(({ id, person, entry, isStaffObj }) => {
                        const isSelf = person.personId === selfPersonId;
                        const sched = isStaffObj ? (entry as WeeklyScheduleEntry) : null;
                        const approved = !sched || sched.status === 'APPROVED';
                        const clockText = entry.startAt && entry.endAt
                          ? `${formatShortIso(entry.startAt)}放～${formatShortIso(entry.endAt)}收`
                          : `${entry.leaveStartDate}～${entry.leaveEndDate}`;
                        const needsFillType = Boolean(sched && sched.nonRegularDays > 0 && sched.allocations.length === 0);
                        const canFillNow = Boolean(sched && onFillLeaveTypes && (isSelf || canProxy) && (needsFillType || sched.status === 'REJECTED_BY_HR'));

                        return (
                          <div key={id} data-testid={`timeline-row-${person.personId}`} className="rounded-xl bg-white p-2.5 ring-1 ring-emerald-200">
                            <div className="grid grid-cols-12 items-center gap-1">
                              <div className="col-span-5 truncate text-xs">
                                <span className="font-black text-stone-900">{person.personDisplayName}</span>
                                <span className="ml-1 text-[10px] text-stone-500">{person.department}</span>
                              </div>
                              <div className="col-span-7 grid grid-cols-7 gap-0.5">
                                {days.map((d) => {
                                  const onDay = dateInRange(d, entry.leaveStartDate, entry.leaveEndDate);
                                  return (
                                    <div key={d} className={`flex h-6 items-center justify-center rounded text-[10px] font-black ${
                                      onDay ? (approved ? 'bg-emerald-600 text-white' : 'bg-amber-400 text-stone-950') : 'bg-stone-50 text-stone-400 ring-1 ring-stone-200/70'
                                    }`}>
                                      {onDay ? (approved ? '休' : '審') : '·'}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                              <div className="flex flex-wrap items-center gap-1">
                                {entry.batchLabel && <Badge tone="green">{entry.batchLabel}</Badge>}
                                {approved ? <PublicPresenceTag mode="LEAVE" clockHint={clockText} /> : sched && <ScheduleStatusTag status={sched.status} />}
                                {!approved && <span className="font-semibold text-stone-700">{clockText}</span>}
                                {sched && (isStaffRole || isSelf) && sched.allocations.length > 0 && (
                                  <Badge tone="blue">{sched.allocations.map((a) => `${LEAVE_TYPES[a.leaveType].label}${a.days}日`).join('、')}</Badge>
                                )}
                                {sched && (isStaffRole || isSelf) && needsFillType && (
                                  <Badge tone="amber">待補填假別 {sched.nonRegularDays} 日（未扣假）</Badge>
                                )}
                                {sched && canSeeStaffDetails && sched.cancelEarlyLeaveApplied && !sched.restoreEarlyLeave && (
                                  <PunishmentTag type="CANCEL_EARLY_LEAVE" />
                                )}
                              </div>
                              {canFillNow && sched && (
                                <Button variant="secondary" className="!min-h-[32px] !px-2.5 !py-1 !text-xs" onClick={() => onFillLeaveTypes!(sched)}>
                                  <Edit3 size={12} />補填假別
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {/* 區塊二：本週排定留守名單（與放假梯次明確分開，且留守不扣假） */}
          <Card
            title={<span className="flex items-center gap-1.5"><Shield size={17} className="text-stone-700" />本週排定留守（{weekStayItems.length} 筆）</span>}
            right={<Badge tone="stone">留守不扣假</Badge>}
          >
            <div data-testid="week-staybehind-section">
              {weekStayItems.length === 0 ? (
                <Empty>本週尚無排定假日／專案留守名單</Empty>
              ) : (
                <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
                  {weekStayItems.map(({ id, person, dates, entry, isStaffObj }) => {
                    const isSelf = person.personId === selfPersonId;
                    const sched = isStaffObj ? (entry as WeeklyScheduleEntry) : null;
                    const approved = !sched || sched.status === 'APPROVED';
                    return (
                      <div key={id} data-testid={`staybehind-row-${person.personId}`} className="rounded-xl bg-stone-100/80 p-2.5 ring-1 ring-stone-300">
                        <div className="grid grid-cols-12 items-center gap-1">
                          <div className="col-span-5 truncate text-xs">
                            <span className="font-black text-stone-900">{person.personDisplayName}</span>
                            <span className="ml-1 text-[10px] text-stone-500">{person.department}</span>
                          </div>
                          <div className="col-span-7 grid grid-cols-7 gap-0.5">
                            {days.map((d) => {
                              const isStay = dates.includes(d);
                              return (
                                <div key={d} className={`flex h-6 items-center justify-center rounded text-[10px] font-black ${
                                  isStay ? (approved ? 'bg-stone-800 text-white' : 'bg-amber-400 text-stone-950') : 'bg-white text-stone-400 ring-1 ring-stone-200/70'
                                }`}>
                                  {isStay ? '留' : '·'}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <PublicPresenceTag mode="STAYBEHIND" />
                          <span className="font-semibold text-stone-700">留守日：{dates.map((d) => d.slice(5).replace('-', '/')).join('、')}</span>
                          {sched && !approved && <ScheduleStatusTag status={sched.status} />}
                          {sched && (isStaffRole || isSelf) && sched.staybehindReason && (
                            <Badge tone="stone">原因：{sched.staybehindReason}</Badge>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>
        </>
      ) : (
        <WeekDayClockBatchesSection
          days={days}
          focusDay={focusDay}
          onSelectDate={onSelectDate}
          clockGroups={clockGroups}
          stayOnFocusDay={stayOnFocusDay}
          generalInCampCount={generalInCampCount}
          canSeeStaffDetails={canSeeStaffDetails}
          isStaffRole={isStaffRole}
          selfPersonId={selfPersonId}
        />
      )}
    </div>
  );
}
