import DutyRollcallLinkCard from '../rollcall/DutyRollcallLinkCard'; import { isRollcallStaff } from '../rollcall/RollcallMasterRunner'; import { compareDepartment } from '../../utils/departmentOrder';
import { useMemo, useState } from 'react';
import { AlertTriangle, Clock, Eye, Palmtree } from 'lucide-react';
import type { PageProps } from '../../App';
import { db, USE_EMULATOR } from '../../config/firebase';
import { resolveRollcallConnectionMode } from '../../config/runtimeFeatures';
import { ROLE_LABELS } from '../../constants/leaveTypes';
import {
  useManningRules, useNightOutRecords, usePublicCalendar, usePublicRoster,
} from '../../hooks/useCalendarAndCalculator';
import { useAllSchedules, useRollcallSyncList } from '../../hooks/useLedger';
import { useAllLeaveRequests } from '../../hooks/usePhase3Data';
import { toggleDutyReturnCheckoff, useDutyCheckoffsForDate } from '../../services/dutyCheckoffService';
import { resolveDutyNightOutSetterLabel, useDateDutyNightOutBans } from '../../services/nightOutPolicyService';
import type { YMD } from '../../types/models';
import {
  buildDutyDaySnapshot, mergeApprovedDutySlots,
} from '../../utils/dutyReportEngine';
import { formatDutySmsReport } from '../../utils/dutySmsReport';
import { useSmsNotes } from '../../services/smsNoteService';
import { activeDutyRole, can } from '../../utils/rbacGuard';
import {
  addDaysYmd, dowLabel, formatTaipeiDateTime, nowIsoTaipei, startOfWeekMonday, todayTaipei, weekDaysOf,
} from '../../utils/taipeiTime';
import { PunishmentTag } from '../calendar/StatusTag';
import { isPermanentDuty } from '../../services/adminService';
import { Badge, Card, Notice, Select } from '../ui';
import { resolveBanProposerLabel } from '../../services/nightOutBanProposalService';
import { DutyNightOutAndReportCards } from './DutyNightOutAndReportCards';
import DutySwapNoticeCard from './DutySwapNoticeCard';
import ActivityNoticesCard from '../hub/ActivityNoticesCard';
import { filterUnreadActivity, markActivitySeen, readActivitySeen, useAllActivityNotices } from '../../services/activityNoticeService';
import { DutyWeeklyOverviewCard } from './DutyWeeklyOverviewCard';
import DutyTabBar, { type DutyTab } from './DutyTabBar'; import { useEarlyReleases } from '../../services/earlyReleaseService';
import UnitNightOutEligibilityCard from './UnitNightOutEligibilityCard';

/**
 * Phase 4：值星官／值星班長專屬純檢視動態看板（精準對齊點名簿 App）：
 * - 100% 零准駁／改假／排表／處分按鈕防呆。
 * - 置頂四格動態：今日放假分梯（含 08:00 取消提早假警示）、今日收假分梯與現場清點打勾、
 *   今晚外散（當晚收）／外宿（隔日早收）名單、當下在營實到與留守編組統計（對齊 rollcall_leave_sync）。
 */
export default function DutyPage({ session, param }: PageProps) {
  const uid = session.account!.uid;
  const d = activeDutyRole(uid, session.duty);
  const today = todayTaipei();
  const weekMon = startOfWeekMonday(today);
  const selectableDays = useMemo(
    () => [...weekDaysOf(weekMon), ...weekDaysOf(addDaysYmd(weekMon, 7))],
    [weekMon],
  );
  const [focusDate, setFocusDate] = useState<YMD>(today);
  const [checkErr, setCheckErr] = useState<string | null>(null);
  const [tab, setTab] = useState<DutyTab>(param === 'rollcall' ? 'rollcall' : 'overview');
  const [capturedAtIso, setCapturedAtIso] = useState<string>(() => nowIsoTaipei());

  const isStaff = ['commander', 'manager', 'sub_manager', 'hr'].includes(session.account!.role);
  const canCheckoff = isStaff || d !== null;
  const canManageNightOutBan = can(session.roles, 'MANAGE_DUTY_NIGHTOUT_BAN');
  const setterLabel = resolveDutyNightOutSetterLabel(session.account!.role, d);
  const rollcallConnected = resolveRollcallConnectionMode({ useEmulator: USE_EMULATOR }) !== 'DISCONNECTED';

  const publicRoster = usePublicRoster(true);
  const publicCalendar = usePublicCalendar(true);
  const schedules = useAllSchedules(true, isStaff);
  const leaveRequests = useAllLeaveRequests(isStaff);
  const nightOuts = useNightOutRecords(true);
  const dutyNightOutBans = useDateDutyNightOutBans(focusDate, true);
  const rollcallSync = useRollcallSyncList(true);
  const manningRules = useManningRules(true);
  const checkoffs = useDutyCheckoffsForDate(focusDate, canCheckoff);
  const activityNotices = useAllActivityNotices(isStaff || d !== null);
  const smsNotes = useSmsNotes(isStaff || d !== null);
  const [activitySeen, setActivitySeen] = useState(() => readActivitySeen(uid));
  const activityUnread = filterUnreadActivity(activityNotices, uid, activitySeen).length;

  const activeRoster = useMemo(
    () => publicRoster.data
      .filter((r) => r.employmentStatus === 'ACTIVE')
      .sort((a, b) => compareDepartment(a.department, b.department) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant')),
    [publicRoster.data],
  );
  const rosterByPid = useMemo(() => new Map(activeRoster.map((r) => [r.personId, r])), [activeRoster]);
  const earlyReleases = useEarlyReleases();
  const approvedSchedules = useMemo(() => schedules.data.filter((s) => s.status === 'APPROVED'), [schedules.data]);
  const mergedSlots = useMemo(
    () => mergeApprovedDutySlots(approvedSchedules, publicCalendar.data, activeRoster, earlyReleases),
    [approvedSchedules, publicCalendar.data, activeRoster, earlyReleases],
  );

  const snapshot = useMemo(
    () => buildDutyDaySnapshot({
      focusDate, activeRoster, mergedSlots,
      nightOutRecords: nightOuts, dutyNightOutBans: dutyNightOutBans.bans,
      rollcallSyncDocs: rollcallSync.data,
      checkoffs, rules: manningRules,
    }),
    [focusDate, activeRoster, mergedSlots, nightOuts, dutyNightOutBans.bans, rollcallSync.data, checkoffs, manningRules],
  );

  const weekLeavePersonCount = useMemo(() => {
    const weekEnd = addDaysYmd(weekMon, 6);
    return new Set(
      mergedSlots
        .filter((s) => s.mode === 'LEAVE' && s.leaveStartDate && s.leaveEndDate && s.leaveStartDate <= weekEnd && s.leaveEndDate >= weekMon)
        .map((s) => s.personId),
    ).size;
  }, [mergedSlots, weekMon]);

  const reportText = useMemo(() => formatDutySmsReport({
    unitName: session.config.unitDisplayName, focusDate, capturedAtIso, activeRoster, mergedSlots, smsNotes,
    nightPasses: snapshot.nightPasses, nightStays: snapshot.nightStays, dutyNightOutBans: snapshot.dutyNightOutBans,
    leaveRequests: isStaff ? leaveRequests.data : undefined,
  }), [session.config.unitDisplayName, focusDate, capturedAtIso, activeRoster, mergedSlots, snapshot, isStaff, leaveRequests.data, smsNotes]);

  const handleToggleReturn = async (item: { personId: string; personDisplayName: string; department: string }, clock: string, nextChecked: boolean) => {
    if (!canCheckoff) return;
    setCheckErr(null);
    try {
      await toggleDutyReturnCheckoff(db, { date: focusDate, personId: item.personId, personDisplayName: item.personDisplayName,
        department: item.department, returnClock: clock, checked: nextChecked, actorUid: uid });
    } catch (e) { setCheckErr(e instanceof Error ? e.message : '清點同步失敗'); }
  };

  const m = snapshot.manning;

  if (publicRoster.loading) return <Card>載入值星人員動態與在職名冊中…</Card>;

  const showRollcall = d !== null || isStaff;
  const tabs = [
    { id: 'overview' as const, icon: '📊', label: '總覽' },
    { id: 'clock' as const, icon: '🚪', label: '放收假', count: snapshot.totalDepartingCount + snapshot.totalReturningCount - snapshot.checkedReturnCount, alert: snapshot.cancelEarlyDepartCount > 0 },
    { id: 'nightout' as const, icon: '🌙', label: '外散宿', count: snapshot.nightPasses.length + snapshot.nightStays.length + snapshot.dutyNightOutBans.length },
    { id: 'report' as const, icon: '📋', label: '回報' },
    ...(showRollcall ? [{ id: 'rollcall' as const, icon: '🔗', label: '點名簿' }] : []),
    { id: 'week' as const, icon: '📅', label: '週表' },
  ];
  const pick = (t: DutyTab) => { setTab(t); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const dateBar = (
    <div className="flex items-center justify-between gap-2 rounded-2xl bg-white px-3 py-2 shadow-sm ring-1 ring-stone-200">
      <span className="shrink-0 whitespace-nowrap text-base font-black text-stone-800">{tabs.find((t) => t.id === tab)?.icon} {tabs.find((t) => t.id === tab)?.label}</span>
      <Select aria-label="值星檢視日期" className="!h-9 !py-0 !text-xs" value={focusDate} onChange={(e) => setFocusDate(e.target.value)}>
        {selectableDays.map((wd) => <option key={wd} value={wd}>{wd}（週{dowLabel(wd)}）{wd === today ? '・今日' : ''}</option>)}
      </Select>
    </div>
  );

  return (
    <div className="space-y-3 pb-28" data-testid="duty-board-page">
      {dateBar}
      {tab === 'overview' && <>
        <DutySwapNoticeCard uid={uid} />
        {(isStaff || d !== null) && (
          <ActivityNoticesCard notices={activityNotices} uid={uid} unreadCount={activityUnread} onMarkRead={() => { markActivitySeen(uid); setActivitySeen(Date.now()); }} />
        )}
      <Card title={<span className="flex items-center gap-1.5"><Eye size={18} />{d ? '值星身分' : `${ROLE_LABELS[session.account!.role]}・${session.account!.role === 'commander' ? '全權' : '全連'}檢視`}</span>}>
        {d ? (
          <p className="text-sm">
            目前身分：<b>{ROLE_LABELS[d]}</b>{isPermanentDuty(session.duty) ? '（固定身分）' : `（${formatTaipeiDateTime(session.duty!.validFromMs)} ～ ${formatTaipeiDateTime(session.duty!.validUntilMs)}）`}。沿用原帳號密碼，連長取消指派即收回。
          </p>
        ) : (
          <p className="text-sm text-stone-600">此頁為全連當日即時動態：①放假離營 ②收假清點 ③今晚外散宿 ④在營實到／應到，下方分頁可看放收假名單、外散宿管制、回報簡訊、點名簿與週表，全部資料您都看得到。</p>
        )}
      </Card>

      <Card title={`${focusDate} 人員動態四格即時看板`}>
        <div className="grid grid-cols-2 gap-2 text-xs" data-testid="duty-manning-stats">
          <div className="rounded-xl bg-emerald-50 p-2.5 ring-1 ring-emerald-200/80">
            <div className="text-[11px] font-bold text-emerald-900">① 放假離營／當日休假</div>
            <div className="mt-0.5 text-lg font-black text-emerald-800">
              放 {snapshot.totalDepartingCount} 人・休 {m?.onLeaveTotal ?? 0} 人
            </div>
            <div className="text-[11px] text-stone-600">
              {snapshot.cancelEarlyDepartCount > 0 ? `🟠 含 08:00 取消提早假 ${snapshot.cancelEarlyDepartCount} 人` : `本週排休 ${weekLeavePersonCount}/${activeRoster.length} 人`}
            </div>
          </div>
          <div className="rounded-xl bg-sky-50 p-2.5 ring-1 ring-sky-200/80">
            <div className="text-[11px] font-bold text-sky-900">② 收假返營清點進度</div>
            <div className="mt-0.5 text-lg font-black text-sky-800">
              {snapshot.checkedReturnCount} / {snapshot.totalReturningCount} 人
            </div>
            <div className="text-[11px] text-stone-600">
              {snapshot.totalReturningCount === 0 ? '當日無收假梯次' : `待返營 ${snapshot.totalReturningCount - snapshot.checkedReturnCount} 人`}
            </div>
          </div>
          <div className="rounded-xl bg-violet-50 p-2.5 ring-1 ring-violet-200/80">
            <div className="text-[11px] font-bold text-violet-900">③ 今晚外散／外宿</div>
            <div className="mt-0.5 text-lg font-black text-violet-800">
              散 {snapshot.nightPasses.length}・宿 {snapshot.nightStays.length} 人
            </div>
            <div className="text-[11px] text-stone-600">
              {snapshot.dutyNightOutBans.length > 0
                ? `🛡️ 因勤務禁止 ${snapshot.dutyNightOutBans.length} 人（在營）｜夜點名留宿 ${snapshot.rollcallAlignment.overnightInCampCount} 人`
                : `夜點名留宿營區 ${snapshot.rollcallAlignment.overnightInCampCount} 人`}
            </div>
          </div>
          <div className="rounded-xl bg-brand-50 p-2.5 ring-1 ring-brand-200/80">
            <div className="text-[11px] font-bold text-brand-900">④ 當下在營實到／應到</div>
            <div className="mt-0.5 text-lg font-black text-brand-800">
              {m?.inCampTotal ?? activeRoster.length} / {m?.totalActive ?? activeRoster.length} 人
            </div>
            <div className="text-[11px] text-stone-600">
              官 {m?.byTier.OFFICER.inCamp ?? 0}/{m?.byTier.OFFICER.total ?? 0}・士 {m?.byTier.NCO.inCamp ?? 0}/{m?.byTier.NCO.total ?? 0}・兵 {m?.byTier.ENLISTED.inCamp ?? 0}/{m?.byTier.ENLISTED.total ?? 0}
            </div>
          </div>
        </div>

        <div className="mt-2.5 rounded-xl bg-stone-50 px-3 py-2 text-xs text-stone-700 ring-1 ring-stone-200/80" data-testid="duty-rollcall-alignment">
          <div className="flex flex-wrap items-center justify-between gap-1 font-bold text-stone-900">
            <span>點名簿同步對齊（rollcall_leave_sync）</span>
            <Badge tone={rollcallConnected ? 'blue' : 'amber'}>
              {rollcallConnected ? '單向提示・不覆蓋人工點名' : '尚未連接點名簿'}
            </Badge>
          </div>
          <p className="mt-0.5 text-[11px] text-stone-600">
            {!rollcallConnected ? (
              '目前尚未連接點名簿系統；當日在營與休假統計由休假存摺依在職現員與已核定假表獨立計算。'
            ) : rollcallSync.loading ? (
              '正在讀取點名簿同步狀態…'
            ) : (
              <>
                當日有效同步：休假 <b>{snapshot.rollcallAlignment.activeLeaveSyncCount}</b> 筆、外散 <b>{snapshot.rollcallAlignment.activeNightPassSyncCount}</b> 筆、外宿 <b>{snapshot.rollcallAlignment.activeNightStaySyncCount}</b> 筆。
              </>
            )}
          </p>
          {rollcallConnected && snapshot.rollcallAlignment.notices.map((n) => (
            <p key={n.syncId} className="mt-1 text-[11px] font-semibold text-amber-800">⚠️ [{n.state}] {n.notice}</p>
          ))}
        </div>
      </Card>
      </>}

      {tab === 'clock' && <Card title={<span className="flex items-center gap-1.5"><Clock size={17} />{focusDate} 放假／收假分梯名單與現場清點</span>}>
        {checkErr && <div className="mb-2"><Notice tone="red">{checkErr}</Notice></div>}
        <div className="space-y-3 text-xs" data-testid="duty-clock-batches">
          <div>
            <div className="mb-1 flex items-center justify-between font-black text-emerald-900">
              <span><Palmtree size={13} className="mr-1 inline" />今日放假離營分梯（{snapshot.totalDepartingCount} 人）</span>
              {snapshot.cancelEarlyDepartCount > 0 && (
                <Badge tone="amber"><AlertTriangle size={11} className="mr-0.5 inline" />08:00 取消提早假 {snapshot.cancelEarlyDepartCount} 人</Badge>
              )}
            </div>
            {snapshot.departBatches.length === 0 ? (
              <p className="text-stone-500">當日無放假離營梯次。</p>
            ) : (
              <div className="space-y-1.5">
                {snapshot.departBatches.map((g) => {
                  const has0800 = g.clock === '08:00' || g.items.some((i) => i.is0800Warning);
                  return (
                    <div key={g.clock} className={`rounded-xl p-2 ring-1 ${has0800 ? 'bg-amber-50 ring-amber-300' : 'bg-emerald-50/70 ring-emerald-200'}`}>
                      <div className="flex items-center justify-between font-bold">
                        <span className={has0800 ? 'text-amber-950' : 'text-emerald-950'}>
                          {g.clock} 放假梯次 {has0800 ? '（取消提早假管制・前一晚／早點名在營）' : ''}
                        </span>
                        <Badge tone={has0800 ? 'amber' : 'green'}>{g.items.length} 人</Badge>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {g.items.map((it) => (
                          <span key={it.personId} className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 font-bold text-stone-800 ring-1 ring-stone-200">
                            {it.personDisplayName}（{it.department}）
                            {it.is0800Warning && <PunishmentTag type="CANCEL_EARLY_LEAVE" />}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {snapshot.allDayAway.length > 0 && (
              <div className="mt-2 rounded-xl bg-stone-50 p-2 text-[11px] text-stone-700 ring-1 ring-stone-200">
                <b>跨日休假離營中（{snapshot.allDayAway.length} 人）：</b>
                {snapshot.allDayAway.map((a) => `${a.personDisplayName}（${a.department}）`).join('、')}
              </div>
            )}
          </div>

          <div className="border-t border-stone-100 pt-2.5">
            <div className="mb-1 flex items-center justify-between font-black text-sky-900">
              <span>今日收假返營分梯與現場清點（{snapshot.totalReturningCount} 人）</span>
              <Badge tone={snapshot.checkedReturnCount === snapshot.totalReturningCount && snapshot.totalReturningCount > 0 ? 'green' : 'blue'}>
                已清點 {snapshot.checkedReturnCount}/{snapshot.totalReturningCount}
              </Badge>
            </div>
            {snapshot.returnBatches.length === 0 ? (
              <p className="text-stone-500">當日無收假返營梯次（可由上方日期切換至收假日預覽或清點）。</p>
            ) : (
              <div className="space-y-2">
                {snapshot.returnBatches.map((g) => (
                  <div key={g.clock} className="rounded-xl bg-sky-50/70 p-2 ring-1 ring-sky-200">
                    <div className="flex items-center justify-between font-bold text-sky-950">
                      <span>{g.clock} 收假梯次</span>
                      <Badge tone="blue">{g.items.filter((x) => x.checked).length}/{g.items.length} 已返營</Badge>
                    </div>
                    <div className="mt-1.5 space-y-1">
                      {g.items.map((it) => (
                        <label
                          key={it.personId}
                          className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 ring-1 transition ${
                            it.checked ? 'bg-emerald-50 text-emerald-950 ring-emerald-300' : 'bg-white text-stone-900 ring-sky-200'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              className="h-5 w-5 accent-emerald-700"
                              data-testid={`duty-checkoff-${it.personId}`}
                              checked={it.checked}
                              disabled={!canCheckoff}
                              onChange={(e) => handleToggleReturn(it, g.clock, e.target.checked)}
                            />
                            <span>
                              <b className="text-xs">{it.personDisplayName}</b>
                              <span className="ml-1 text-[11px] text-stone-500">・{it.department}（{it.spanText}）</span>
                            </span>
                          </span>
                          <Badge tone={it.checked ? 'green' : 'stone'}>{it.checked ? '✓ 已返營' : '待清點'}</Badge>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Card>}

      {(tab === 'nightout' || tab === 'report') && <DutyNightOutAndReportCards
        show={tab}
        focusDate={focusDate}
        snapshot={snapshot}
        rosterByPid={rosterByPid}
        reportText={reportText}
        onRefreshCapture={() => setCapturedAtIso(nowIsoTaipei())}
        canManageNightOutBan={canManageNightOutBan} canApproveNightOutDay={['commander', 'manager'].includes(session.account!.role)}
        setterLabel={setterLabel}
        setterName={rosterByPid.get(session.person?.personId ?? '')?.personDisplayName ?? ''}
        actorUid={uid}
        role={session.account!.role} myPersonId={session.person?.personId ?? ''} banLabel={resolveBanProposerLabel(session.account!.role, d)}
      />}
      {tab === 'nightout' && isStaff && <UnitNightOutEligibilityCard today={today} duty={session.duty} />}
      {tab === 'rollcall' && showRollcall && <DutyRollcallLinkCard actorUid={uid} staff={isRollcallStaff(session.account!.role)} canConfirm={d !== null || ['commander', 'manager', 'hr'].includes(session.account!.role)} />}
      {tab === 'week' && <DutyWeeklyOverviewCard initialWeekMon={weekMon} activeRoster={activeRoster} mergedSlots={mergedSlots} />}
      <DutyTabBar items={tabs} value={tab} onChange={pick} />
    </div>
  );
}
