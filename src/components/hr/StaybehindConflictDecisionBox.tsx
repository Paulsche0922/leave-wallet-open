import { useState } from 'react';
import { CheckCheck } from 'lucide-react';
import type { StaybehindConflictDecision, WeeklyScheduleEntry } from '../../types/models';
import { Button } from '../ui';

export const hasStayConflicts = (e: WeeklyScheduleEntry) =>
  e.mode === 'STAYBEHIND' && (e.staybehindConflicts?.length ?? 0) > 0;

/**
 * 排休與留守衝突：連長審核時逐筆決定「保留休假」或「改為留守」。
 * 未全部決定前不可核定；非連長只看得到衝突清單，不能決定。
 */
export default function StaybehindConflictDecisionBox({
  entry, isCommander, busy, onApprove,
}: {
  entry: WeeklyScheduleEntry;
  isCommander: boolean;
  busy: boolean;
  onApprove: (decisions: Record<string, StaybehindConflictDecision>) => void;
}) {
  const conflicts = entry.staybehindConflicts ?? [];
  const [dec, setDec] = useState<Record<string, StaybehindConflictDecision>>({});
  const decided = conflicts.filter((c) => dec[c.date]).length;
  const btn = (date: string, v: StaybehindConflictDecision, label: string) => (
    <button
      type="button"
      disabled={!isCommander || busy}
      aria-pressed={dec[date] === v}
      data-testid={`conflict-${v === 'KEEP_LEAVE' ? 'keep' : 'convert'}-${entry.personId}-${date}`}
      onClick={() => setDec((p) => ({ ...p, [date]: v }))}
      className={`min-h-[44px] flex-1 rounded-xl px-3 text-xs font-bold ring-1 disabled:opacity-60 ${dec[date] === v
        ? (v === 'KEEP_LEAVE' ? 'bg-brand-700 text-white ring-brand-700' : 'bg-stone-800 text-white ring-stone-800')
        : 'bg-white text-stone-800 ring-stone-300'}`}
    >
      {label}
    </button>
  );
  return (
    <div className="space-y-2 rounded-xl bg-red-50 p-2.5 text-xs ring-1 ring-red-200" data-testid={`conflict-box-${entry.id}`}>
      <div className="font-black text-red-900">
        ⚠️ 排休與留守衝突 {conflicts.length} 筆{isCommander ? '：請逐筆決定（核定前原排休與存摺都不變）' : '：僅連長可決定'}
      </div>
      {conflicts.map((c) => (
        <div key={c.date} className="space-y-1 rounded-lg bg-white p-2 ring-1 ring-red-100">
          <div className="font-bold text-stone-900">{entry.personDisplayName}・{c.date.slice(5).replace('-', '/')}・原 {c.label}</div>
          <div className="flex gap-2">
            {btn(c.date, 'KEEP_LEAVE', '保留休假')}
            {btn(c.date, 'CONVERT_TO_STAY', '改為留守（入帳補假、原扣假退回）')}
          </div>
        </div>
      ))}
      {isCommander && (
        <Button disabled={busy || decided < conflicts.length} onClick={() => onApprove(dec)}>
          <CheckCheck size={16} />依決定核定並公告（已決定 {decided}/{conflicts.length}）
        </Button>
      )}
    </div>
  );
}
