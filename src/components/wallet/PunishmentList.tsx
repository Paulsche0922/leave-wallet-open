import type { Punishment } from '../../types/models';
import type { ActivePunishmentSummary } from '../../utils/punishmentEngine';
import { PUNISHMENT_LABELS } from '../../constants/leaveTypes';
import { Badge, Card, Empty } from '../ui';

/** 存摺中透明顯示三級處分明細（本人可見事由，不會同步到點名簿） */
export default function PunishmentList({ punishments, summary, actions }: {
  punishments: Punishment[];
  summary?: ActivePunishmentSummary;
  actions?: (p: Punishment) => React.ReactNode;
}) {
  const sorted = [...punishments].sort((a, b) => (a.status === b.status ? b.startDate.localeCompare(a.startDate) : a.status === 'ACTIVE' ? -1 : 1));
  return (
    <Card title="三級處分管制">
      {summary && summary.activeCount > 0 && (
        <div className="mb-3 grid grid-cols-3 gap-2 text-center text-sm">
          <div className="rounded-xl bg-red-50 p-2"><div className="font-black text-red-700">{summary.unexecutedConfinementDays} 日</div><div className="text-xs">未執行禁足</div></div>
          <div className="rounded-xl bg-orange-50 p-2"><div className="font-black text-orange-700">{summary.remainingCancelEarlyLeaveCount} 次</div><div className="text-xs">取消提早假</div></div>
          <div className="rounded-xl bg-amber-50 p-2"><div className="font-black text-amber-700">{summary.banNightOutUntil ?? '—'}</div><div className="text-xs">禁外散宿至</div></div>
        </div>
      )}
      {sorted.length === 0 ? <Empty>沒有處分紀錄</Empty> : (
        <ul className="space-y-2">
          {sorted.map((p) => {
            const meta = PUNISHMENT_LABELS[p.type];
            const amount = p.type === 'CANCEL_EARLY_LEAVE' ? `${p.remainingCount}/${p.count} 次` : `${p.days} 日`;
            return (
              <li key={p.id} className={`rounded-xl border p-3 ${p.status === 'ACTIVE' ? 'border-red-200 bg-red-50/40' : 'border-stone-200 opacity-75'}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">{meta.icon} {meta.label}・{amount}</span>
                  <Badge tone={p.status === 'ACTIVE' ? 'red' : 'stone'}>{p.status === 'ACTIVE' ? '執行中' : p.status === 'LIFTED' ? '已解除' : '已完成'}</Badge>
                </div>
                <div className="mt-1 text-sm text-stone-700">事由：{p.reason}</div>
                <div className="text-xs text-stone-500">
                  起 {p.startDate}{p.endDate ? ` ～ ${p.endDate}` : ''}
                  {p.type === 'CANCEL_EARLY_LEAVE' && '・整日假改首日 08:00 放假'}
                  {p.type === 'CONFINEMENT' && `・已執行 ${p.executedDays} 日`}
                </div>
                {p.liftReason && <div className="text-xs text-stone-500">解除事由：{p.liftReason}</div>}
                {actions?.(p)}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
