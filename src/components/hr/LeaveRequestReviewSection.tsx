import { leaveAmountText } from '../../utils/leaveAmountText';
import { leaveDateIssue } from '../../utils/leaveDateGuard';
import FragmentProjects from './FragmentProjects';
import { isReviewFragment } from '../../utils/fragmentProjects';
import { useState } from 'react';
import PendingPeopleList, { groupByPerson } from './PendingPeopleList'; import PendingRequestCard from './PendingRequestCard';
import { ChevronLeft } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { leaveRequestSyncId } from '../../services/leaveRequestService';
import type { RollcallLeaveSyncDoc } from '../../services/rollcallSyncContract';
import type { AccountRole, LeaveRecord, LeaveRequest, Personnel, Punishment, WeeklyScheduleEntry } from '../../types/models';
import { checkOwnTimeOverlap } from '../../utils/overlapAndDeputyChecker';
import { formatShortIso, todayTaipei } from '../../utils/taipeiTime';
import { FilterBar, inPeriod, matchQuery, usePager, type Period } from './ListTools';
import { requestIssueKey } from '../../hooks/useSavingsOrderIssues';
import { REQUEST_STATUS_META } from '../leave/MyLeaveRequestsList';
import { Badge, Button, Card, Empty, Sheet } from '../ui';
import RejectChooser from './RejectChooser';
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
  /** hr＝假參還沒看過（待初審，連長可直批）；cmd＝假參看過了、等連長准假 */
  stage: 'hr' | 'cmd';
}

/** 這張單屬於哪一格：待初審（假參還沒看過）或待複審（等連長准假） */
export const leaveRequestStage = (r: LeaveRequest): 'hr' | 'cmd' | null =>
  r.status === 'PENDING_HR' ? 'hr' : (r.status === 'PENDING_COMMANDER' || r.status === 'AWAITING_BATTALION') ? 'cmd' : null;

/**
 * 平日請假／外散宿／結訓假審核與 >= 7.0 日呈營長批示兩段鎖工作台：
 * - 初審（假參／副管理者／管理者／連長）：>= 7.0 日強制勾選「已建立營部簽呈檢核」始得送連長；可一鍵剔退。
 * - <= 6.5 日：連長（或代理管理者）決行；連長複審事假可勾選「改扣預假」，亦支援⚡越級直批。
 * - >= 7.0 日兩段鎖：
 *   第一段（連長或管理者預審）：「同意轉呈營長批示」（AWAITING_BATTALION，尚未准假不扣帳）；
 *   第二段（僅限連長）：填註營長批示文號／核示摘要後「奉營長批示准假」（APPROVED）。
 */
export default function LeaveRequestReviewSection({
  requests, personMap, records, schedules = [], punishments, syncMap, actor, commanderDelegating, busy, run, orderIssues, stage,
}: LeaveRequestReviewSectionProps) {
  const isCmd = actor.role === 'commander';
  const isMgr = actor.role === 'manager';
  const canFinal65 = isCmd || (isMgr && commanderDelegating);
  const smsNotes = useSmsNotes(canFinal65);

  const [rejectTarget, setRejectTarget] = useState<LeaveRequest | null>(null);

  const pendingList = requests.filter((r) => leaveRequestStage(r) === stage);
  const people = groupByPerson(pendingList);
  const [openPid, setOpenPid] = useState<string | null>(null);
  const open = people.find((x) => x.personId === openPid); // 這個人的單都審完就自動回名單
  const historyList = requests.filter((r) => r.status === 'APPROVED' || r.status === 'REJECTED_BY_HR' || (isCmd && r.status === 'CANCELLED'))
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  // 每張待審單即時檢查：與此人其他排休、留守、請假單、已核准假單是否重疊；零碎假一天合計是否超過 3.5 小時
  const conflictsOf = (r: LeaveRequest): string[] => checkOwnTimeOverlap({
      personId: r.personId, startAt: r.startAt, endAt: r.endAt, startDate: r.startDate, endDate: r.endDate,
      excludeRequestId: r.id, allSchedules: schedules, allRequests: requests, allRecords: records,
    });
  const [hq, setHq] = useState('');
  const [hp, setHp] = useState<Period>('D30');
  const historyShown = historyList.filter((r) => inPeriod(r.endDate, hp, todayTaipei()) && matchQuery(`${r.personDisplayName} ${r.department}`, hq));
  const hPage = usePager(historyShown, 10, `${hq}|${hp}`);

  return (
    <div className="space-y-3" data-testid="leave-request-review-section">
      <Card title={stage === 'hr' ? `請假／結訓假・假參還沒看過（${pendingList.length} 筆）` : `請假／結訓假・假參看過，等連長准假（${pendingList.length} 筆）`}>
        {pendingList.length === 0 ? <Empty>{stage === 'hr' ? '沒有假參還沒看過的請假單' : '沒有等連長准假的請假單'}</Empty> : !open ? <PendingPeopleList people={people} onOpen={setOpenPid} /> : (
          <>
            <button type="button" onClick={() => setOpenPid(null)} data-testid="pending-back"
              className="tap flex min-h-12 w-full items-center gap-1 rounded-xl bg-stone-100 px-3 text-left text-base font-black text-stone-800">
              <ChevronLeft size={20} />回名單<span className="ml-auto">{open.name}・{open.items.length} 張</span>
            </button>
            <FragmentProjects requests={requests} only={(r) => leaveRequestStage(r) === stage && r.personId === open.personId} schedules={schedules} busy={busy} run={run}
              exception={r => <Button variant="secondary" className="ml-2" disabled={busy} onClick={() => setRejectTarget(r)}>踢退／作廢</Button>}
              issueFor={r => leaveDateIssue(r) ?? orderIssues?.get(requestIssueKey(r.id))}
              contextFor={id => ({ actor, person: personMap.get(id), commanderDelegating, records, syncFor: key => syncMap.get(key) ?? null })} />
            <ul className="space-y-3">
              {open.items.filter(r => !isReviewFragment(r)).map((r) => (
                <PendingRequestCard key={r.id} r={r} actor={actor} person={personMap.get(r.personId)} records={records} punishments={punishments}
                  sync={syncMap.get(leaveRequestSyncId(r.id)) ?? null} commanderDelegating={commanderDelegating} busy={busy} run={run}
                  issue={leaveDateIssue(r) ?? orderIssues?.get(requestIssueKey(r.id))} conflicts={leaveDateIssue(r) ? [] : conflictsOf(r)}
                  smsNote={smsNotes.get(smsNoteId(r.id))} onReject={() => setRejectTarget(r)} />
              ))}
            </ul>
          </>
        )}
      </Card>

      {stage === 'hr' && historyList.length > 0 && (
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
                    {leaveAmountText(r.days, r.fractionalHours) && ` ${leaveAmountText(r.days, r.fractionalHours)}`}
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
