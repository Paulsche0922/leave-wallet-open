import { useState } from 'react';
import { Wand2 } from 'lucide-react';
import type { RuleStatusMap } from '../../constants/leaveRulesHelp';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { runOverdueAutoFill, useNowTick, useOverdueAutoFillPlans } from '../../hooks/useOverdueAutoFill';
import type { AccountRole, LeaveRecord, Personnel, Punishment, WeeklyScheduleEntry, YMD } from '../../types/models';
import type { RollcallLeaveSyncDoc } from '../../services/rollcallSyncContract';
import { AUTO_FALLBACK_LABEL, REPORT_DEADLINE_HOURS } from '../../utils/autoLeaveFallbackEngine';
import { Badge, Button, Card, Notice } from '../ui';

export interface OverdueAutoFillCardProps {
  actor: { uid: string; role: AccountRole };
  commanderDelegating: boolean;
  today: YMD;
  rules: RuleStatusMap;
  people: readonly Personnel[];
  schedules: readonly WeeklyScheduleEntry[];
  records: readonly LeaveRecord[];
  punishments: readonly Punishment[];
  syncDocs: readonly RollcallLeaveSyncDoc[];
}

/** 連長／假參：核定超過 24 小時仍未回報假別者（連長開 App 會自動扣；這裡列出並可手動補做） */
export default function OverdueAutoFillCard(props: OverdueAutoFillCardProps) {
  const { actor } = props;
  const nowMs = useNowTick();
  const { loading, plans } = useOverdueAutoFillPlans(props, nowMs);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const isCmd = actor.role === 'commander';

  if (loading || plans.length === 0) return null;
  const ready = plans.filter((p) => p.updated);

  const runAll = async () => {
    setBusy(true); setMsg(null);
    const { ok, fails } = await runOverdueAutoFill(ready, props);
    setBusy(false);
    setMsg(fails.length
      ? { tone: 'red', text: `完成 ${ok} 筆；失敗 ${fails.length} 筆：${fails.join('；')}` }
      : { tone: 'green', text: isCmd ? `已自動扣假並核定 ${ok} 筆，存摺已扣假。` : `已自動登記 ${ok} 筆，已送連長複審。` });
  };

  return (
    <Card title={`超過 ${REPORT_DEADLINE_HOURS} 小時未回報假別（${plans.length} 筆）`} right={<Badge tone="amber">自動扣假</Badge>}>
      <p className="mb-2 text-xs text-stone-600">
        連長核定後 {REPORT_DEADLINE_HOURS} 小時內本人沒回報，依「{AUTO_FALLBACK_LABEL}」順序扣存款，存款用完的部分記為預假（欠部隊假）。
        {isCmd ? '連長打開 App 時會自動扣；沒扣成功的可在這裡再按一次。' : '連長打開 App 時會自動扣；假參按下則送連長複審。'}
      </p>
      <ul className="mb-2 space-y-1 text-xs" data-testid="overdue-autofill-list">
        {plans.map((p) => (
          <li key={p.entry.id} className="rounded-lg bg-stone-50 px-2 py-1.5">
            <b>{p.entry.personDisplayName}</b>（{p.entry.leaveStartDate?.slice(5)}～{p.entry.leaveEndDate?.slice(5)}・{p.entry.nonRegularDays} 日）：
            {p.updated
              ? p.allocations.map((a) => `${LEAVE_TYPES[a.leaveType].label} ${a.days} 日`).join('＋')
              : <span className="text-red-700">{p.issues.join('；')}</span>}
          </li>
        ))}
      </ul>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Button className="w-full" disabled={busy || ready.length === 0} onClick={runAll}>
        <Wand2 size={16} />{busy ? '扣假中…' : `一鍵自動扣假 ${ready.length} 筆`}
      </Button>
    </Card>
  );
}
