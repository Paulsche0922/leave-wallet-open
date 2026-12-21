import { leaveDateIssue, scheduleRestOnlyIssue } from '../../utils/leaveDateGuard';
import FragmentProjects from '../hr/FragmentProjects';
import { isReviewFragment } from '../../utils/fragmentProjects';
import { useState } from 'react';
import { Ban, Undo2, Zap } from 'lucide-react';
import { db } from '../../config/firebase';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { AccountRole, LeaveRecord, LeaveType, Personnel, Punishment, WeeklyScheduleEntry, YMD } from '../../types/models';
import { pendingDemand, requestDemand, scheduleDemand } from '../../utils/walletDemand';
import { walletIssue } from '../../utils/savingsOrderEngine';
import type { LeaveRequest } from '../../types/phase3Models';
import type { RollcallLeaveSyncDoc } from '../../services/rollcallSyncContract';
import { finalApproveWeeklySchedule, scheduleSyncId } from '../../services/leaveApprovalService';
import { finalApproveLeaveRequest, leaveRequestSyncId } from '../../services/leaveRequestService';
import { verifyRequest, verifySchedule } from '../../services/walletVerifyService';
import {
  requestPrevStep, revertLeaveRequest, revertSchedule, schedulePrevStep, type OverrideCtx,
} from '../../services/commanderOverrideService';
import RejectChooser, { rejectButtonLabel, type RejectTarget } from '../hr/RejectChooser';
import { ScheduleStatusTag } from '../calendar/StatusTag';
import { Badge, Button, Notice, Sheet } from '../ui';

/** 連長處置所需資料（非審核人員傳 null：只能看不能改） */
export interface DayActionCtx {
  uid: string;
  role: AccountRole;
  delegating: boolean;
  person: Personnel;
  records: readonly LeaveRecord[];
  punishments: readonly Punishment[];
  syncFor: (id: string) => RollcallLeaveSyncDoc | null;
  nameOf: (personId: string | null) => string | null;
  /** 該員某年度某假別存摺剩餘（核准前檢查先用完慰／補／榮譽假） */
  remainingOf: (year: number, t: LeaveType) => number | null;
}

const md = (d: string | null | undefined) => (d ? d.slice(5).replace('-', '/') : '');
const REQ_STATUS: Record<LeaveRequest['status'], string> = {
  PENDING_HR: '待假參初審', PENDING_COMMANDER: '待連長核定', AWAITING_BATTALION: '呈營長批示中',
  APPROVED: '已核准', REJECTED_BY_HR: '已退回補正', CANCELLED: '已取消／作廢',
};

type Target = RejectTarget;

export default function LeaveDayDetailSheet({ date, onClose, schedules, requests, actions }: {
  date: YMD; onClose: () => void;
  schedules: readonly WeeklyScheduleEntry[]; requests: readonly LeaveRequest[]; actions: DayActionCtx | null;
}) {
  const [voidTarget, setVoidTarget] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const daySchedules = schedules.filter((s) => s.status !== 'DRAFT' && (
    (s.mode === 'LEAVE' && s.leaveStartDate && s.leaveEndDate && date >= s.leaveStartDate && date <= s.leaveEndDate)
    || (s.mode === 'STAYBEHIND' && ((s.staybehindDates ?? []).includes(date) || (s.staybehindConflicts ?? []).some((c) => c.date === date)))));
  const dayRequests = requests.filter((r) => date >= r.startDate && date <= r.endDate);
  const isCmd = actions?.role === 'commander';

  const ctx = (): OverrideCtx => ({
    actorUid: actions!.uid, person: actions!.person, existingRecords: actions!.records, syncFor: actions!.syncFor, schedules,
  });
  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const approveS = (s: WeeklyScheduleEntry) => run(async () => {
    await verifySchedule(db, s, actions!.person);
    await finalApproveWeeklySchedule(db, {
      entry: s, actor: { uid: actions!.uid, role: actions!.role }, commanderDelegating: actions!.delegating, directOverride: true,
      person: actions!.person, existingRecords: actions!.records, existingPunishments: actions!.punishments,
      existingSync: actions!.syncFor(scheduleSyncId(s.id)), sourceSchedules: schedules, syncFor: actions!.syncFor,
    });
    return '⚡已由連長直接核准，憑證卡已發送';
  });
  const approveR = (r: LeaveRequest) => run(async () => {
    await verifyRequest(db, r, actions!.person);
    await finalApproveLeaveRequest(db, {
      req: r, actor: { uid: actions!.uid, role: actions!.role }, commanderDelegating: actions!.delegating, directOverride: true,
      person: actions!.person, existingRecords: actions!.records, existingPunishments: actions!.punishments,
      existingSync: actions!.syncFor(leaveRequestSyncId(r.id)),
    });
    return '⚡已由連長直接核准';
  });
  const actionRow = (t: Target) => {
    if (!isCmd) return null;
    const prev = t.kind === 'S' ? schedulePrevStep(t.s) : requestPrevStep(t.r);
    const voided = t.kind === 'S' ? Boolean(t.s.voidedByCommander) : t.r.status === 'CANCELLED';
    const st = t.kind === 'S' ? t.s.status : t.r.status;
    const item = t.kind === 'S' ? t.s : t.r;
    const demand = t.kind === 'S' ? scheduleDemand(t.s) : requestDemand(t.r);
    const orderIssue = (t.kind === 'R' ? leaveDateIssue(t.r) : scheduleRestOnlyIssue(t.s)) ?? walletIssue([...demand, ...pendingDemand(item.personId, item.year, schedules, requests,
      t.kind === 'S' ? item.id : undefined, t.kind === 'R' ? [item.id] : [])], lt => actions.remainingOf(item.year, lt));
    const canApprove = !(t.kind === 'R' && isReviewFragment(t.r)) && !voided && !orderIssue && (st === 'PENDING_HR' || st === 'PENDING_COMMANDER' || st === 'AWAITING_REPORT')
      && (t.kind === 'S' ? !(t.s.staybehindConflicts ?? []).length : !t.r.requiresBattalionApproval);
    return (
      <div className="mt-2 grid grid-cols-1 gap-1.5">
        {orderIssue && st !== 'APPROVED' && <div className="text-xs font-bold text-red-700">{orderIssue}{orderIssue.includes('不能核准') ? '' : '（不能核准，請退回使用者重填）'}</div>}
        {canApprove && (
          <Button disabled={busy} onClick={() => (t.kind === 'S' ? approveS(t.s) : approveR(t.r))}><Zap size={15} />連長直接核准</Button>
        )}
        {prev && (
          <Button variant="secondary" disabled={busy} onClick={() => run(() => (t.kind === 'S' ? revertSchedule(db, ctx(), t.s) : revertLeaveRequest(db, ctx(), t.r)).then((l) => `已退回上一動：${l}${st === 'APPROVED' ? '（已收回扣假）' : ''}`))}>
            <Undo2 size={15} />退回上一動（→ {prev.label}）
          </Button>
        )}
        {rejectButtonLabel(t, isCmd) && (
          <Button variant="danger" disabled={busy} onClick={() => setVoidTarget(t)} data-testid="open-reject"><Ban size={15} />{voided || st === 'REJECTED_BY_HR' ? '永久刪除測試單' : rejectButtonLabel(t, isCmd)}</Button>
        )}
      </div>
    );
  };

  return (
    <Sheet open title={`${md(date)} 的假況`} onClose={onClose}>
      <div className="space-y-2.5" data-testid="day-detail-sheet">
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        {daySchedules.length + dayRequests.length === 0 && <p className="text-sm text-stone-500">這天沒有排休、留守或請假。</p>}
        {daySchedules.map((s) => (
          <div key={s.id} className="rounded-xl bg-white p-3 ring-1 ring-stone-200" data-testid={`day-item-${s.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-sm font-black">{s.mode === 'LEAVE' ? `排休 ${md(s.leaveStartDate)}～${md(s.leaveEndDate)}` : '留守'}{s.batchLabel ? `（${s.batchLabel}）` : ''}</span>
              {s.voidedByCommander ? <Badge tone="red">連長已作廢</Badge> : <ScheduleStatusTag status={s.status} />}
            </div>
            {s.mode === 'LEAVE' && (
              <div className="mt-1 space-y-0.5 text-xs text-stone-700">
                <div>共 {s.scheduledDays} 日（例假 {s.regularHolidayDays}・平日 {s.nonRegularDays}）</div>
                <div>回報假別：{s.allocations.length ? <b>{s.allocations.map((a) => `${LEAVE_TYPES[a.leaveType]?.label ?? a.leaveType} ${a.days}日`).join('、')}</b> : (s.nonRegularDays > 0 ? <span className="font-bold text-red-700">尚未回報</span> : <span>全是例假，免回報</span>)}
                  {s.proxyFilledByUid && <Badge tone="amber">假參代填</Badge>}</div>
                {s.dutyDeputyId && <div>職務代理人：{actions?.nameOf(s.dutyDeputyId) ?? '已指定'}</div>}
                {Object.keys(s.staybehindCancelledDates ?? {}).length > 0 && <div className="font-bold text-red-700">已改為留守：{Object.keys(s.staybehindCancelledDates!).sort().map(md).join('、')}（扣假已退回）</div>}
              </div>
            )}
            {s.mode === 'STAYBEHIND' && <div className="mt-1 text-xs text-stone-700">留守日期：{(s.staybehindDates ?? []).map(md).join('、') || '—'}・{s.staybehindReason || '在營留守'}</div>}
            {s.rejectionReason && <div className="mt-1 text-xs font-bold text-red-700">{s.voidedByCommander ? '作廢原因' : '退件理由'}：{s.rejectionReason}</div>}
            {actionRow({ kind: 'S', s })}
          </div>
        ))}
        {actions && <FragmentProjects date={date} requests={requests} schedules={schedules} busy={busy} run={run}
          exception={r => actionRow({ kind: 'R', r })}
          issueFor={r => leaveDateIssue(r) ?? walletIssue(pendingDemand(r.personId, r.year, schedules, requests), lt => actions.remainingOf(r.year, lt)) ?? undefined}
          contextFor={() => ({ actor: { uid: actions.uid, role: actions.role }, person: actions.person,
            commanderDelegating: actions.delegating, records: actions.records, syncFor: actions.syncFor })} />}
        {dayRequests.filter(r => !actions || !isReviewFragment(r)).map((r) => (
          <div key={r.id} className="rounded-xl bg-white p-3 ring-1 ring-violet-200" data-testid={`day-item-${r.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-sm font-black">請假 {LEAVE_TYPES[r.leaveType]?.label ?? r.leaveType} {md(r.startDate)}～{md(r.endDate)}</span>
              <Badge tone={r.status === 'APPROVED' ? 'green' : r.status === 'CANCELLED' || r.status === 'REJECTED_BY_HR' ? 'red' : 'violet'}>{REQ_STATUS[r.status]}</Badge>
            </div>
            <div className="mt-1 text-xs text-stone-700">扣 {r.days} 日{r.fractionalHours ? `＋${r.fractionalHours} 小時` : ''}{r.reason ? `・事由：${r.reason}` : ''}</div>
            {r.rejectionReason && <div className="mt-1 text-xs font-bold text-red-700">{r.status === 'CANCELLED' ? '作廢原因' : '退件理由'}：{r.rejectionReason}</div>}
            {actionRow({ kind: 'R', r })}
          </div>
        ))}
        {voidTarget && (
          <div className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-300">
            <RejectChooser key={voidTarget.kind === 'S' ? voidTarget.s.id : voidTarget.r.id} target={voidTarget} isCmd={isCmd} ctx={ctx()}
              onCancel={() => setVoidTarget(null)} onDone={(text) => { setVoidTarget(null); setMsg({ tone: 'green', text }); }} />
          </div>
        )}
      </div>
    </Sheet>
  );
}
