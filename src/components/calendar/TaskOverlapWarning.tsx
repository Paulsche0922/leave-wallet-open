import { TriangleAlert } from 'lucide-react';
import type { UnitTask } from '../../types/models';
import { taskLabel } from '../../utils/unitTaskOverlap';

/** 框選日期碰到公開任務時的醒目紅色警告：這段請假不容易批准 */
export default function TaskOverlapWarning({ tasks, className = '' }: { tasks: readonly UnitTask[]; className?: string }) {
  if (tasks.length === 0) return null;
  return (
    <div role="alert" data-testid="task-overlap-warning"
      className={`flex items-start gap-2 rounded-2xl bg-red-600 px-3 py-2.5 text-left text-white shadow-lg ring-2 ring-red-800 ${className}`}>
      <TriangleAlert size={22} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-black">⚠️ 這段有連上公開任務，請假不容易批准</div>
        <div className="text-xs font-bold text-red-50">{tasks.map(taskLabel).join('、')}</div>
        <div className="text-[11px] font-semibold text-red-100">還是要請，請在事由寫清楚原因，並先跟幹部說。</div>
      </div>
    </div>
  );
}
