import { onlyRestDays } from '../../utils/leaveDateGuard'; import { useHonorGrants } from '../../services/honorGrantService';
import { useAdvanceOffsets } from '../../services/advanceOffsetService';
import SwapPage from '../swap/SwapPage';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarPlus, CalendarRange } from 'lucide-react';
import type { PageProps } from '../../App';
import {
  useManningRules, usePersonSeniorityData, usePublicCalendar, usePublicRoster, useUnitTasks,
} from '../../hooks/useCalendarAndCalculator';
import {
  personName, useAllHistory, useAllLeaveRecords, useAllOpenings, useAllPunishments, useAllSchedules, usePersonLedger, usePersonnelList,
} from '../../hooks/useLedger';
import { projectUnsettledFragmentDays } from '../../utils/fragmentPoolEngine';
import {
  useAllLeaveRequests, usePersonFractionalSettlements, usePersonLeaveRequests,
} from '../../hooks/usePhase3Data';
import type { WeeklyScheduleEntry, YMD } from '../../types/models';
import type { LeaveDurationMode } from '../../utils/leaveValidationEngine';
import { daysInMonth } from '../../utils/comfortLeaveEngine';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { computeDailyManningRange } from '../../utils/manningCalculator';
import { summarizePunishments } from '../../utils/punishmentEngine';
import { activeDutyRole, can } from '../../utils/rbacGuard';
import { computeDischarge } from '../../utils/separationAndDischargeEngine';
import { currentYearTaipei, daysBetween, startOfWeekMonday, todayTaipei } from '../../utils/taipeiTime';
import { buildWalletYear } from '../../utils/walletEngine';
import MyLeaveRequestsList from '../leave/MyLeaveRequestsList';
import { Badge, Button, Card, Notice } from '../ui';
import ApprovedVoucherCards from '../wallet/ApprovedVoucherCards';
import CalendarLeaveApplicationPanel from './CalendarLeaveApplicationPanel';
import { useResubmitDraft } from './useResubmitDraft';
import { ProxyPendingTypeFillCard } from './CalendarRoleActionBar';
import CalendarActionDock from './CalendarActionDock';
import { countRequestStatus } from './CalendarActionTiles';
import CalendarStaybehindPanel from './CalendarStaybehindPanel';
import HrWeeklyScheduleFlow from './HrWeeklyScheduleFlow';
import CalendarViewTiles from './CalendarViewTiles';
import ProxyScheduleReportModal from './ProxyScheduleReportModal';
import UnitMonthCalendar, { type PickedDayVisual } from './UnitMonthCalendar';
import UnitWeekCalendar from './UnitWeekCalendar';
import DayLeaveRosterCard from './DayLeaveRosterCard';
import MyPendingReportCard from '../leave/MyPendingReportCard';

export type CalView = 'month' | 'week' | 'my_requests' | 'swaps';
export type CalendarAction = 'schedule' | 'leave' | 'staybehind' | null;

export interface UnitCalendarPageProps extends PageProps {
  initialIntent?: CalendarAction;
  initialView?: CalView;
}

export default function UnitCalendarPage({ session, param, initialIntent = null, initialView }: UnitCalendarPageProps) {
  const today = todayTaipei();
  const curYear = currentYearTaipei();
  const uid = session.account!.uid;
  const selfPerson = session.person!;

  const isStaff = can(session.roles, 'VIEW_ALL_WALLETS');
  const isCommander = session.account!.role === 'commander';
  const canScheduleWeek = can(session.roles, 'SCHEDULE_WEEK'); // 假參與連長
  const canScheduleStaybehind = can(session.roles, 'SCHEDULE_STAYBEHIND'); // 僅假參／連長
  const canProxy = can(session.roles, 'PROXY_CREATE'); // 假參／管理者／連長
  const isDuty = activeDutyRole(uid, session.duty) !== null;
  const canViewOthers = can(session.roles, 'VIEW_OTHERS_LEAVE'); // 連長、管理者、副管理者、假參看得到他人排假
  const canSeeStaffDetails = isStaff || isDuty;

  const [calView, setCalView] = useState<CalView>(initialView ?? 'month');
  // 由存摺年度統計點月份跳來時（#/calendar/2027-03）直接開該月
  const [ym, setYm] = useState<{ year: number; month: number }>(() => (/^\d{4}-\d{2}$/.test(param ?? '')
    ? { year: Number(param!.slice(0, 4)), month: Number(param!.slice(5, 7)) }
    : { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }));
  const [weekStart, setWeekStart] = useState<YMD>(() => startOfWeekMonday(today));
  const [selectedDate, setSelectedDate] = useState<YMD>(today);
  const [activeAction, setActiveAction] = useState<CalendarAction>(() => (
    initialIntent === 'schedule' && canScheduleWeek ? 'schedule'
      : initialIntent === 'leave' ? 'leave'
        : initialIntent === 'staybehind' && canScheduleStaybehind ? 'staybehind' : null
  ));
  const [leaveMode, setLeaveMode] = useState<LeaveDurationMode>('DAYS');
  const [pickStart, setPickStart] = useState<YMD | null>(null);
  const [pickEnd, setPickEnd] = useState<YMD | null>(null);
  const [pickClicks, setPickClicks] = useState<number>(0);
  const [leaveVisualMap, setLeaveVisualMap] = useState<ReadonlyMap<YMD, PickedDayVisual>>(() => new Map());
  // 內容沒變就不換新物件，避免請假面板每次重算都觸發整頁重繪
  const setLeaveVisualMapIfChanged = useCallback((m: ReadonlyMap<YMD, PickedDayVisual>) => setLeaveVisualMap((prev) => (
    prev.size === m.size && [...m].every(([k, v]) => prev.get(k)?.tag === v.tag && prev.get(k)?.badgeText === v.badgeText) ? prev : m
  )), []);
  const [fillTargetEntry, setFillTargetEntry] = useState<WeeklyScheduleEntry | null>(null);
  const [listMsg, setListMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  useEffect(() => {
    if (initialIntent === 'schedule' && canScheduleWeek) { setCalView('month'); setActiveAction('schedule'); }
    else if (initialIntent === 'leave') { setCalView('month'); setActiveAction('leave'); }
  }, [initialIntent, canScheduleWeek]);

  const publicRoster = usePublicRoster(true);
  const mySeniority = usePersonSeniorityData(selfPerson.personId);
  const publicCalendar = usePublicCalendar(true);
  const unitTasks = useUnitTasks(true);
  const manningRules = useManningRules(true);

  const myLedger = usePersonLedger(selfPerson.personId); const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const myFragSettle = usePersonFractionalSettlements(selfPerson.personId);
  const myRequests = usePersonLeaveRequests(selfPerson.personId);
  const mySettlements = usePersonFractionalSettlements(selfPerson.personId);

  const staffPersonnel = usePersonnelList(isStaff);
  const staffSchedules = useAllSchedules(canSeeStaffDetails, isStaff);
  const staffRecords = useAllLeaveRecords(isStaff);
  const staffRequests = useAllLeaveRequests(isStaff);
  const staffPunishments = useAllPunishments(isStaff);
  const staffOpenings = useAllOpenings(canScheduleStaybehind || canScheduleWeek);
  const staffHistory = useAllHistory(canScheduleStaybehind || canScheduleWeek);

  const activePeople = useMemo(
    () => staffPersonnel.data
      .filter((p) => p.employmentStatus === 'ACTIVE')
      .sort((a, b) => personName(a).localeCompare(personName(b), 'zh-Hant')),
    [staffPersonnel.data],
  );

  const myStatus = useMemo(() => countRequestStatus(myRequests.data), [myRequests.data]);
  const savedScheduleDraftCount = useMemo(
    () => (canScheduleWeek ? staffSchedules.data.filter((s) => s.status === 'DRAFT' && s.mode === 'LEAVE').length : 0),
    [canScheduleWeek, staffSchedules.data],
  );

  const monthManningMap = useMemo(() => {
    const first = `${ym.year}-${String(ym.month).padStart(2, '0')}-01`;
    const last = `${ym.year}-${String(ym.month).padStart(2, '0')}-${String(daysInMonth(ym.year, ym.month)).padStart(2, '0')}`;
    const slots = canSeeStaffDetails
      ? staffSchedules.data.filter((s) => s.status !== 'REJECTED_BY_HR')
      : publicCalendar.data.filter((c) => c.state === 'PUBLISHED');
    const days = computeDailyManningRange({
      rangeStart: first, rangeEnd: last, activeRoster: publicRoster.data, slots, rules: manningRules,
    });
    return new Map(days.map((d) => [d.date, d]));
  }, [ym, canSeeStaffDetails, staffSchedules.data, publicCalendar.data, publicRoster.data, manningRules]);

  const canSeeDayRoster = canViewOthers || isDuty; // 連長、管理者、假參、值星點日期看當天名單
  const [rosterDate, setRosterDate] = useState<YMD | null>(null);

  const handlePickDate = (ymd: YMD) => {
    setRosterDate(ymd);
    if (!pickStart || pickClicks >= 2) {
      setPickStart(ymd);
      setPickEnd(ymd);
      setPickClicks(1);
    } else if (ymd < pickStart) {
      setPickEnd(pickStart);
      setPickStart(ymd);
      setPickClicks(2);
    } else {
      setPickEnd(ymd);
      setPickClicks(2);
    }
  };

  const resetPickedDates = () => { setPickStart(null); setPickEnd(null); setPickClicks(0); setLeaveVisualMap(new Map()); };
  const resubmit = useResubmitDraft(uid, (r) => {
    setCalView('month'); setPickStart(r.startDate); setPickEnd(r.endDate); setPickClicks(2); setActiveAction('leave');
  }, (t) => { resetPickedDates(); setActiveAction(null); setDockToast(t); });
  const [dockToast, setDockToast] = useState<string | null>(null);

  const jumpToWeekDetail = (ymd: YMD) => {
    setSelectedDate(ymd);
    setWeekStart(startOfWeekMonday(ymd));
    setCalView('week');
  };

  const effProfile = resolveEffectiveProfile(selfPerson);
  const walletForYear = (y: number) => {
    const op = myLedger.openings.find((o) => o.year === y) ?? null;
    const fragmentProjectedDays = projectUnsettledFragmentDays({ personId: selfPerson.personId, year: y, uptoYearMonth: today.slice(0, 7), records: myLedger.records, settlements: myFragSettle });
    return buildWalletYear({ honorGrants, advanceOffsets,
      personId: selfPerson.personId, year: y, history: myLedger.history, records: myLedger.records, schedules: myLedger.schedules,
      opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: effProfile.isIndigenous,
      rules: session.rules, returnResetDate: selfPerson.returnResetDate ?? null,
      person: selfPerson, seniorityRecord: mySeniority.record, fragmentProjectedDays,
    });
  };
  const curWallet = walletForYear(curYear);
  const myPun = summarizePunishments(myLedger.punishments, today);
  const rowOf = (t: string) => curWallet.rows.find((r) => r.leaveType === t);
  const discharge = computeDischarge({
    today, expectedDischargeDate: effProfile.expectedDischargeDate || null,
    comfortRemaining: rowOf('COMFORT')?.remaining ?? 0, compensatory: rowOf('COMPENSATORY')?.remaining ?? 0,
    honor: rowOf('HONOR')?.remaining ?? 0, advanceDebt: rowOf('ADVANCE')?.remaining ?? 0,
    unexecutedConfinementDays: myPun.unexecutedConfinementDays, rules: session.rules,
  });

  const pendingTypeSchedules = useMemo(() => {
    const src = canProxy ? staffSchedules.data : myLedger.schedules;
    return src.filter(
      (s) => s.mode === 'LEAVE'
        && s.status !== 'DRAFT'
        && ((s.nonRegularDays > 0 && s.allocations.length === 0) || (s.status === 'REJECTED_BY_HR' && !s.voidedByCommander)),
    );
  }, [canProxy, staffSchedules.data, myLedger.schedules]);

  const fillTargetPerson = useMemo(() => {
    if (!fillTargetEntry) return null;
    if (fillTargetEntry.personId === selfPerson.personId) return selfPerson;
    return activePeople.find((p) => p.personId === fillTargetEntry.personId) ?? null;
  }, [fillTargetEntry, selfPerson, activePeople]);

  const activeCount = publicRoster.data.filter((r) => r.employmentStatus === 'ACTIVE').length;
  const pickedDaysCount = pickStart && pickEnd ? daysBetween(pickStart, pickEnd) + 1 : 0;

  const restOnly = pickStart && pickEnd && onlyRestDays(pickStart, pickEnd);
  const selectionHint = activeAction === 'schedule' && canScheduleWeek
    ? '👆 點起日、再點迄日，選好按下方「繼續排週表」'
    : restOnly ? '全為例假，無須請假；要前一天 12:00 先放或延後半天收，可多請半天（扣 0.5 日）。'
    : '👆 點起日、再點迄日（週末、國定假日自動算例假不扣），選好按下方「下一步」';

  if (publicRoster.loading || publicCalendar.loading) {
    return <Card>載入休假行事曆中…</Card>;
  }

  return (
    <div className={`space-y-3 ${calView === 'month' ? 'pb-28' : ''}`} data-testid="unified-calendar-hub">
      <ApprovedVoucherCards
        canDeleteTestOrder={isCommander}
        person={selfPerson} schedules={myLedger.schedules} publicRoster={publicRoster.data}
        today={today} walletForYear={walletForYear} lockAdvanceLeave={discharge.lockAdvanceLeave}
        actorUid={uid} isSelf canProxy={canProxy}
      />

      {canProxy
        ? <ProxyPendingTypeFillCard entries={pendingTypeSchedules} onSelect={(s) => setFillTargetEntry(s)} />
        : <MyPendingReportCard entries={pendingTypeSchedules} onSelect={(s) => setFillTargetEntry(s)} />}

      <Card
        title={<span className="flex items-center gap-1.5"><CalendarRange size={18} />請假申請・休假行事曆</span>}
        right={<Badge tone="blue">動態在職 {activeCount} 人</Badge>}
      >
        <CalendarViewTiles value={calView} onChange={setCalView} counts={{ my_requests: myStatus.pending + myStatus.rejected }} alert={{ my_requests: myStatus.rejected > 0 }} />
      </Card>

      {calView === 'swaps' ? (
        <SwapPage session={session} param={null} />
      ) : calView === 'my_requests' ? (
        <div className="space-y-3">
          {listMsg && <Notice tone={listMsg.tone}>{listMsg.text}</Notice>}
          <MyLeaveRequestsList
            requests={myRequests.data} records={myLedger.records}
            settlements={mySettlements} actorUid={uid} busy={false} onMessage={setListMsg} onResubmit={resubmit.start} canDeleteTest={isCommander}
          />
        </div>
      ) : calView === 'week' ? (
        <UnitWeekCalendar
          weekStart={weekStart} selectedDate={selectedDate} today={today}
          onChangeWeek={(m) => { setWeekStart(m); setSelectedDate(m); }}
          onSelectDate={setSelectedDate}
          activeRoster={publicRoster.data} publicEntries={publicCalendar.data}
          staffSchedules={staffSchedules.data} canSeeStaffDetails={canSeeStaffDetails}
          isStaffRole={isStaff} canProxy={canProxy} selfPersonId={selfPerson.personId}
          myOwnSchedules={myLedger.schedules} unitTasks={unitTasks.data}
          onFillLeaveTypes={(entry) => setFillTargetEntry(entry)}
          onlySelf={!canViewOthers}
        />
      ) : (
        <>
          {canScheduleWeek && activeAction !== 'schedule' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-brand-50 px-3.5 py-2.5 text-xs ring-1 ring-brand-200">
              <span className="font-bold text-brand-950">
                假參排週表：先框選月曆日期 ➔ 勾選人員存成區塊 ➔ 全部排完一次呈報連長
                {savedScheduleDraftCount > 0 ? `（目前尚有 ${savedScheduleDraftCount} 筆已存區塊草稿待呈報）` : ''}
              </span>
              <Button className="!px-3 !py-1.5 !text-xs" onClick={() => setActiveAction('schedule')}>
                <CalendarPlus size={14} />{savedScheduleDraftCount > 0 ? '檢視區塊／繼續排週表' : '開始排週表'}
              </Button>
            </div>
          )}

          <UnitMonthCalendar
            year={ym.year} month={ym.month} today={today}
            onChangeMonth={(y, m) => setYm({ year: y, month: m })}
            manningByDate={monthManningMap} unitTasks={unitTasks.data}
            mySchedules={myLedger.schedules} myRequests={myRequests.data}
            myRecords={myLedger.records} myPunishments={myLedger.punishments}
            pickStart={pickStart} pickEnd={pickEnd}
            pickedVisualByDate={activeAction === 'leave' && !restOnly ? leaveVisualMap : undefined}
            onPickDate={handlePickDate}
            selectionHint={selectionHint}
            canManageTasks={canProxy} showManningAlerts={isStaff} actorUid={uid}
          />

          {canSeeDayRoster && rosterDate && (
            <DayLeaveRosterCard
              date={rosterDate} activeRoster={publicRoster.data} schedules={staffSchedules.data}
              publicEntries={publicCalendar.data} showPending={canViewOthers}
            />
          )}

          <CalendarActionDock
            pickStart={pickStart} pickEnd={pickEnd} pickedDaysCount={pickedDaysCount}
            activeAction={activeAction} leaveMode={leaveMode} onPickLeaveMode={setLeaveMode}
            canScheduleWeek={canScheduleWeek} canScheduleStaybehind={canScheduleStaybehind} canProxy={canProxy}
            savedScheduleDraftCount={savedScheduleDraftCount} onSelectAction={setActiveAction} unitTasks={unitTasks.data}
            onJumpToWeek={jumpToWeekDetail} onClearSelection={() => { resetPickedDates(); setActiveAction(null); }}
            successText={dockToast} onSuccessShown={() => setDockToast(null)}
          >

          {activeAction === 'schedule' && canScheduleWeek && (
            <HrWeeklyScheduleFlow
              pickStart={pickStart} pickEnd={pickEnd} onResetDates={resetPickedDates}
              activePeople={activePeople} allSchedules={staffSchedules.data} allRecords={staffRecords.data}
              allRequests={staffRequests.data} allPunishments={staffPunishments.data} manningRules={manningRules}
              allOpenings={staffOpenings.data} allHistory={staffHistory.data} rules={session.rules}
              duty={session.duty} actorUid={uid} today={today}
            />
          )}

          {activeAction === 'leave' && (
            <CalendarLeaveApplicationPanel
              selfPerson={selfPerson} actorUid={uid} canProxy={canProxy} activePeople={activePeople}
              pickStart={pickStart} pickEnd={pickEnd}
              onVisualMapChange={setLeaveVisualMapIfChanged}
              publicRoster={publicRoster.data} publicCalendar={publicCalendar.data} rules={session.rules}
              onSubmitted={resubmit.onSubmitted} prefill={resubmit.prefill} mode={leaveMode} onModeChange={setLeaveMode}
            />
          )}

          {activeAction === 'staybehind' && canScheduleStaybehind && (
            <CalendarStaybehindPanel onSubmitted={(t) => { resetPickedDates(); setActiveAction(null); setDockToast(t); }}
              pickStart={pickStart} pickEnd={pickEnd} onResetDates={resetPickedDates}
              activePeople={activePeople} allSchedules={staffSchedules.data} allRecords={staffRecords.data}
              allRequests={staffRequests.data} allPunishments={staffPunishments.data} manningRules={manningRules}
              duty={session.duty} allOpenings={staffOpenings.data} allHistory={staffHistory.data}
              actorUid={uid} today={today}
            />
          )}
          </CalendarActionDock>
        </>
      )}

      <ProxyScheduleReportModal
        entry={fillTargetEntry}
        targetPerson={fillTargetPerson}
        today={today}
        rules={session.rules}
        actorUid={uid}
        isSelfOnly={fillTargetEntry?.personId === selfPerson.personId && !canProxy}
        onClose={() => setFillTargetEntry(null)}
      />
    </div>
  );
}
