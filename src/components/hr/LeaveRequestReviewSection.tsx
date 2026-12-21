import { leaveDateIssue } from '../../utils/leaveDateGuard';
import FragmentProjects from './FragmentProjects';
import { isReviewFragment } from '../../utils/fragmentProjects';
import { useState } from 'react';
import { Check, CheckCheck, Forward, ShieldAlert, XCircle, Zap } from 'lucide-react';
import { db } from '../../config/firebase';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import {
  finalApproveLeaveRequest, forwardLeaveRequestToBattalion, leaveRequestSyncId,
  passHrLeaveRequest,
} from '../../services/leaveRequestService';
import type { RollcallLeaveSyncDoc } from '../../services/rollcallSyncContract';
import type { AccountRole, LeaveRecord, LeaveRequest, Personnel, Punishment, WeeklyScheduleEntry } from '../../types/models';
import { checkOwnTimeOverlap } from '../../utils/overlapAndDeputyChecker';
import { dowLabel, formatShortIso, todayTaipei } from '../../utils/taipeiTime';
import { FilterBar, inPeriod, matchQuery, usePager, type Period } from './ListTools';
import { requestIssueKey } from '../../hooks/useSavingsOrderIssues';
import { verifyRequest } from '../../services/walletVerifyService';
import { REQUEST_STATUS_META } from '../leave/MyLeaveRequestsList';
import { Badge, Button, Card, Empty, Field, Input, Sheet } from '../ui';
import RejectChooser from './RejectChooser';
import SmsNoteEditor from './SmsNoteEditor';
import { EVENT_LEAVE_GUIDE, eventDeadline, relationOf } from '../../utils/eventLeaveEngine';
import { smsNoteId, useSmsNotes } from '../../services/smsNoteService';

export interface LeaveRequestReviewSectionProps {
  requests: readonly LeaveRequest[];
  personMap: ReadonlyMap<string, Personnel>;
  records: readonly LeaveRecord[];
  /** 用來檢查與排休／留守是否衝突 */
  schedules?: readonly WeeklyScheduleEntry[];
  punishments: readonly Punishment[];
  syncMap: ReadonlyMap<string, RollcallLeaveSyncDoc>;
  actor: { uid: string; role: AccountRole };
  commanderDelegating: boolean;
  busy: boolean;
  run: (fn: () => Promise<string>) => void;
  /** 用假順序問題（key = requestIssueKey(id)）；有問題的單不能通過或核准 */
  orderIssues?: ReadonlyMap<string, string>;
}

/**
 * 平日請假／外散宿／結訓假審核與 >= 7.0 日呈營長批示兩段鎖工作台：
 * - 初審（假參／副管理者／管理者／連長）：>= 7.0 日強制勾選「已建立營部簽呈檢核」始得送連長；可一鍵剔退。
 * - <= 6.5 日：連長（或代理管理者）決行；連長複審事假可勾選「改扣預假」，亦支援⚡越級直批。
 * - >= 7.0 日兩段鎖：
 *   第一段（連長或管理者預審）：「同意轉呈營長批示」（AWAITING_BATTALION，尚未准假不扣帳）；
 *   第二段（僅限連長）：填註營長批示文號／核示摘要後「奉營長批示准假」（APPROVED）。
 */
export default function LeaveRequestReviewSection({
  requests, personMap, records, schedules = [], punishments, syncMap, actor, commanderDelegating, busy, run, orderIssues,
}: LeaveRequestReviewSectionProps) {
  const isCmd = actor.role === 'commander';
  const isMgr = actor.role === 'manager';
  const canFinal65 = isCmd || (isMgr && commanderDelegating);
  const canForward70 = isCmd || isMgr;
  const smsNotes = useSmsNotes(canFinal65);

  const [memoChecked, setMemoChecked] = useState<Record<string, boolean>>({});
  const [battalionNotes, setBattalionNotes] = useState<Record<string, string>>({});
  const [overrideAdv, setOverrideAdv] = useState<Record<string, boolean>>({});
  const [rejectTarget, setRejectTarget] = useState<LeaveRequest | null>(null);

  const pendingList = requests.filter(
    (r) => r.status === 'PENDING_HR' || r.status === 'PENDING_COMMANDER' || r.status === 'AWAITING_BATTALION',
  );
  const historyList = requests.filter((r) => r.status === 'APPROVED' || r.status === 'REJECTED_BY_HR' || (isCmd && r.status === 'CANCELLED'))
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  // 每張待審單即時檢查：與此人其他排休、留守、請假單、已核准假單是否重疊；零碎假一天合計是否超過 3.5 小時
  const conflictsOf = (r: LeaveRequest): string[] => checkOwnTimeOverlap({
      personId: r.personId, startAt: r.startAt, endAt: r.endAt, startDate: r.startDate, endDate: r.endDate,
      excludeRequestId: r.id, allSchedules: schedules, allRequests: requests, allRecords: records,
    });
  const md = (d: string) => `${d.slice(5).replace('-', '/')}（${dowLabel(d)}）`;
  const [hq, setHq] = useState('');
  const [hp, setHp] = useState<Period>('D30');
  const historyShown = historyList.filter((r) => inPeriod(r.endDate, hp, todayTaipei()) && matchQuery(`${r.personDisplayName} ${r.department}`, hq));
  const hPage = usePager(historyShown, 10, `${hq}|${hp}`);

  return (
    <div className="space-y-3" data-testid="leave-request-review-section">
      <Card title={`請假／結訓假待審匣（${pendingList.length} 筆）`}>
        {pendingList.length === 0 ? <Empty>目前無待審請假單據</Empty> : (
          <>
          <FragmentProjects requests={requests} schedules={schedules} busy={busy} run={run}
            exception={r => <Button variant="secondary" className="ml-2" disabled={busy} onClick={() => setRejectTarget(r)}>踢退／作廢</Button>}
            issueFor={r => leaveDateIssue(r) ?? orderIssues?.get(requestIssueKey(r.id))}
            contextFor={id => ({ actor, person: personMap.get(id), commanderDelegating, records, syncFor: key => syncMap.get(key) ?? null })} />
          <ul className="divide-y divide-stone-100 text-xs">
            {pendingList.filter(r => !isReviewFragment(r)).map((r) => {
              const meta = REQUEST_STATUS_META[r.status];
              const memoOk = r.battalionMemoChecked || Boolean(memoChecked[r.id]);
              const issue = leaveDateIssue(r) ?? orderIssues?.get(requestIssueKey(r.id));
              return (
                <li key={r.id} data-testid={`req-review-${r.id}`} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-sm font-black text-stone-900">
                      {r.personDisplayName}・{r.department}｜{LEAVE_TYPES[r.leaveType].label}
                      {r.fractionalHours > 0 ? `（零碎 ${r.fractionalHours}h）` : r.days > 0 ? `（${r.days} 日）` : ''}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      {r.requiresBattalionApproval && <Badge tone="red">連續離營 {r.continuousAwayDays}日 ≥7.0日營長兩段鎖</Badge>}
                    </div>
                  </div>

                  <div className="font-semibold text-brand-800">
                    {r.fractionalHours > 0
                      ? <>{md(r.startDate)} {r.startAt.slice(11, 16)}～{r.endAt.slice(11, 16)} 不在營（{r.fractionalHours} 小時，入零碎池）</>
                      : <>{formatShortIso(r.startAt)} 放 ～ {formatShortIso(r.endAt)} 收</>}
                    {r.dutyDeputyDisplayName && <span className="ml-2 text-stone-600">｜代理人：{r.dutyDeputyDisplayName}</span>}
                  </div>
                  {r.trainingEndDate && (
                    <div className="text-stone-600">結訓日：{r.trainingEndDate}（隔日強制連續；撞例假吃掉 {r.eatenHolidayDays} 日）</div>
                  )}
                  {r.punishmentOffset && (
                    <div className="text-emerald-700">
                      附帶扣 {LEAVE_TYPES[r.punishmentOffset.deductLeaveType].label} 0.5 日（{r.punishmentOffset.targetPunishmentType === 'CANCEL_EARLY_LEAVE' ? '恢復提早假' : '禁外散宿期間換取外散宿'}）
                    </div>
                  )}
                  {r.reason && (
                    <div className="rounded-xl bg-amber-50 px-3 py-2 ring-1 ring-amber-200" data-testid={`leave-reason-${r.id}`}>
                      <div className="text-xs font-bold text-amber-800">📝 本人填的事由</div>
                      <div className="text-lg font-black leading-snug text-stone-900 break-words">{r.reason}</div>
                    </div>
                  )}
                  {r.eventDate && (
                    <div className="rounded-xl bg-violet-50 px-3 py-2 text-sm font-black text-violet-950 ring-1 ring-violet-200" data-testid={`leave-event-${r.id}`}>
                      📅 {EVENT_LEAVE_GUIDE[r.leaveType]?.dateLabel ?? '事件日'}：{r.eventDate}
                      {relationOf(r.eventRelation) && <span>・{relationOf(r.eventRelation)!.label}（{relationOf(r.eventRelation)!.days} 日）</span>}
                      {eventDeadline(r.leaveType, r.eventDate) && <span className="block text-xs font-bold text-violet-800">期限：{eventDeadline(r.leaveType, r.eventDate)} 前請完（義務役婚假原則 1 個月）</span>}
                    </div>
                  )}
                  {canFinal65 && <SmsNoteEditor key={smsNotes.get(smsNoteId(r.id)) ?? ''} leaveRequestId={r.id} personId={r.personId} actorUid={actor.uid} current={smsNotes.get(smsNoteId(r.id))} />}
                  {(() => {
                    if (leaveDateIssue(r)) return null;
                    const c = conflictsOf(r);
                    return c.length
                      ? <div className="flex items-start gap-1 font-bold text-red-700" data-testid={`req-conflict-${r.id}`}><ShieldAlert size={14} className="mt-0.5 shrink-0" />衝突：{c.join('；')}</div>
                      : <div className="font-semibold text-emerald-700" data-testid={`req-noconflict-${r.id}`}>✓ 與此人其他排休、留守、請假都沒有重疊</div>;
                  })()}

                  {r.requiresBattalionApproval && r.status === 'PENDING_HR' && (
                    <label className="flex items-center gap-2 rounded-lg bg-red-50 p-2 font-bold text-red-900 ring-1 ring-red-200">
                      <input
                        type="checkbox"
                        checked={memoOk}
                        onChange={(e) => setMemoChecked((m) => ({ ...m, [r.id]: e.target.checked }))}
                      />
                      假參檢核：已建立呈營部簽呈（≥ 7.0 日必勾始得送連長）
                    </label>
                  )}

                  {isCmd && r.leaveType === 'PERSONAL' && r.status !== 'AWAITING_BATTALION' && (
                    <label className="flex items-center gap-2 font-semibold text-amber-900">
                      <input
                        type="checkbox"
                        checked={Boolean(overrideAdv[r.id])}
                        onChange={(e) => setOverrideAdv((m) => ({ ...m, [r.id]: e.target.checked }))}
                      />
                      連長核示：將此筆事假改扣「預假（欠部隊假）」
                    </label>
                  )}

                  {r.requiresBattalionApproval && r.status === 'AWAITING_BATTALION' && (
                    <div className="space-y-2 rounded-xl bg-violet-50 p-2.5 ring-1 ring-violet-200">
                      <div className="font-bold text-violet-950">
                        📌 第一段已完成轉呈營部（{r.forwardedToBattalionAt?.slice(0, 16).replace('T', ' ')}）｜等待第二段連長奉營長批示准假
                      </div>
                      {isCmd ? (
                        <Field label="營長批示文號／核示摘要（必填）">
                          <Input
                            aria-label={`營長批示摘要 ${r.id}`}
                            value={battalionNotes[r.id] ?? ''}
                            onChange={(e) => setBattalionNotes((m) => ({ ...m, [r.id]: e.target.value }))}
                            placeholder="例：奉營長 12/17 簽呈核准准假"
                          />
                        </Field>
                      ) : (
                        <div className="text-stone-600">第二段「奉營長批示准假」僅限連長本人核定（管理者不可代理第二段）。</div>
                      )}
                    </div>
                  )}

                  {issue && (
                    <div className="flex items-start gap-1 font-bold text-red-700" data-testid={`req-order-issue-${r.id}`}>
                      <ShieldAlert size={14} className="mt-0.5 shrink-0" />{issue}（請退回使用者重填）
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {r.status === 'PENDING_HR' && (
                      <Button
                        variant="secondary"
                        disabled={busy || !!issue || (r.requiresBattalionApproval && !memoOk)}
                        onClick={() => run(async () => {
                          await verifyRequest(db, r, personMap.get(r.personId));
                          await passHrLeaveRequest(db, r, { actorUid: actor.uid, battalionMemoChecked: memoOk });
                          return `初審通過：${r.personDisplayName} 請假單已送連長複審`;
                        })}
                      >
                        <Check size={15} />初審通過送連長
                      </Button>
                    )}

                    {!r.requiresBattalionApproval && r.status === 'PENDING_COMMANDER' && canFinal65 && (
                      <Button
                        disabled={busy || !!issue}
                        onClick={() => run(async () => {
                          await verifyRequest(db, r, personMap.get(r.personId), Boolean(overrideAdv[r.id]));
                          const res = await finalApproveLeaveRequest(db, {
                            req: r, actor, commanderDelegating, directOverride: false,
                            overrideToAdvance: Boolean(overrideAdv[r.id]),
                            person: personMap.get(r.personId) ?? null,
                            existingRecords: records, existingPunishments: punishments,
                            existingSync: syncMap.get(leaveRequestSyncId(r.id)) ?? null,
                          });
                          return `已核准 ${r.personDisplayName} ${LEAVE_TYPES[r.leaveType].label}${res.synced ? '（已單向同步點名簿）' : ''}`;
                        })}
                      >
                        <CheckCheck size={15} />{isCmd ? '連長複審准假' : '管理者代理複審准假'}
                      </Button>
                    )}

                    {!r.requiresBattalionApproval && r.status === 'PENDING_HR' && isCmd && (
                      <Button
                        disabled={busy || !!issue}
                        onClick={() => run(async () => {
                          await verifyRequest(db, r, personMap.get(r.personId), Boolean(overrideAdv[r.id]));
                          await finalApproveLeaveRequest(db, {
                            req: r, actor, commanderDelegating, directOverride: true,
                            overrideToAdvance: Boolean(overrideAdv[r.id]),
                            person: personMap.get(r.personId) ?? null,
                            existingRecords: records, existingPunishments: punishments,
                            existingSync: syncMap.get(leaveRequestSyncId(r.id)) ?? null,
                          });
                          return `⚡連長越級直批核准：${r.personDisplayName}`;
                        })}
                      >
                        <Zap size={15} />⚡連長越級直批
                      </Button>
                    )}

                    {r.requiresBattalionApproval && (r.status === 'PENDING_COMMANDER' || (isCmd && r.status === 'PENDING_HR')) && canForward70 && (
                      <Button
                        variant="secondary"
                        disabled={busy || !!issue || (!isCmd && !r.battalionMemoChecked)}
                        onClick={() => run(async () => {
                          await verifyRequest(db, r, personMap.get(r.personId));
                          await forwardLeaveRequestToBattalion(db, { req: r, actor, battalionMemoChecked: true });
                          return `第一段完成：已同意轉呈營長批示（狀態：待營長批示，尚未扣帳與同步點名簿）`;
                        })}
                      >
                        <Forward size={15} />第一段：同意轉呈營長批示
                      </Button>
                    )}

                    {r.requiresBattalionApproval && r.status === 'AWAITING_BATTALION' && isCmd && (
                      <Button
                        disabled={busy || !!issue || (battalionNotes[r.id] ?? '').trim().length < 2}
                        onClick={() => run(async () => {
                          await verifyRequest(db, r, personMap.get(r.personId));
                          const res = await finalApproveLeaveRequest(db, {
                            req: r, actor, commanderDelegating,
                            battalionApprovalNote: battalionNotes[r.id] ?? '',
                            person: personMap.get(r.personId) ?? null,
                            existingRecords: records, existingPunishments: punishments,
                            existingSync: syncMap.get(leaveRequestSyncId(r.id)) ?? null,
                          });
                          return `第二段完成：奉營長批示核准 ${r.personDisplayName} 休假 ${r.days} 日${res.synced ? '（已同步點名簿）' : ''}`;
                        })}
                      >
                        <CheckCheck size={15} />第二段：奉營長批示准假
                      </Button>
                    )}

                    <Button variant="danger" disabled={busy} onClick={() => setRejectTarget(r)}>
                      <XCircle size={15} />{isCmd ? '踢退（退回使用者／整張作廢）' : '退回使用者'}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          </>
        )}
      </Card>

      {historyList.length > 0 && (
        <Card title={`已核准／已剔退請假單（符合 ${historyShown.length} 筆）`}>
          <FilterBar testId="req-history-filter" query={hq} onQuery={setHq} period={hp} onPeriod={setHp} />
          {historyShown.length === 0 && <Empty>沒有符合條件的紀錄（可改選「全部」時間）</Empty>}
          <ul className="divide-y divide-stone-100 text-xs">
            {hPage.shown.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span className="font-bold text-stone-900">
                    {r.personDisplayName}｜{LEAVE_TYPES[r.leaveType].label}
                    {r.overrideToAdvance ? '（改扣預假）' : ''}
                    {r.fractionalHours > 0 ? ` ${r.fractionalHours}h` : r.days > 0 ? ` ${r.days}日` : ''}
                  </span>
                  <span className="ml-2 text-stone-500">{formatShortIso(r.startAt)}～{formatShortIso(r.endAt)}</span>
                  {r.battalionApprovalNote && <span className="ml-2 text-violet-800">［{r.battalionApprovalNote}］</span>}
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge tone={REQUEST_STATUS_META[r.status].tone}>{REQUEST_STATUS_META[r.status].label}</Badge>
                  {isCmd && (
                    <Button variant="secondary" className="!min-h-11 !px-2 !py-0.5 !text-xs" disabled={busy} onClick={() => setRejectTarget(r)}>
                      {r.status === 'APPROVED' ? '踢退／刪除測試單' : '永久刪除測試單'}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {hPage.more}
        </Card>
      )}

      <Sheet open={rejectTarget !== null} title={rejectTarget ? `踢退請假單：${rejectTarget.personDisplayName}` : ''} onClose={() => setRejectTarget(null)}>
        {rejectTarget && (
          <RejectChooser key={rejectTarget.id} target={{ kind: 'R', r: rejectTarget }} isCmd={isCmd}
            ctx={{ actorUid: actor.uid, person: personMap.get(rejectTarget.personId) ?? null, existingRecords: records, syncFor: (id) => syncMap.get(id) ?? null, schedules: [] }}
            onDone={(text) => { const n = rejectTarget.personDisplayName; setRejectTarget(null); run(async () => `${n}：${text}`); }} />
        )}
      </Sheet>
    </div>
  );
}
