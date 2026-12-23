import { useState } from 'react';
import { Check, CheckCheck, Forward, XCircle, Zap } from 'lucide-react';
import { db } from '../../config/firebase';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { finalApproveLeaveRequest, forwardLeaveRequestToBattalion, passHrLeaveRequest } from '../../services/leaveRequestService';
import type { RollcallLeaveSyncDoc } from '../../services/rollcallSyncContract';
import { verifyRequest } from '../../services/walletVerifyService';
import type { AccountRole, LeaveRecord, LeaveRequest, Personnel, Punishment } from '../../types/models';
import { EVENT_LEAVE_GUIDE, eventDeadline, relationOf } from '../../utils/eventLeaveEngine';
import { isHourlyAway, looksLikeShortErrand } from '../../utils/hourlyAway';
import { leaveAmountText } from '../../utils/leaveAmountText';
import { dowLabel, formatShortIso } from '../../utils/taipeiTime';
import { REQUEST_STATUS_META } from '../leave/MyLeaveRequestsList';
import { Badge, Button, Field, Input } from '../ui';
import SmsNoteEditor from './SmsNoteEditor';
import TaskConflictNote, { type WarnLine } from './TaskConflictNote';

const md = (d: string) => `${d.slice(5).replace('-', '/')}（${dowLabel(d)}）`;

/**
 * 一張待審假單（非零碎組）：假別天數 → 時間 → 事由（大字）→ 注意事項紅框 → 一排按鈕。
 * 權責：<=6.5 日連長（或代理管理者）決行；>=7.0 日走營長批示兩段鎖；⚡直批僅連長。
 */
export default function PendingRequestCard({ r, actor, person, records, punishments, sync, commanderDelegating, busy, run, issue, conflicts, smsNote, onReject }: {
  r: LeaveRequest; actor: { uid: string; role: AccountRole }; person: Personnel | undefined;
  records: readonly LeaveRecord[]; punishments: readonly Punishment[]; sync: RollcallLeaveSyncDoc | null;
  commanderDelegating: boolean; busy: boolean; run: (fn: () => Promise<string>) => void;
  issue: string | null | undefined; conflicts: readonly string[]; smsNote: string | undefined; onReject: () => void;
}) {
  const [memo, setMemo] = useState(false);
  const [note, setNote] = useState('');
  const [toAdvance, setToAdvance] = useState(false);
  const isCmd = actor.role === 'commander';
  const isMgr = actor.role === 'manager';
  const canFinal65 = isCmd || (isMgr && commanderDelegating);
  const memoOk = r.battalionMemoChecked || memo;
  const meta = REQUEST_STATUS_META[r.status];
  const hourly = r.fractionalHours > 0 || isHourlyAway(r);
  const amount = leaveAmountText(r.days, r.fractionalHours);
  const blocked = busy || !!issue;
  const approve = (extra: { directOverride?: boolean; battalionApprovalNote?: string }, done: (synced: boolean) => string) => run(async () => {
    await verifyRequest(db, r, person, toAdvance);
    const res = await finalApproveLeaveRequest(db, {
      req: r, actor, commanderDelegating, overrideToAdvance: toAdvance, ...extra,
      person: person ?? null, existingRecords: records, existingPunishments: punishments, existingSync: sync,
    });
    return done(res.synced);
  });
  const warns: WarnLine[] = [
    ...(issue ? [{ text: `${issue}（請退回使用者重填）`, testId: `req-order-issue-${r.id}` }] : []),
    ...(conflicts.length ? [{ text: `衝突：${conflicts.join('；')}`, testId: `req-conflict-${r.id}` }] : []),
    ...(r.startDate === r.endDate && !isHourlyAway(r) && looksLikeShortErrand(r.reason)
      ? [{ text: '整天不在營，但事由像出去幾小時。先問本人，填錯就退回。', testId: `req-errand-${r.id}` }] : []),
    ...(r.requiresBattalionApproval ? [{ text: `連續離營 ${r.continuousAwayDays} 日（≥7 日營長兩段鎖）` }] : []),
  ];
  const btn = 'min-h-[52px] flex-1 !whitespace-normal !px-2 text-base leading-tight';

  return (
    <li className="space-y-2 rounded-2xl bg-white p-3 ring-2 ring-stone-200" data-testid={`req-review-${r.id}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-lg font-black leading-tight text-stone-900">{LEAVE_TYPES[r.leaveType].label}{amount && `・${amount}`}</div>
        <Badge tone={meta.tone}>{meta.label}</Badge>
      </div>
      <div className="text-base font-black leading-snug text-brand-800">
        {hourly
          ? <>{md(r.startDate)} {r.startAt.slice(11, 16)}～{r.endAt.slice(11, 16)}<span className="ml-1.5 text-sm text-sky-700">會回營</span></>
          : <>{formatShortIso(r.startAt)} ～ {formatShortIso(r.endAt)}{r.startDate === r.endDate && <span className="ml-1.5 text-sm text-red-700">整天不在營</span>}</>}
      </div>
      {r.reason && (
        <div className="border-l-4 border-amber-400 pl-2.5 text-xl font-black leading-snug text-stone-900 break-words" data-testid={`leave-reason-${r.id}`}>{r.reason}</div>
      )}
      {r.eventDate && (
        <div className="text-sm font-black text-violet-900" data-testid={`leave-event-${r.id}`}>
          📅 {EVENT_LEAVE_GUIDE[r.leaveType]?.dateLabel ?? '事件日'}：{r.eventDate}
          {relationOf(r.eventRelation) && <span>・{relationOf(r.eventRelation)!.label}（{relationOf(r.eventRelation)!.days} 日）</span>}
          {eventDeadline(r.leaveType, r.eventDate) && <span className="block text-xs">期限：{eventDeadline(r.leaveType, r.eventDate)} 前請完（義務役婚假原則 1 個月）</span>}
        </div>
      )}
      <div className="text-xs font-bold text-stone-500 empty:hidden">
        {[r.dutyDeputyDisplayName && `代理人：${r.dutyDeputyDisplayName}`,
          r.trainingEndDate && `結訓日 ${r.trainingEndDate}（撞例假吃掉 ${r.eatenHolidayDays} 日）`,
          r.punishmentOffset && `附帶扣 ${LEAVE_TYPES[r.punishmentOffset.deductLeaveType].label} 0.5 日（${r.punishmentOffset.targetPunishmentType === 'CANCEL_EARLY_LEAVE' ? '恢復提早假' : '換取外散宿'}）`,
        ].filter(Boolean).join('｜')}
      </div>
      <TaskConflictNote ranges={[r]} extra={warns} />

      {r.requiresBattalionApproval && r.status === 'PENDING_HR' && (
        <label className="flex min-h-11 items-center gap-2 text-sm font-bold text-red-900">
          <input type="checkbox" className="h-5 w-5" checked={memoOk} onChange={(e) => setMemo(e.target.checked)} />
          假參檢核：已建立呈營部簽呈（≥ 7.0 日必勾始得送連長）
        </label>
      )}
      {isCmd && r.leaveType === 'PERSONAL' && r.status !== 'AWAITING_BATTALION' && (
        <label className="flex min-h-11 items-center gap-2 text-sm font-bold text-amber-900">
          <input type="checkbox" className="h-5 w-5" checked={toAdvance} onChange={(e) => setToAdvance(e.target.checked)} />
          事假改扣「預假（欠部隊假）」
        </label>
      )}
      {r.requiresBattalionApproval && r.status === 'AWAITING_BATTALION' && (
        <div className="space-y-1.5 rounded-xl bg-violet-50 p-2.5 text-sm ring-1 ring-violet-200">
          <div className="font-bold text-violet-950">📌 已轉呈營部（{r.forwardedToBattalionAt?.slice(0, 16).replace('T', ' ')}）｜等連長奉營長批示准假</div>
          {isCmd ? (
            <Field label="營長批示文號／核示摘要（必填）">
              <Input aria-label={`營長批示摘要 ${r.id}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：奉營長 12/17 簽呈核准准假" />
            </Field>
          ) : <div className="text-stone-600">第二段僅限連長本人核定。</div>}
        </div>
      )}

      <div className="flex gap-1.5">
        {r.status === 'PENDING_HR' && (
          <Button variant="secondary" className={btn} disabled={blocked || (r.requiresBattalionApproval && !memoOk)}
            onClick={() => run(async () => {
              await verifyRequest(db, r, person);
              await passHrLeaveRequest(db, r, { actorUid: actor.uid, battalionMemoChecked: memoOk });
              return `初審通過：${r.personDisplayName} 請假單已送連長複審`;
            })}>
            <Check size={18} />送連長
          </Button>
        )}
        {!r.requiresBattalionApproval && r.status === 'PENDING_COMMANDER' && canFinal65 && (
          <Button className={btn} disabled={blocked}
            onClick={() => approve({ directOverride: false }, (synced) => `已核准 ${r.personDisplayName} ${LEAVE_TYPES[r.leaveType].label}${synced ? '（已單向同步點名簿）' : ''}`)}>
            <CheckCheck size={18} />{isCmd ? '准假' : '代理准假'}
          </Button>
        )}
        {!r.requiresBattalionApproval && r.status === 'PENDING_HR' && isCmd && (
          <Button className={btn} disabled={blocked} onClick={() => approve({ directOverride: true }, () => `⚡連長越級直批核准：${r.personDisplayName}`)}>
            <Zap size={18} />直批
          </Button>
        )}
        {r.requiresBattalionApproval && (r.status === 'PENDING_COMMANDER' || (isCmd && r.status === 'PENDING_HR')) && (isCmd || isMgr) && (
          <Button variant="secondary" className={btn} disabled={blocked || (!isCmd && !r.battalionMemoChecked)}
            onClick={() => run(async () => {
              await verifyRequest(db, r, person);
              await forwardLeaveRequestToBattalion(db, { req: r, actor, battalionMemoChecked: true });
              return '第一段完成：已同意轉呈營長批示（狀態：待營長批示，尚未扣帳與同步點名簿）';
            })}>
            <Forward size={18} />轉呈營長批示
          </Button>
        )}
        {r.requiresBattalionApproval && r.status === 'AWAITING_BATTALION' && isCmd && (
          <Button className={btn} disabled={blocked || note.trim().length < 2}
            onClick={() => approve({ battalionApprovalNote: note }, (synced) => `第二段完成：奉營長批示核准 ${r.personDisplayName} 休假 ${r.days} 日${synced ? '（已同步點名簿）' : ''}`)}>
            <CheckCheck size={18} />奉批示准假
          </Button>
        )}
        <Button variant="danger" className={btn} disabled={busy} onClick={onReject}>
          <XCircle size={18} />退回
        </Button>
      </div>
      {canFinal65 && <SmsNoteEditor key={smsNote ?? ''} leaveRequestId={r.id} personId={r.personId} actorUid={actor.uid} current={smsNote} />}
    </li>
  );
}
