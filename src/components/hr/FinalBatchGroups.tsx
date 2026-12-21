import { useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCheck, ChevronDown, ChevronUp, XCircle } from 'lucide-react';
import type { WeeklyScheduleEntry } from '../../types/models';
import {
  formatBatchTypeSummary, groupScheduleBatches, summarizeBatchAllocations,
} from '../../utils/batchProxyFillEngine';
import { Badge, Button, Empty } from '../ui';
import { hasStayConflicts } from './StaybehindConflictDecisionBox';
import { ScheduleCaseBody, scheduleCaseKey } from './ScheduleSummaryRow';

export interface FinalBatchGroupsProps {
  list: readonly WeeklyScheduleEntry[];
  /** 可整批核定（連長／代理管理者複審；假參初審時為「整批初審通過」） */
  canFinal: boolean;
  busy: boolean;
  /** 單筆完整卡片（同案不一致、或有留守衝突需逐筆決定時使用） */
  renderItem: (e: WeeklyScheduleEntry) => ReactNode;
  /** 同案名單裡每個人的一列按鈕（核定／退回／微調） */
  renderActions?: (e: WeeklyScheduleEntry) => ReactNode;
  /** 每人額外提醒（假別順序問題等） */
  renderNote?: (e: WeeklyScheduleEntry) => ReactNode;
  onApproveGroup: (entries: readonly WeeklyScheduleEntry[]) => void;
  onRejectGroup?: (entries: readonly WeeklyScheduleEntry[]) => void;
  /** 該筆可否被退回（沒有可用的退回方式就不算進整批退回） */
  canReject?: (e: WeeklyScheduleEntry) => boolean;
  approveLabel?: string;
  /** 不能核准者（全是例假、假別順序問題等）：不算進整批核定 */
  blocked?: (e: WeeklyScheduleEntry) => boolean;
  authorOf?: (e: WeeklyScheduleEntry) => string | undefined;
  emptyText?: string;
  testPrefix?: string;
}

const md = (d: string) => d.slice(5).replace('-', '/');

/**
 * 審核匣：假參呈報的單據按「批次（區塊名稱＋日期）」彙總；同一案（日期、原因、假別都一樣）只顯示一次
 * 「留守 N 日 = 換補假 N 日」或放收假方塊，下面列名字，每人一列「核定／退回／微調」；可整批核定、整批退回。
 */
export default function FinalBatchGroups({
  list, canFinal, busy, renderItem, renderActions, renderNote, onApproveGroup, onRejectGroup, canReject = () => true, blocked = () => false,
  approveLabel = '整批核定', authorOf, emptyText = '目前無待複審單據', testPrefix = 'final',
}: FinalBatchGroupsProps) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  if (list.length === 0) return <Empty>{emptyText}</Empty>;
  const groups = groupScheduleBatches(list);
  return (
    <div className="space-y-3" data-testid={`${testPrefix}-batch-groups`}>
      {groups.map((g, idx) => {
        const sum = summarizeBatchAllocations(g.entries);
        const conflictNames = g.entries.filter(hasStayConflicts).map((e) => e.personDisplayName);
        const approvable = g.entries.filter((e) => !hasStayConflicts(e) && !blocked(e));
        const rejectable = g.entries.filter(canReject);
        const isOpen = open.has(g.key) !== (g.entries.length <= 6); // 小批預設展開，大批預設收合只看彙總
        const isStay = g.entries[0]?.mode === 'STAYBEHIND';
        const plain = g.entries.filter((e) => !hasStayConflicts(e));
        const sameCase = Boolean(renderActions) && plain.length > 0 && new Set(plain.map(scheduleCaseKey)).size === 1;
        const authors = [...new Set(g.entries.map((e) => authorOf?.(e)).filter(Boolean))];
        return (
          <section key={g.key} className="space-y-2 rounded-2xl bg-white p-3 text-xs ring-1 ring-stone-200" data-testid={`${testPrefix}-batch-${idx}`}>
            <div className="flex flex-wrap items-center gap-1.5 text-sm font-black text-stone-900">
              <Badge tone={isStay ? 'amber' : 'blue'}>{g.batchLabel}</Badge>
              <span>{isStay ? '留守' : `${md(g.startDate)}～${md(g.endDate)}・${g.scheduledDays} 日`}・{sum.people} 人</span>
              {sum.proxyCount > 0 && <Badge tone="amber">假參代填 {sum.proxyCount} 人</Badge>}
            </div>
            {sameCase ? <div className="rounded-xl bg-stone-50 p-2.5 ring-1 ring-stone-200" data-testid={`${testPrefix}-batch-case-${idx}`}><ScheduleCaseBody entry={plain[0]} /></div>
              : !isStay && <div className="font-bold text-brand-900" data-testid={`${testPrefix}-batch-summary-${idx}`}>假別：{formatBatchTypeSummary(sum)}</div>}
            {authors.length > 0 && <div className="text-xs font-bold text-stone-800">排表人：{authors.join('、')}</div>}
            {conflictNames.length > 0 && (
              <div className="flex items-start gap-1 rounded-lg bg-red-50 p-2 font-bold text-red-800 ring-1 ring-red-200">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                <span>需逐筆決定（排休與留守衝突）{conflictNames.length} 人：{conflictNames.join('、')}</span>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 [&_svg]:shrink-0">
              {canFinal && approvable.length > 0 && (
                <Button disabled={busy} data-testid={`${testPrefix}-batch-approve-${idx}`} onClick={() => onApproveGroup(approvable)}>
                  <CheckCheck size={16} />{approveLabel}（{approvable.length} 人）
                </Button>
              )}
              {onRejectGroup && rejectable.length > 0 && (
                <Button variant="danger" disabled={busy} data-testid={`${testPrefix}-batch-reject-${idx}`} onClick={() => onRejectGroup(rejectable)}>
                  <XCircle size={16} />整批退回（{rejectable.length} 人）
                </Button>
              )}
            </div>
            {sameCase ? (
              <ul className="divide-y divide-stone-100 rounded-xl ring-1 ring-stone-200" data-testid={`${testPrefix}-batch-people-${idx}`}>
                {plain.map((e) => (
                  <li key={e.id} className="space-y-1 px-2.5 py-2" data-testid={`${testPrefix}-item-${e.id}`}>
                    <div className="text-base font-black text-stone-900">{e.personDisplayName}<span className="ml-1.5 text-xs font-bold text-stone-500">{e.department}</span></div>
                    <div className="flex gap-1.5 [&>button]:flex-1 [&>button]:justify-center">{renderActions?.(e)}</div>
                    {renderNote?.(e)}
                  </li>
                ))}
                {g.entries.filter(hasStayConflicts).map(renderItem)}
              </ul>
            ) : (
              <>
                <div className="text-stone-600">名單：{g.entries.map((e) => e.personDisplayName).join('、')}</div>
                <Button variant="secondary" data-testid={`${testPrefix}-batch-toggle-${idx}`}
                  onClick={() => setOpen((prev) => { const n = new Set(prev); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; })}>
                  {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}{isOpen ? '收合' : '逐筆核定／剔退'}
                </Button>
                {isOpen && <ul className="divide-y divide-stone-100 border-t border-stone-100">{g.entries.map(renderItem)}</ul>}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
