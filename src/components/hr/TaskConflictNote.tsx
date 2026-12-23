import { useUnitTasks } from '../../hooks/useCalendarAndCalculator';
import type { YMD } from '../../types/models';
import { overlappingTasks, taskLabel } from '../../utils/unitTaskOverlap';

export interface WarnLine { text: string; testId?: string }

/** 審核卡的注意事項併成一個紅框：公開任務衝突＋其他問題（只提醒，准不准由審核人決定） */
export default function TaskConflictNote({ ranges, extra = [] }: { ranges: readonly { startDate: YMD; endDate: YMD }[]; extra?: readonly WarnLine[] }) {
  const tasks = useUnitTasks(true).data;
  const hit = [...new Set(ranges.flatMap((r) => overlappingTasks(tasks, r.startDate, r.endDate)).map(taskLabel))];
  const lines: WarnLine[] = [...hit.map((h) => ({ text: `跟公開任務衝突：${h}`, testId: 'task-conflict' })), ...extra];
  if (lines.length === 0) return null;
  return (
    <div className="space-y-0.5 rounded-xl bg-red-50 px-3 py-2 ring-2 ring-red-300">
      {lines.map((l) => <div key={l.text} data-testid={l.testId} className="text-sm font-black leading-snug text-red-800">⚠️ {l.text}</div>)}
    </div>
  );
}
