import { scheduleRestOnlyIssue } from '../../utils/leaveDateGuard';
import { useMemo, useState } from 'react';
import { Check, CheckCheck, ShieldAlert, SlidersHorizontal, XCircle, Zap } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { useAllSeniorityRequests } from '../../hooks/useCalendarAndCalculator';
import { useAllHistoryProposals, useAllLeaveRecords, useAllPunishments, useAllSchedules, usePersonnelList, useRollcallSyncList } from '../../hooks/useLedger';
import { useAllLeaveRequests, useAllSwapRequests } from '../../hooks/usePhase3Data';
import { setCommanderDelegating } from '../../services/adminService';
import { useDateDutyNightOutBans, useUpcomingPendingDutyBans } from '../../services/nightOutPolicyService';
import { useUpcomingNightOutDayApprovals } from '../../services/nightOutDayApprovalService';
import { finalApproveWeeklySchedule, passInitialReview, scheduleSyncId } from '../../services/leaveApprovalService';
import type { StaybehindConflictDecision, WeeklyScheduleEntry } from '../../types/models';
import { todayTaipei } from '../../utils/taipeiTime';
import { Button, Card, Notice, Sheet } from '../ui';
import RejectChooser, { rejectButtonLabel } from './RejectChooser';
import { useSavingsOrderIssues } from '../../hooks/useSavingsOrderIssues';
import { verifySchedule } from '../../services/walletVerifyService';
import { useScheduleAuthors } from '../../services/weeklyScheduleService';
import ReviewLaneTiles, { type ReviewLane } from './ReviewLaneTiles';
import CommanderScheduleAdjustSheet from './CommanderScheduleAdjustSheet';
import LeaveRequestReviewSection from './LeaveRequestReviewSection';
import FinalBatchGroups from './FinalBatchGroups';
import BatchRejectChooser from './BatchRejectChooser';
import MiniBtn from './MiniBtn';
import StaybehindConflictDecisionBox, { hasStayConflicts } from './StaybehindConflictDecisionBox';
import ScheduleSummaryRow from './ScheduleSummaryRow';
import SeniorityReviewSection from './SeniorityReviewSection';
import SwapReviewSection from './SwapReviewSection';
import ProcessedLane from './ProcessedLane';
import BackfillReviewSection from './BackfillReviewSection'; import AdvanceOffsetReviewCard from './AdvanceOffsetReviewCard';
import OverdueAutoFillCard from './OverdueAutoFillCard';
import NightOutBanReviewCard from '../nightout/NightOutBanReviewCard';
import AbsenceRequestBanner from '../hub/AbsenceRequestBanner';
import EarlyReleaseBanner from '../hub/EarlyReleaseBanner';
import NightOutDayApprovalCard from '../nightout/NightOutDayApprovalCard';
import NightOutDirectiveReviewCard from '../nightout/NightOutDirectiveReviewCard';
import ActivityNoticesCard from '../hub/ActivityNoticesCard';
import { filterUnreadActivity, markActivitySeen, readActivitySeen, useAllActivityNotices } from '../../services/activityNoticeService';

type Lane = ReviewLane;

export default function ApprovalWorkbenchPage({ session }: PageProps) {
  const role = session.account!.role;
  const uid = session.account!.uid;
  const isCmd = role === 'commander';
  const isMgr = role === 'manager';
  const delegating = session.config.commanderDelegating;
  const canFinal = isCmd || (isMgr && delegating);
  const today = todayTaipei();
  const authors = useScheduleAuthors(true);

  const list = usePersonnelList(true);
  const schedules = useAllSchedules(true);
  const records = useAllLeaveRecords(true);
  const punishments = useAllPunishments(true);
  const syncDocs = useRollcallSyncList(true);
  const seniorityReqs = useAllSeniorityRequests(true);
  const leaveReqs = useAllLeaveRequests(true);
  const swapReqs = useAllSwapRequests(true);
  const proposals = useAllHistoryProposals(true);
  const upcomingDayApprovals = useUpcomingNightOutDayApprovals(today, true);
  const upcomingPendingBans = useUpcomingPendingDutyBans(today, true);
  const todayDutyBans = useDateDutyNightOutBans(today, true);
  const activityNotices = useAllActivityNotices(true);
  const [activitySeen, setActivitySeen] = useState(() => readActivitySeen(uid));
  const activityUnread = filterUnreadActivity(activityNotices, uid, activitySeen).length;
  const dayApprovalDates = useMemo(() => {
    // 已核定、已退回的也列出來，連長才能收回或重新核定
    const dates = new Set(upcomingDayApprovals.list.map((a) => a.date));
    for (const b of upcomingPendingBans) dates.add(b.date);
    if (todayDutyBans.bans.length > 0) dates.add(today);
    return [...dates].sort();
  }, [upcomingDayApprovals.list, upcomingPendingBans, todayDutyBans.bans.length, today]);

  const [lane, setLane] = useState<Lane>('initial');
  const [rejectTarget, setRejectTarget] = useState<WeeklyScheduleEntry | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<WeeklyScheduleEntry | null>(null);
  const [batchReject, setBatchReject] = useState<readonly WeeklyScheduleEntry[] | null>(null);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red' | 'amber'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const personMap = useMemo(() => new Map(list.data.map((p) => [p.personId, p])), [list.data]);
  const syncMap = useMemo(() => new Map(syncDocs.data.map((d) => [d.syncId, d])), [syncDocs.data]);

  const initialList = useMemo(
    () => schedules.data
      .filter((s) => s.status === 'PENDING_HR' || s.status === 'AWAITING_REPORT')
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant')),
    [schedules.data],
  );
  const finalList = useMemo(
    () => schedules.data
      .filter((s) => s.status === 'PENDING_COMMANDER')
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant')),
    [schedules.data],
  );
  const checkList = useMemo(() => [...initialList, ...finalList], [initialList, finalList]);
  const orderIssues = useSavingsOrderIssues({ enabled: true, check: checkList, people: list.data, records: records.data, schedules: schedules.data, rules: session.rules, requests: leaveReqs.data });
  const hasIssue = (e: WeeklyScheduleEntry) => Boolean(scheduleRestOnlyIssue(e)) || orderIssues.has(e.id);
  const orderNote = (e: WeeklyScheduleEntry) => hasIssue(e)
    && <div className="flex items-start gap-1 text-xs font-bold text-red-700" data-testid={`order-issue-${e.id}`}><ShieldAlert size={14} className="mt-0.5 shrink-0" />{scheduleRestOnlyIssue(e) ?? `${orderIssues.get(e.id)}（請退回使用者重填）`}</div>;
  const approvedList = useMemo(
    () => schedules.data
      .filter((s) => s.status === 'APPROVED' || s.status === 'REJECTED_BY_HR' || (isCmd && s.status === 'DRAFT' && !!s.rejectionReason))
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant')),
    [schedules.data, isCmd],
  );
  const pendingSeniorityCount = useMemo(
    () => seniorityReqs.data.filter((r) => r.status === 'PENDING_HR' || r.status === 'PENDING_COMMANDER').length,
    [seniorityReqs.data],
  );
  const pendingLeaveReqCount = useMemo(
    () => leaveReqs.data.filter((r) => r.status === 'PENDING_HR' || r.status === 'PENDING_COMMANDER' || r.status === 'AWAITING_BATTALION').length,
    [leaveReqs.data],
  );
  const pendingSwapCount = useMemo(
    () => swapReqs.data.filter((s) => s.status === 'PENDING_HR' || s.status === 'PENDING_COMMANDER').length,
    [swapReqs.data],
  );

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };

  const approveMany = (items: readonly WeeklyScheduleEntry[]) => run(async () => {
    let ok = 0;
    const skipped = items.filter((x) => hasStayConflicts(x) || hasIssue(x)).length;
    for (const item of items.filter((x) => !hasStayConflicts(x) && !hasIssue(x))) {
      await verifySchedule(db, item, personMap.get(item.personId));
      await finalApproveWeeklySchedule(db, {
        entry: item, actor: { uid, role }, commanderDelegating: delegating, directOverride: false,
        person: personMap.get(item.personId) ?? null, existingRecords: records.data,
        existingPunishments: punishments.data, existingSync: syncMap.get(scheduleSyncId(item.id)) ?? null,
      });
      ok++;
    }
    return `整批核定並公告完成：共 ${ok} 筆（已發送核定憑證卡並同步公開行事曆／點名簿）${skipped ? `；${skipped} 筆含留守衝突、全是例假或假別順序問題，請逐筆處理` : ''}`;
  });

  const approveOne = (entry: WeeklyScheduleEntry, directOverride: boolean, staybehindDecisions?: Record<string, StaybehindConflictDecision>) =>
    run(async () => {
      await verifySchedule(db, entry, personMap.get(entry.personId));
      const res = await finalApproveWeeklySchedule(db, {
        entry, actor: { uid, role }, commanderDelegating: delegating, directOverride, staybehindDecisions,
        sourceSchedules: schedules.data, syncFor: (id) => syncMap.get(id) ?? null,
        person: personMap.get(entry.personId) ?? null, existingRecords: records.data,
        existingPunishments: punishments.data, existingSync: syncMap.get(scheduleSyncId(entry.id)) ?? null,
      });
      const tag = res.approvalMode === 'COMMANDER_DIRECT_OVERRIDE'
        ? '⚡連長越級直批' : res.approvalMode === 'DELEGATE_MANAGER' ? '管理者代理複審' : '連長複審';
      return `${tag}核准：${entry.personDisplayName}（${entry.weekStart} 週）已公告並發送核定憑證卡${res.synced ? '，已同步至點名簿 rollcall_leave_sync' : ''}`;
    });

  const rejectBtn = (e: WeeklyScheduleEntry) => {
    const label = rejectButtonLabel({ kind: 'S', s: e }, isCmd);
    return label && <Button variant="danger" disabled={busy} onClick={() => setRejectTarget(e)}><XCircle size={16} />{label}</Button>;
  };

  const blockedInitial = (e: WeeklyScheduleEntry) => (!e.id.startsWith('CAL_') && e.nonRegularDays > 0 && e.allocations.length === 0) || hasIssue(e);
  const initialNote = (e: WeeklyScheduleEntry) => (
    <>
      {!e.id.startsWith('CAL_') && e.nonRegularDays > 0 && e.allocations.length === 0 && (
        <div className="flex items-center gap-1 text-xs font-semibold text-amber-700">
          <ShieldAlert size={14} />尚有非例假 {e.nonRegularDays} 日未回報核銷假別（可退回提醒補正）
        </div>
      )}
      {orderNote(e)}
    </>
  );
  const passMany = (items: readonly WeeklyScheduleEntry[]) => run(async () => {
    for (const e of items) { await verifySchedule(db, e, personMap.get(e.personId)); await passInitialReview(db, e, uid); }
    return items.length === 1 ? `初審通過：${items[0].personDisplayName} 已送複審匣` : `整批初審通過 ${items.length} 人，已送複審匣`;
  });

  return (
    <div className="space-y-3">
      <ReviewLaneTiles lane={lane} onChange={setLane} counts={{ initial: initialList.length, final: finalList.length, requests: pendingLeaveReqCount, swaps: pendingSwapCount, seniority: pendingSeniorityCount, synced: 0, backfill: proposals.data.filter((p) => p.status === 'PENDING').length }} />
      <AbsenceRequestBanner role={role} uid={uid} />
      <EarlyReleaseBanner reviewOnly canApprove={canFinal} uid={uid} />
      <NightOutBanReviewCard today={today} actorUid={uid} hideWhenEmpty readOnly={!isCmd} />
      <NightOutDirectiveReviewCard today={today} actorUid={uid} readOnly={!isCmd} />
      <AdvanceOffsetReviewCard actorUid={uid} canDecide={canFinal} />
      {dayApprovalDates.map((d) => (
        <NightOutDayApprovalCard
          key={d}
          date={d}
          banCount={d === today ? todayDutyBans.bans.length : undefined}
          setterLabel={null}
          canApprove={isCmd || role === 'manager'}
          canDecideBanRequests={isCmd}
          showBanDetails
          actorUid={uid}
          myName=""
          myPersonId={session.person?.personId}
        />
      ))}
      {(isCmd || role === 'hr') && <OverdueAutoFillCard actor={{ uid, role }} commanderDelegating={delegating} today={today} rules={session.rules}
        people={list.data} schedules={schedules.data} records={records.data} punishments={punishments.data} syncDocs={syncDocs.data} />}
      {(activityNotices.length > 0) && (
        <details open={activityUnread > 0} className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-stone-200">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between text-sm font-black text-stone-800">
            <span>🔔 連隊異動通知（人員／刪除／變更／核准）</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-black ${activityUnread > 0 ? 'bg-red-600 text-white' : 'bg-stone-100 text-stone-600'}`}>
              {activityUnread > 0 ? `未讀 ${activityUnread}` : `${activityNotices.length} 筆`}
            </span>
          </summary>
          <div className="mt-2">
            <ActivityNoticesCard bare notices={activityNotices} uid={uid} unreadCount={activityUnread} onMarkRead={() => { markActivitySeen(uid); setActivitySeen(Date.now()); }} />
          </div>
        </details>
      )}

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}


      {lane === 'initial' && (
        <Card title={`初審工作台（${initialList.length} 筆）`}>
          <FinalBatchGroups list={initialList} canFinal busy={busy} testPrefix="initial" emptyText="目前無待初審單據" approveLabel="整批初審通過" blocked={blockedInitial}
            authorOf={(e) => authors.get(e.id)} canReject={(e) => !!rejectButtonLabel({ kind: 'S', s: e }, isCmd)}
            onApproveGroup={(es) => passMany(es.filter((e) => !blockedInitial(e)))} onRejectGroup={setBatchReject}
            renderNote={initialNote}
            renderActions={(e) => (
              <>
                <MiniBtn tone="ok" disabled={busy || blockedInitial(e)} onClick={() => passMany([e])}><Check size={15} />通過</MiniBtn>
                {rejectButtonLabel({ kind: 'S', s: e }, isCmd) && <MiniBtn tone="bad" disabled={busy} onClick={() => setRejectTarget(e)}><XCircle size={15} />退回</MiniBtn>}
                {isCmd && !blockedInitial(e) && !hasStayConflicts(e) && <MiniBtn tone="zap" disabled={busy} onClick={() => approveOne(e, true)}><Zap size={15} />直批</MiniBtn>}
              </>
            )}
            renderItem={(e) => (
              <li key={e.id} data-testid={`initial-item-${e.id}`} className="space-y-2 py-3 text-sm">
                <ScheduleSummaryRow entry={e} author={authors.get(e.id)} />
                {initialNote(e)}
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" disabled={busy || blockedInitial(e)} onClick={() => passMany([e])}>
                    <Check size={16} />初審通過送複審
                  </Button>
                  {rejectBtn(e)}
                  {isCmd && !blockedInitial(e) && !hasStayConflicts(e) && (
                    <Button disabled={busy} onClick={() => approveOne(e, true)}>
                      <Zap size={16} />⚡連長越級直批
                    </Button>
                  )}
                </div>
              </li>
            )} />
        </Card>
      )}

      {lane === 'final' && (
        <Card
          title={`待連長核定／複審准假匣（${finalList.length} 筆）`}
          right={canFinal && finalList.length >= 1 && (
            <Button disabled={busy} onClick={() => approveMany(finalList)}>
              <CheckCheck size={16} />整批核定並公告
            </Button>
          )}
        >
          <FinalBatchGroups list={finalList} canFinal={canFinal} blocked={hasIssue} busy={busy} onApproveGroup={approveMany}
            authorOf={(e) => authors.get(e.id)} canReject={(e) => !!rejectButtonLabel({ kind: 'S', s: e }, isCmd)} onRejectGroup={setBatchReject}
            renderNote={orderNote}
            renderActions={(e) => (
              <>
                {canFinal && !hasIssue(e) && <MiniBtn tone="ok" disabled={busy} onClick={() => approveOne(e, false)}><CheckCheck size={15} />核定</MiniBtn>}
                {rejectButtonLabel({ kind: 'S', s: e }, isCmd) && <MiniBtn tone="bad" disabled={busy} onClick={() => setRejectTarget(e)}><XCircle size={15} />退回</MiniBtn>}
                {canFinal && <MiniBtn tone="plain" disabled={busy} onClick={() => setAdjustTarget(e)}><SlidersHorizontal size={14} />微調</MiniBtn>}
              </>
            )}
            renderItem={(e) => (
            <li key={e.id} data-testid={`final-item-${e.id}`} className="space-y-2 py-3 text-sm">
              <ScheduleSummaryRow entry={e} author={authors.get(e.id)} />
              {orderNote(e)}
              {hasStayConflicts(e) && (
                <StaybehindConflictDecisionBox entry={e} isCommander={isCmd} busy={busy} onApprove={(d) => approveOne(e, false, d)} />
              )}
              <div className="flex flex-wrap gap-2">
                {canFinal && !hasStayConflicts(e) && !hasIssue(e) && (
                  <Button disabled={busy} onClick={() => approveOne(e, false)}>
                    <CheckCheck size={16} />{isCmd ? '核定並公告（連長複審核准）' : '管理者代理複審核准'}
                  </Button>
                )}
                {canFinal && (
                  <Button variant="secondary" disabled={busy} onClick={() => setAdjustTarget(e)}>
                    <SlidersHorizontal size={15} />微調
                  </Button>
                )}
                {rejectBtn(e)}
              </div>
            </li>
          )} />
        </Card>
      )}

      {lane === 'requests' && (
        <LeaveRequestReviewSection
          requests={leaveReqs.data}
          personMap={personMap}
          records={records.data}
          schedules={schedules.data}
          punishments={punishments.data}
          syncMap={syncMap}
          actor={{ uid, role }}
          commanderDelegating={delegating}
          busy={busy}
          run={run}
          orderIssues={orderIssues}
        />
      )}

      {lane === 'swaps' && (
        <SwapReviewSection
          swaps={swapReqs.data}
          schedules={schedules.data}
          personMap={personMap}
          punishments={punishments.data}
          records={records.data}
          syncMap={syncMap}
          actor={{ uid, role }}
          commanderDelegating={delegating}
          busy={busy}
          run={run}
        />
      )}

      {lane === 'seniority' && (
        <SeniorityReviewSection requests={seniorityReqs.data} personMap={personMap} actor={{ uid, role }} busy={busy} run={run} />
      )}

      {lane === 'backfill' && <BackfillReviewSection proposals={proposals.data} actor={{ uid, role }} busy={busy} run={run} />}

      {lane === 'synced' && (
        <ProcessedLane authors={authors} requests={leaveReqs.data} approvedList={approvedList} syncDocs={syncDocs.data} personMap={personMap} isCmd={isCmd} busy={busy} today={today}
          onReject={setRejectTarget} onBulkResult={(r) => setMsg({ tone: r.failed.length ? 'red' : 'green',
            text: `已永久刪除 ${r.ok} 筆${r.failed.length ? `；${r.failed.length} 筆沒刪：${r.failed.map((f) => `${f.name}（${f.reason}）`).join('、')}` : ''}` })} />
      )}

      <CommanderScheduleAdjustSheet target={adjustTarget} onClose={() => setAdjustTarget(null)} onDone={(text) => setMsg({ tone: 'green', text })}
        actor={{ uid, role }} commanderDelegating={delegating} person={adjustTarget ? (personMap.get(adjustTarget.personId) ?? null) : null}
        punishments={adjustTarget ? punishments.data.filter((p) => p.personId === adjustTarget.personId) : []}
        existingRecords={records.data} existingSync={adjustTarget ? (syncMap.get(scheduleSyncId(adjustTarget.id)) ?? null) : null} today={today} />

      <Card title="權責與代理複審管制">
        {isCmd ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm text-stone-700">
              連長公出／休假不在營時，可開放<b>管理者（副連長／輔導長）</b>代理複審准假（仍鎖死處罰權、角色權限與離退核定權）。
            </div>
            <Button variant={delegating ? 'danger' : 'secondary'} disabled={busy}
              onClick={() => run(async () => {
                await setCommanderDelegating(db, uid, !delegating, session.config);
                return !delegating ? '已開啟「管理者代理複審准假」授權' : '已關閉管理者代理複審授權';
              })}>
              {delegating ? '關閉管理者代理複審' : '開放管理者代理複審'}
            </Button>
          </div>
        ) : isMgr ? (
          <Notice tone={delegating ? 'green' : 'stone'} title={delegating ? '✓ 連長已開放代理複審模式' : '代理複審未開啟'}>
            {delegating
              ? '您目前可代為最終複審核准「已通過初審」且 ≤ 6.5 日之週表、假單與換假（≥ 7.0 日第二段准假、越級直批、處罰與離退核定仍屬連長唯一權限）。'
              : '目前僅連長可最終複審准假；您可執行初審檢視與一鍵剔退。'}
          </Notice>
        ) : (
          <Notice tone="blue">您具備初審檢視與<b>一鍵剔退（退回補正）</b>權限；最終複審准假由連長（或授權代理之管理者）決行。</Notice>
        )}
      </Card>
      <Sheet open={batchReject !== null} title={batchReject ? `整批退回（${batchReject.length} 人）` : ''} onClose={() => setBatchReject(null)}>
        {batchReject && (
          <BatchRejectChooser entries={batchReject} isCmd={isCmd} onCancel={() => setBatchReject(null)}
            ctxFor={(e) => ({ actorUid: uid, person: personMap.get(e.personId) ?? null, existingRecords: records.data, syncFor: (id) => syncMap.get(id) ?? null, schedules: schedules.data })}
            onDone={(text, failed) => { setMsg({ tone: failed ? 'amber' : 'green', text }); if (!failed) setBatchReject(null); }} />
        )}
      </Sheet>
      <Sheet open={rejectTarget !== null} title={rejectTarget ? `踢退：${rejectTarget.personDisplayName}（${rejectTarget.weekStart} 週）` : ''} onClose={() => setRejectTarget(null)}>
        {rejectTarget && (
          <RejectChooser key={rejectTarget.id} target={{ kind: 'S', s: rejectTarget }} isCmd={isCmd}
            ctx={{ actorUid: uid, person: personMap.get(rejectTarget.personId) ?? null, existingRecords: records.data, syncFor: (id) => syncMap.get(id) ?? null, schedules: schedules.data }}
            onDone={(text) => { setMsg({ tone: 'green', text: `${rejectTarget.personDisplayName}：${text}` }); setRejectTarget(null); }} />
        )}
      </Sheet>
    </div>
  );
}
