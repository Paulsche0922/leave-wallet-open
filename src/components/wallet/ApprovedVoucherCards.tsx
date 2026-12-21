import { useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Edit3, Lock, Ticket } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { LeaveRecord, Personnel, PublicRosterEntry, WeeklyScheduleEntry, YMD } from '../../types/models';
import { db } from '../../config/firebase';
import { resyncStaybehindCancellations } from '../../services/staybehindCancelService';
import { formatShortIso } from '../../utils/taipeiTime';
import type { WalletYear } from '../../utils/walletEngine';
import { needsLeaveTypeReport } from '../../utils/autoLeaveFallbackEngine';
import { expandDates } from '../../utils/weeklyScheduleEngine';
import ScheduleReportSheet from '../leave/ScheduleReportSheet';
import { PunishmentTag, ScheduleStatusTag } from '../calendar/StatusTag';
import TestOrderDelete from '../hr/TestOrderDelete';
import { Badge, Button, Card, Notice, Sheet } from '../ui';

export interface ApprovedVoucherCardsProps {
  person: Personnel;
  schedules: readonly WeeklyScheduleEntry[];
  publicRoster: readonly PublicRosterEntry[];
  today: YMD;
  walletForYear: (y: number) => WalletYear;
  lockAdvanceLeave: boolean;
  actorUid: string;
  isSelf: boolean;
  canProxy: boolean;
  canDeleteTestOrder?: boolean;
  /** 連長檢視時提供：舊資料（改為留守但當時未退回扣假）可一鍵補退回 */
  commanderRepair?: { records: readonly LeaveRecord[] };
}

/**
 * 連長核定公告後，使用者手機收到之《休假核定憑證卡》：
 * - 清晰呈現放假與收假鐘點、梯次、核定狀態
 * - 若含非例假平日且尚未回報核銷假別或未指定職務代理人，醒目提醒並提供一鍵回報
 */
export default function ApprovedVoucherCards({
  person, schedules, publicRoster, today, walletForYear, lockAdvanceLeave, actorUid, isSelf, canProxy, commanderRepair, canDeleteTestOrder,
}: ApprovedVoucherCardsProps) {
  const [cleanup, setCleanup] = useState<WeeklyScheduleEntry | null>(null);
  const deleteButton = (v: WeeklyScheduleEntry) => canDeleteTestOrder && (
    <Button variant="secondary" className="mt-2 w-full !text-red-700" onClick={() => setCleanup(v)}>永久刪除測試單</Button>
  );
  const [reportTarget, setReportTarget] = useState<WeeklyScheduleEntry | null>(null);
  const [repairMsg, setRepairMsg] = useState<string | null>(null);

  // 顯示近期／未來已核定（或已公告後送回報審核中）之休假憑證卡
  // 連長核定留守時把衝突日「改為留守」：對應的休假日視為取消；全部被改掉的憑證卡作廢並提示原因
  const convertedOf = new Map<string, string[]>();
  const addConv = (id: string, d: string) => { const l = convertedOf.get(id) ?? []; if (!l.includes(d)) convertedOf.set(id, [...l, d]); };
  for (const s of schedules) for (const d of Object.keys(s.staybehindCancelledDates ?? {})) addConv(s.id, d);
  const legacyStays: WeeklyScheduleEntry[] = []; // 改為留守但扣假尚未退回（本功能上線前的舊資料）
  for (const st of schedules) {
    if (st.mode !== 'STAYBEHIND' || st.status !== 'APPROVED') continue;
    for (const c of st.staybehindConflicts ?? []) {
      if (c.sourceKind === 'SCHEDULE' && st.staybehindConflictDecisions?.[c.date] === 'CONVERT_TO_STAY') {
        addConv(c.sourceId, c.date);
        const src = schedules.find((x) => x.id === c.sourceId);
        if (src && src.staybehindCancelledDates?.[c.date] !== st.id && !legacyStays.includes(st)) legacyStays.push(st);
      }
    }
  }
  const repair = async () => {
    if (!commanderRepair) return;
    setRepairMsg('處理中…');
    try {
      let n = 0;
      for (const stay of legacyStays) {
        n += await resyncStaybehindCancellations(db, {
          stay, sources: schedules, existingRecords: commanderRepair.records, person, syncFor: () => null, actorUid,
        });
      }
      setRepairMsg(`已退回 ${n} 張排休中被改為留守日期的扣假，存摺已更新`);
    } catch (e) { setRepairMsg(`失敗：${(e as Error).message}`); }
  };
  const leaveDates = (v: WeeklyScheduleEntry) => (v.leaveStartDate && v.leaveEndDate ? expandDates(v.leaveStartDate, v.leaveEndDate) : []);
  const fullyCancelled = (v: WeeklyScheduleEntry) => {
    const conv = new Set(convertedOf.get(v.id) ?? []);
    const ds = leaveDates(v);
    return ds.length > 0 && ds.every((d) => conv.has(d));
  };
  const md = (d: string) => d.slice(5).replace('-', '/');

  const candidates = schedules
    .filter((s) =>
      s.mode === 'LEAVE'
      && s.leaveEndDate
      && s.leaveEndDate >= today
      && (s.status === 'APPROVED' || Boolean(s.publishedAt) || Boolean(s.voidedByCommander)),
    )
    .sort((a, b) => (a.leaveStartDate ?? '').localeCompare(b.leaveStartDate ?? ''));
  const cancelled = candidates.filter((v) => fullyCancelled(v) && !v.voidedByCommander);
  const voided = candidates.filter((v) => v.voidedByCommander);
  const vouchers = candidates.filter((v) => !fullyCancelled(v) && !v.voidedByCommander);

  if (candidates.length === 0) return null;

  const deputyName = (pid: string | null) =>
    pid ? (publicRoster.find((r) => r.personId === pid)?.personDisplayName ?? '已指定同袍') : null;

  return (
    <>
      <Card
        title={<span className="flex items-center gap-1.5"><Ticket size={18} className="text-brand-700" />休假核定憑證卡（{vouchers.length} 張{cancelled.length + voided.length ? `・作廢 ${cancelled.length + voided.length}` : ''}）</span>}
      >
        <div className="space-y-2.5" data-testid="approved-voucher-list">
          {commanderRepair && legacyStays.length > 0 && (
            <Notice tone="amber" title="有改為留守的日期尚未退回扣假">
              <Button className="mt-1 w-full" onClick={() => void repair()} data-testid="voucher-repair-refund">補退回扣假（{legacyStays.length} 張留守單）</Button>
            </Notice>
          )}
          {repairMsg && <Notice tone="green">{repairMsg}</Notice>}
          {voided.map((v) => (
            <Notice key={v.id} tone="red" title={`連長已作廢：${md(v.leaveStartDate!)}～${md(v.leaveEndDate!)}${v.batchLabel ? `（${v.batchLabel}）` : ''}`}>
              <span data-testid={`voucher-voided-${v.id}`}>原因：{v.rejectionReason || '（未填）'}。這張憑證卡已作廢、不能再用來離營，也不能重送；原本扣的假已退回存摺。</span>
              {deleteButton(v)}
            </Notice>
          ))}
          {cancelled.map((v) => (
            <Notice key={v.id} tone="red" title={`休假已取消：${md(v.leaveStartDate!)}～${md(v.leaveEndDate!)}${v.batchLabel ? `（${v.batchLabel}）` : ''}`}>
              <span data-testid={`voucher-cancelled-${v.id}`}>連長核定留守時，把這段休假的每一天（{(convertedOf.get(v.id) ?? []).sort().map(md).join('、')}）都改為留守，這張憑證卡已作廢，不能再用這張卡離營；原本扣的假已退回存摺。</span>
            </Notice>
          ))}
          {vouchers.map((v) => {
            const missingLeaveType = needsLeaveTypeReport(v);
            const rejected = v.status === 'REJECTED_BY_HR';
            // 送審後鎖定：只有「還沒回報假別」或「被剔退」才可填；已回報送審中、已核定一律唯讀
            const canReportNow = (isSelf || canProxy) && (missingLeaveType || rejected);
            const lockedInReview = !rejected && !missingLeaveType && v.status !== 'APPROVED' && v.allocations.length > 0;
            const partConv = (convertedOf.get(v.id) ?? []).sort();

            return (
              <div
                key={v.id}
                data-testid={`voucher-card-${v.id}`}
                className="rounded-2xl bg-gradient-to-br from-emerald-50/90 via-white to-brand-50/60 p-3.5 shadow-sm ring-1 ring-emerald-300"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 size={17} className="text-emerald-700" />
                    <span className="text-sm font-black text-stone-900">{v.personDisplayName}</span>
                    {v.batchLabel && <Badge tone="blue">{v.batchLabel}</Badge>}
                  </div>
                  <ScheduleStatusTag status={v.status} />
                </div>

                <VoucherSteps missing={missingLeaveType} rejected={rejected} inReview={lockedInReview} needReport={v.nonRegularDays > 0} approved={v.status === 'APPROVED'} />
                <div className="mt-2 rounded-xl bg-white/90 p-2.5 ring-1 ring-emerald-200">
                  <div className="grid grid-cols-2 gap-2" data-testid={`voucher-clock-${v.id}`}>
                    <div className="rounded-xl bg-brand-700 px-2 py-2 text-center text-white">
                      <div className="text-xs font-bold opacity-90">🚪 放假</div>
                      <div className="text-lg font-black leading-tight">{v.startAt ? formatShortIso(v.startAt) : v.leaveStartDate}</div>
                    </div>
                    <div className="rounded-xl bg-stone-800 px-2 py-2 text-center text-white">
                      <div className="text-xs font-bold opacity-90">🏠 收假（回營）</div>
                      <div className="text-lg font-black leading-tight">{v.endAt ? formatShortIso(v.endAt) : v.leaveEndDate}</div>
                    </div>
                  </div>
                  <div className="mt-1.5 flex items-center justify-center gap-1 text-xs font-bold text-stone-600">
                    <Clock size={13} />共 {v.scheduledDays} 日（{md(v.leaveStartDate ?? '')}～{md(v.leaveEndDate ?? '')}，含例假 {v.regularHolidayDays} 日）
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs text-stone-600">
                    {v.cancelEarlyLeaveApplied && !v.restoreEarlyLeave && <PunishmentTag type="CANCEL_EARLY_LEAVE" detail="首日08:00起假" />}
                    {v.allocations.length > 0 && (
                      <span>核銷假別：<b>{v.allocations.map((a) => `${LEAVE_TYPES[a.leaveType].label} ${a.days}日`).join('、')}</b></span>
                    )}
                    {v.dutyDeputyId && <span>職務代理人：<b>{deputyName(v.dutyDeputyId)}</b></span>}
                  </div>
                </div>

                {partConv.length > 0 && (
                  <div className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-800 ring-1 ring-red-200" data-testid={`voucher-partial-${v.id}`}>
                    ⚠️ {partConv.map(md).join('、')} 已由連長改為留守，這幾天不可離營（這幾天原本扣的假已退回存摺）
                  </div>
                )}
                {lockedInReview && (
                  <div className="mt-2 flex items-center gap-1.5 rounded-xl bg-stone-100 px-3 py-2 text-xs font-bold text-stone-700 ring-1 ring-stone-200" data-testid={`voucher-locked-${v.id}`}>
                    <Lock size={14} />已送審，審核中不可修改；若被剔退會再開放修改重送
                  </div>
                )}
                {rejected && (
                  <div className="mt-2">
                    <Notice tone="red" title="被剔退，請修改後重送">退件理由：{v.rejectionReason || '（未填）'}</Notice>
                  </div>
                )}
                {missingLeaveType && !canReportNow && (
                  <div className="mt-2" data-testid={`voucher-weekday-reminder-${v.id}`}>
                    <Notice tone="amber" title="還沒回報假別">
                      <AlertCircle size={14} className="mr-1 -mt-0.5 inline" />平日 <b>{v.nonRegularDays} 日</b>還沒選用哪一種假。
                    </Notice>
                  </div>
                )}
                {rejected && deleteButton(v)}
                {canReportNow && (
                  <button type="button" onClick={() => setReportTarget(v)} data-testid={`voucher-report-${v.id}`}
                    className="tap relative mt-2.5 flex w-full items-center gap-3 rounded-2xl bg-amber-400 px-4 py-3 text-left text-stone-950 shadow-md ring-2 ring-amber-600 active:scale-[0.99]">
                    <span className="absolute -right-1 -top-1 flex h-4 w-4"><span className="absolute h-full w-full animate-ping rounded-full bg-red-500 opacity-70" /><span className="relative h-4 w-4 rounded-full bg-red-600" /></span>
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white"><Edit3 size={24} /></span>
                    <span className="flex-1">
                      <span className="block text-base font-black">👉 下一步：點這裡{rejected ? '修改後重送' : '回報假別'}</span>
                      <span className="block text-xs font-bold">{rejected ? '被退回了，改好再送一次' : `平日 ${v.nonRegularDays} 日要選用哪種假，可一鍵自動填`}</span>
                    </span>
                  </button>
                )}
                {!missingLeaveType && !rejected && !lockedInReview && v.status === 'APPROVED' && (
                  <div className="mt-2 rounded-xl bg-emerald-600 px-3 py-2 text-center text-sm font-black text-white" data-testid={`voucher-done-${v.id}`}>✅ 都完成了，照上面時間放假、收假</div>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {canDeleteTestOrder && cleanup && (
        <Sheet open title="清除測試憑證" onClose={() => setCleanup(null)}>
          <TestOrderDelete target={{ kind: 'S', s: cleanup }} onCancel={() => setCleanup(null)}
            onDone={text => { setCleanup(null); setRepairMsg(text); }} />
        </Sheet>
      )}
      {reportTarget && (
        <ScheduleReportSheet
          key={`${reportTarget.id}-${reportTarget.revision}`}
          open={reportTarget !== null}
          onClose={() => setReportTarget(null)}
          entry={reportTarget}
          person={person}
          wallet={walletForYear(reportTarget.year)}
          walletForYear={walletForYear}
          lockAdvanceLeave={lockAdvanceLeave}
          actorUid={actorUid}
          isSelfOnly={isSelf && !canProxy}
        />
      )}
    </>
  );
}

/** 憑證卡進度條：① 連長核准 → ② 回報假別 → ③ 假參審核 → ④ 完成，現在這一步亮黃色 */
function VoucherSteps({ missing, rejected, inReview, needReport, approved }: {
  missing: boolean; rejected: boolean; inReview: boolean; needReport: boolean; approved: boolean;
}) {
  const reportDone = !needReport || (!missing && !rejected);
  const steps = [
    { label: '連長核准', state: 'done' },
    { label: needReport ? '回報假別' : '不用回報', state: reportDone ? 'done' : 'now' },
    { label: '審核', state: !reportDone ? 'todo' : inReview ? 'now' : 'done' },
    { label: '完成', state: reportDone && !inReview && approved ? 'done' : 'todo' },
  ] as const;
  return (
    <div className="mt-2 grid grid-cols-4 gap-1" data-testid="voucher-steps">
      {steps.map((st, i) => (
        <div key={st.label} className={`flex flex-col items-center rounded-lg px-0.5 py-1 text-center ${
          st.state === 'done' ? 'bg-emerald-100 text-emerald-900' : st.state === 'now' ? 'bg-amber-300 text-stone-950 ring-2 ring-amber-600' : 'bg-stone-100 text-stone-400'}`}>
          <span className="text-sm font-black">{st.state === 'done' ? '✓' : st.state === 'now' ? '👉' : i + 1}</span>
          <span className="text-[11px] font-black leading-tight">{st.label}</span>
        </div>
      ))}
    </div>
  );
}
