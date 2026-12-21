import { useState } from 'react';
import { Check, CheckCheck, XCircle } from 'lucide-react';
import { db } from '../../config/firebase';
import type { RollcallLeaveSyncDoc } from '../../services/rollcallSyncContract';
import { approveSwapRequestFinal, reviewSwapRequestHr } from '../../services/swapService';
import { approveCoverSwapFinal } from '../../services/swapCoverService';
import { isCoverSwap } from '../../utils/swapCoverEngine';
import { todayTaipei } from '../../utils/taipeiTime';
import { FilterBar, inPeriod, matchQuery, usePager, type Period } from './ListTools';
import type {
  AccountRole, LeaveRecord, Personnel, Punishment, SwapRequest, WeeklyScheduleEntry,
} from '../../types/models';
import { SWAP_STATUS_META, swapTitle } from '../swap/swapFormat';
import TradeCard from '../swap/TradeCard';
import { Badge, Button, Card, Empty, Field, Notice, Sheet, TextArea } from '../ui';

export interface SwapReviewSectionProps {
  swaps: readonly SwapRequest[];
  schedules: readonly WeeklyScheduleEntry[];
  personMap: ReadonlyMap<string, Personnel>;
  punishments: readonly Punishment[];
  records: readonly LeaveRecord[];
  syncMap: ReadonlyMap<string, RollcallLeaveSyncDoc>;
  actor: { uid: string; role: AccountRole };
  commanderDelegating: boolean;
  busy: boolean;
  run: (fn: () => Promise<string>) => void;
}

/**
 * 換班／換假簽核匣：
 * - 未經乙方本人確認（AWAITING_COUNTERPARTY）之案件不會進入審核操作，僅列出等待對方確認提示。
 * - 雙方確認後（PENDING_HR）由假參初審通過送連長（PENDING_COMMANDER），連長核定（APPROVED）瞬間同步更新雙方排表、公開行事曆與點名簿。
 */
export default function SwapReviewSection({
  swaps, schedules, personMap, punishments, records, syncMap, actor, commanderDelegating, busy, run,
}: SwapReviewSectionProps) {
  const isCmd = actor.role === 'commander';
  const canFinal = isCmd || (actor.role === 'manager' && commanderDelegating);
  const schedMap = new Map(schedules.map((s) => [s.id, s]));

  const [rejectTarget, setRejectTarget] = useState<SwapRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const actionable = swaps.filter((s) => s.status === 'PENDING_HR' || s.status === 'PENDING_COMMANDER');
  const awaitingPeer = swaps.filter((s) => s.status === 'AWAITING_COUNTERPARTY');
  const completed = swaps.filter((s) => s.status === 'APPROVED' || s.status === 'REJECTED_BY_HR');
  const [cq, setCq] = useState('');
  const [cp, setCp] = useState<Period>('D30');
  const doneAt = (sw: SwapRequest) => (sw.approvedAt ?? sw.counterpartyConfirmedAt ?? '').slice(0, 10);
  const completedShown = completed
    .filter((sw) => inPeriod(doneAt(sw) || null, cp, todayTaipei()) && matchQuery(`${sw.requesterDisplayName} ${sw.targetDisplayName}`, cq))
    .sort((a, b) => doneAt(b).localeCompare(doneAt(a)));
  const cPage = usePager(completedShown, 10, `${cq}|${cp}`);

  return (
    <div className="space-y-3" data-testid="swap-review-section">
      <Notice tone="blue">
        換班／代班像交易：<b>甲乙雙方都按確認</b>後，由任一方送連長；連長核定後才更新雙方排表、行事曆與點名簿。<b>連長可隨時撤銷未核定的交易</b>。
      </Notice>

      {awaitingPeer.length > 0 && (
        <Card title={`交易中・等雙方確認（${awaitingPeer.length} 筆・尚未送審）`}>
          <div className="space-y-2.5">
            {awaitingPeer.map((sw) => <TradeCard key={sw.id} sw={sw} meId={null} uid={actor.uid} busy={busy} run={run} commanderCancel={isCmd} />)}
          </div>
        </Card>
      )}

      <Card title={`雙方已確認・待連長核定（${actionable.length} 筆）`}>
        {actionable.length === 0 ? <Empty>目前無待審核之換班／換假申請</Empty> : (
          <ul className="divide-y divide-stone-100 text-xs">
            {actionable.map((sw) => (
              <li key={sw.id} data-testid={`swap-review-${sw.id}`} className="space-y-2 py-3">
                <TradeCard sw={sw} meId={null} uid={actor.uid} busy={busy} run={run} commanderCancel={isCmd} />
                <div className="flex flex-wrap gap-2">
                  {sw.status === 'PENDING_HR' && (
                    <>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => run(async () => {
                          await reviewSwapRequestHr(db, sw, { pass: true, actorUid: actor.uid });
                          return `假參初審通過：${swapTitle(sw)} 已送連長核定`;
                        })}
                      >
                        <Check size={15} />假參初審通過送連長
                      </Button>
                      <Button variant="danger" disabled={busy} onClick={() => { setRejectTarget(sw); setRejectReason(''); }}>
                        <XCircle size={15} />一鍵剔退
                      </Button>
                    </>
                  )}
                  {sw.status === 'PENDING_COMMANDER' && canFinal && isCoverSwap(sw) && !isCmd && (
                    <span className="text-xs font-bold text-stone-500">代班會新增留守單，只有連長能核定</span>
                  )}
                  {sw.status === 'PENDING_COMMANDER' && canFinal && (isCmd || !isCoverSwap(sw)) && (
                    <Button
                      disabled={busy}
                      data-testid={`swap-approve-${sw.id}`}
                      onClick={() => run(async () => {
                        const reqSched = schedMap.get(sw.requesterScheduleId);
                        if (!reqSched) throw new Error('找不到申請人的原排表');
                        const common = {
                          swap: sw, requesterSchedule: reqSched,
                          requesterPerson: personMap.get(sw.requesterPersonId) ?? null,
                          targetPerson: personMap.get(sw.targetPersonId) ?? null,
                          allPunishments: punishments, existingRecords: records, syncMap, actor,
                        };
                        if (isCoverSwap(sw)) {
                          await approveCoverSwapFinal(db, { ...common, targetRoster: null });
                          return `已核定：${sw.targetDisplayName} 代 ${sw.requesterDisplayName} 留守，雙方假表、行事曆與點名簿已更新`;
                        }
                        const tgtSched = schedMap.get(sw.targetScheduleId);
                        if (!tgtSched) throw new Error('找不到對方的原排表');
                        await approveSwapRequestFinal(db, { ...common, targetSchedule: tgtSched, commanderDelegating });
                        return `已核定 ${sw.requesterDisplayName} ⇄ ${sw.targetDisplayName} 互換！雙方排表、公開行事曆與點名簿已同步更新`;
                      })}
                    >
                      <CheckCheck size={15} />{isCmd ? '連長核定（更新假表）' : '代理複審核定'}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {completed.length > 0 && (
        <Card title={`已處理換班紀錄（符合 ${completedShown.length} 筆）`}>
          <FilterBar testId="swap-history-filter" query={cq} onQuery={setCq} period={cp} onPeriod={setCp} />
          {completedShown.length === 0 && <Empty>沒有符合條件的紀錄（可改選「全部」時間）</Empty>}
          <ul className="divide-y divide-stone-100 text-xs">
            {cPage.shown.map((sw) => (
              <li key={sw.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><b>{swapTitle(sw)}</b>｜{sw.reason}</span>
                <Badge tone={SWAP_STATUS_META[sw.status].tone}>{SWAP_STATUS_META[sw.status].label}</Badge>
              </li>
            ))}
          </ul>
          {cPage.more}
        </Card>
      )}

      <Sheet open={rejectTarget !== null} title="剔退換班／換假申請" onClose={() => setRejectTarget(null)}>
        <div className="space-y-3">
          <Field label="退件理由（必填）">
            <TextArea aria-label="換假退件理由" rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="例：當日該排留守士官不足，請另覓同級士官換班" />
          </Field>
          <Button
            variant="danger"
            className="w-full"
            disabled={busy || rejectReason.trim().length < 2}
            onClick={() => run(async () => {
              if (!rejectTarget) return '';
              const t = rejectTarget;
              await reviewSwapRequestHr(db, t, { pass: false, reason: rejectReason, actorUid: actor.uid });
              setRejectTarget(null); setRejectReason('');
              return `已剔退 ${swapTitle(t)}`;
            })}
          >
            確認剔退
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
