import { useMemo, useState } from 'react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { formatBatchTypeSummary, summarizeBatchAllocations } from '../../utils/batchProxyFillEngine';
import { ChevronDown, ChevronUp, Layers, Send, Trash2 } from 'lucide-react';
import type { WeeklyScheduleEntry } from '../../types/models';
import {
  groupDraftScheduleBlocks, nextAutoBlockLabel, type SavedScheduleBlockGroup,
} from '../../utils/publicCalendarProjection';
import { formatShortIso } from '../../utils/taipeiTime';
import { Badge, Button } from '../ui';

export { groupDraftScheduleBlocks, nextAutoBlockLabel, type SavedScheduleBlockGroup };

export interface HrSavedScheduleBlocksCardProps {
  blocks: readonly SavedScheduleBlockGroup[];
  busy: boolean;
  onRemoveBlock: (entries: readonly WeeklyScheduleEntry[]) => void;
  /** 勾選之批次一起呈報連長（entries 為所選批次全部草稿） */
  onSubmitToCommander: (entries: readonly WeeklyScheduleEntry[], blockCount: number) => void;
}

/**
 * 假參已存排週表區塊清單與「整份週表一次呈報連長」面板：
 * - 每個區塊清楚呈現「MM/DD–MM/DD｜N 日｜所選人員」，可展開檢視每人放收假鐘點或移除重排。
 * - 全部排完後按一鍵整份週表一次呈報連長核定（不用逐區塊送審）。
 */
export default function HrSavedScheduleBlocksCard({
  blocks, busy, onRemoveBlock, onSubmitToCommander,
}: HrSavedScheduleBlocksCardProps) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [unchecked, setUnchecked] = useState<Set<string>>(() => new Set());
  const selected = blocks.filter((b) => !unchecked.has(b.key));
  const selectedEntries = selected.flatMap((b) => b.entries);
  const totalDraftEntries = blocks.reduce((n, b) => n + b.entries.length, 0);
  const uniquePeopleCount = useMemo(
    () => new Set(blocks.flatMap((b) => b.entries.map((e) => e.personId))).size,
    [blocks],
  );

  if (blocks.length === 0) {
    return <div className="rounded-xl bg-stone-50 p-3 text-xs font-bold text-stone-600 ring-1 ring-stone-200" data-testid="hr-saved-blocks-card">目前沒有待呈報的草稿批次。請到「批次代填」先存一批。</div>;
  }

  return (
    <div className="space-y-2.5 rounded-2xl bg-emerald-50/80 p-3.5 ring-2 ring-emerald-300" data-testid="hr-saved-blocks-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-sm font-black text-emerald-950">
          <Layers size={17} className="text-emerald-700" />
          <span>已存排假區塊（共 {blocks.length} 個區塊・{uniquePeopleCount} 人／{totalDraftEntries} 筆草稿）</span>
        </div>
        <Badge tone="amber">草稿・連長核定前不公告、不扣假</Badge>
      </div>

      <div className="space-y-2" data-testid="hr-saved-blocks-list">
        {blocks.map((blk, idx) => {
          const shortRange = `${blk.startDate.slice(5).replace('-', '/')}–${blk.endDate.slice(5).replace('-', '/')}`;
          const namesPreview = blk.entries.slice(0, 6).map((e) => e.personDisplayName).join('、')
            + (blk.entries.length > 6 ? ` 等 ${blk.entries.length} 人` : '');
          const isOpen = expandedKey === blk.key;
          const sum = summarizeBatchAllocations(blk.entries);
          return (
            <div key={blk.key} data-testid={`saved-schedule-block-${idx}`} className="rounded-xl bg-white p-2.5 text-xs ring-1 ring-emerald-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="checkbox"
                  aria-label={`呈報${blk.batchLabel}`}
                  className="h-5 w-5 shrink-0 accent-emerald-700"
                  checked={!unchecked.has(blk.key)}
                  onChange={() => setUnchecked((prev) => { const n = new Set(prev); if (n.has(blk.key)) n.delete(blk.key); else n.add(blk.key); return n; })}
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5 font-black text-stone-900">
                    <Badge tone="green">{blk.batchLabel}</Badge>
                    <span>{shortRange}｜{blk.scheduledDays} 日｜{namesPreview}</span>
                  </div>
                  <div className="text-[11px] text-stone-600">
                    共 {blk.entries.length} 人・例假 {blk.regularHolidayDays} 日（免扣額度）・非例假 {blk.nonRegularDays} 日
                  </div>
                  <div className="text-[11px] font-bold text-brand-900" data-testid={`saved-block-summary-${idx}`}>
                    假別：{formatBatchTypeSummary(sum)}{sum.proxyCount ? `（假參代填 ${sum.proxyCount} 人）` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setExpandedKey(isOpen ? null : blk.key)}
                    className="inline-flex min-h-[34px] items-center gap-0.5 rounded-lg bg-stone-100 px-2 py-1 font-bold text-stone-700 hover:bg-stone-200"
                  >
                    {isOpen ? '收合' : '鐘點明細'}
                    {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                  <button
                    type="button"
                    aria-label={`移除${blk.batchLabel}`}
                    disabled={busy}
                    onClick={() => onRemoveBlock(blk.entries)}
                    className="inline-flex min-h-[34px] items-center gap-0.5 rounded-lg bg-rose-50 px-2 py-1 font-bold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100"
                  >
                    <Trash2 size={13} />移除
                  </button>
                </div>
              </div>

              {blk.entries.some((e) => e.rejectionReason) && (
                <div className="mt-2 space-y-0.5 rounded-lg bg-sky-50 p-2 text-[11px] font-bold text-sky-900 ring-1 ring-sky-300" data-testid={`saved-block-returned-${idx}`}>
                  {blk.entries.filter((e) => e.rejectionReason).map((e) => (
                    <div key={e.id}>連長退回重排：{e.personDisplayName}｜{e.rejectionReason}</div>
                  ))}
                  <div className="font-semibold text-sky-800">請「移除」後重新排這一批，或確認無誤後再呈報。</div>
                </div>
              )}

              {isOpen && (
                <ul className="mt-2 divide-y divide-stone-100 border-t border-stone-100 pt-1.5 text-[11px]">
                  {blk.entries.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-center justify-between gap-1 py-1">
                      <span className="font-bold text-stone-800">{e.personDisplayName}（{e.department}）</span>
                      <span className="text-stone-600">{e.allocations.map((a) => `${LEAVE_TYPES[a.leaveType].label} ${a.days} 日`).join('、') || (e.nonRegularDays > 0 ? '待本人回報' : '例假')}</span>
                      <span className="font-semibold text-brand-800">
                        {e.startAt && e.endAt ? `${formatShortIso(e.startAt)} 放 ～ ${formatShortIso(e.endAt)} 收` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      <Button
        data-testid="submit-all-schedule-blocks"
        className="w-full !whitespace-normal py-2.5 text-center leading-snug"
        disabled={busy || selected.length === 0}
        onClick={() => onSubmitToCommander(selectedEntries, selected.length)}
      >
        <Send size={15} className="shrink-0" />
        <span>
          {busy
            ? '呈報連長中…'
            : `勾選的 ${selected.length} 批一起呈報連長（${selectedEntries.length} 人次）`}
        </span>
      </Button>
    </div>
  );
}
