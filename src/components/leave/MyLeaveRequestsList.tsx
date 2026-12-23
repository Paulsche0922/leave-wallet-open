import { leaveAmountText } from '../../utils/leaveAmountText';
import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import TestOrderDelete from '../hr/TestOrderDelete';
import { db } from '../../config/firebase';
import { usesFragmentPool, LEAVE_TYPES } from '../../constants/leaveTypes';
import { cancelOwnLeaveRequest } from '../../services/leaveRequestService';
import type { FractionalSettlement, LeaveRecord, LeaveRequest, LeaveRequestStatus } from '../../types/models';
import { computeFractionalBreakdown } from '../../utils/leaveQuotaEngine';
import { formatShortIso, todayTaipei } from '../../utils/taipeiTime';
import { Badge, Button, Card, Empty, Notice } from '../ui';

export const REQUEST_STATUS_META: Record<LeaveRequestStatus, { label: string; tone: 'amber' | 'blue' | 'green' | 'red' | 'stone' | 'violet' }> = {
  PENDING_HR: { label: '待假參初審', tone: 'amber' },
  REJECTED_BY_HR: { label: '已剔退補正', tone: 'red' },
  PENDING_COMMANDER: { label: '待連長複審', tone: 'blue' },
  AWAITING_BATTALION: { label: '已轉呈待營長批示', tone: 'violet' },
  APPROVED: { label: '已核准生效', tone: 'green' },
  CANCELLED: { label: '已撤回／取消', tone: 'stone' },
};

export interface MyLeaveRequestsListProps {
  requests: readonly LeaveRequest[];
  records: readonly LeaveRecord[];
  settlements: readonly FractionalSettlement[];
  actorUid: string;
  busy: boolean;
  onMessage: (m: { tone: 'green' | 'red'; text: string }) => void;
  /** 被剔退：帶原內容回到請假表單修改後重送（送出後舊單自動撤回） */
  onResubmit?: (req: LeaveRequest) => void;
  /** 連長：每筆可「永久刪除測試單」（原單、扣假、行事曆、同步一起清掉，申請紀錄也消失） */
  canDeleteTest?: boolean;
}

export default function MyLeaveRequestsList({
  requests, records, settlements, actorUid, busy, onMessage, onResubmit, canDeleteTest = false,
}: MyLeaveRequestsListProps) {
  const [deleting, setDeleting] = useState<string | null>(null);
  const curYm = todayTaipei().slice(0, 7);
  const curMonth = Number(curYm.slice(5, 7));

  // 統計本月尚未月結之零碎假時池
  const settledKeys = new Set(settlements.map((s) => `${s.yearMonth}_${s.leaveType}`));
  const poolMap = new Map<string, number>();
  for (const r of records) {
    if (r.status !== 'APPROVED' || !usesFragmentPool(r.leaveType) || (r.fractionalHours ?? 0) <= 0) continue;
    const ym = r.startAt.slice(0, 7);
    if (ym !== curYm || settledKeys.has(`${ym}_${r.leaveType}`)) continue;
    poolMap.set(r.leaveType, Math.round(((poolMap.get(r.leaveType) ?? 0) + (r.fractionalHours ?? 0)) * 2) / 2);
  }

  return (
    <div className="space-y-3">
      <Card title={`本月零碎假時池（${curYm}）`}>
        <Notice tone="blue">
          單次 0.5～3.5 小時請假不當場扣日數，先累積於各假別零碎池；月底結算每滿 <b>4.0 小時</b> 進位扣 <b>0.5 日</b>，未滿 4 小時之零頭跨月保留（12 月底歸零類假別除外）。
        </Notice>
        {poolMap.size === 0 ? (
          <div className="mt-2 text-xs text-stone-500">本月目前尚無待結算之零碎假時紀錄。</div>
        ) : (
          <ul className="mt-2 divide-y divide-stone-100 text-xs" data-testid="my-fractional-pool">
            {[...poolMap.entries()].map(([lt, hrs]) => {
              const br = computeFractionalBreakdown(hrs, curMonth, lt as LeaveRequest['leaveType']);
              return (
                <li key={lt} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="font-bold text-stone-900">{LEAVE_TYPES[lt as LeaveRequest['leaveType']].label}：本月累計 {hrs} 小時</span>
                  <span className="text-brand-800">預估月結扣 {br.settledDays} 日・跨月保留 {br.carryOutHours} 小時</span>
                </li>
              );
            })}
          </ul>
        )}
        {settlements.length > 0 && (
          <div className="mt-3 border-t border-stone-100 pt-2">
            <div className="mb-1 text-xs font-bold text-stone-700">歷史月底零碎結算明細</div>
            <ul className="space-y-1 text-xs text-stone-600">
              {settlements.map((s) => (
                <li key={s.id}>
                  • <b>{s.yearMonth}</b> {LEAVE_TYPES[s.leaveType].label}：上月保留 {s.carryInHours}h ＋ 當月 {s.addedHours}h ＝ {s.totalHours}h ➔ <b>進位扣 {s.settledDays} 日</b>，結轉下月 {s.carryOutHours}h{s.yearEndResetApplied ? '（年底歸零）' : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card title={`我的請假申請與歷史紀錄（${requests.length} 筆）`}>
        {requests.length === 0 ? <Empty>尚無請假申請紀錄</Empty> : (
          <ul className="divide-y divide-stone-100 text-sm">
            {requests.map((r) => {
              const meta = REQUEST_STATUS_META[r.status];
              return (
                <li key={r.id} data-testid={`my-req-${r.id}`} className="space-y-1.5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-black text-stone-900">
                      {LEAVE_TYPES[r.leaveType].label}
                      {r.overrideToAdvance && <span className="ml-1 text-xs text-amber-800">（連長改扣預假）</span>}
                      {leaveAmountText(r.days, r.fractionalHours) && `・${leaveAmountText(r.days, r.fractionalHours)}`}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      {r.requiresBattalionApproval && <Badge tone="red">≥7.0日營長兩段鎖</Badge>}
                    </div>
                  </div>
                  <div className="text-xs font-semibold text-brand-800">
                    {formatShortIso(r.startAt)} 放 ～ {formatShortIso(r.endAt)} 收
                  </div>
                  {r.trainingEndDate && (
                    <div className="text-xs text-stone-600">
                      結訓日：{r.trainingEndDate}（隔日強制連續；撞例假吃掉 {r.eatenHolidayDays} 日）
                    </div>
                  )}
                  {r.punishmentOffset && (
                    <div className="text-xs text-emerald-700">
                      ✓ 附帶固定扣 {LEAVE_TYPES[r.punishmentOffset.deductLeaveType].label} 0.5 日（{r.punishmentOffset.targetPunishmentType === 'CANCEL_EARLY_LEAVE' ? '恢復原居住地提早假' : '禁外散宿期間換取外散宿'}）
                    </div>
                  )}
                  {r.dutyDeputyDisplayName && <div className="text-xs text-stone-600">職務代理人：{r.dutyDeputyDisplayName}</div>}
                  {r.reason && <div className="text-xs text-stone-600">事由：{r.reason}</div>}
                  {r.battalionApprovalNote && <div className="text-xs font-semibold text-violet-800">奉營長批示：{r.battalionApprovalNote}</div>}
                  {r.rejectionReason && <div className="text-xs font-semibold text-red-600">退件理由：{r.rejectionReason}</div>}
                  {(r.status === 'PENDING_HR' || r.status === 'REJECTED_BY_HR') && (
                    <div className="flex flex-wrap gap-1.5">
                      {r.status === 'REJECTED_BY_HR' && onResubmit && (
                        <Button className="!px-2.5 !py-1 !text-xs" disabled={busy} onClick={() => onResubmit(r)}>
                          <Pencil size={13} />修改後重送
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        className="!px-2.5 !py-1 !text-xs"
                        disabled={busy}
                        onClick={async () => {
                          try {
                            await cancelOwnLeaveRequest(db, r, actorUid);
                            onMessage({ tone: 'green', text: '已撤回該筆申請單' });
                          } catch (e) {
                            onMessage({ tone: 'red', text: (e as Error).message });
                          }
                        }}
                      >
                        <Trash2 size={13} />不請了（撤回）
                      </Button>
                    </div>
                  )}
                  {canDeleteTest && (deleting === r.id ? (
                    <TestOrderDelete target={{ kind: 'R', r }} onCancel={() => setDeleting(null)}
                      onDone={(text) => { setDeleting(null); onMessage({ tone: 'green', text }); }} />
                  ) : (
                    <button type="button" onClick={() => setDeleting(r.id)}
                      className="tap inline-flex items-center gap-1 rounded-xl px-2 text-xs font-bold text-red-700 ring-1 ring-red-200">
                      <Trash2 size={13} />永久刪除測試單
                    </button>
                  ))}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
