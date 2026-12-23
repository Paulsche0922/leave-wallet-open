import { Flag, Pencil, Trash2 } from 'lucide-react';
import type { UnitTask } from '../../types/models';
import { TASK_CAT_LABELS } from '../../utils/unitTaskOverlap';

/** 本月公開任務：一筆一列；有權限者可修改、刪除（刪除前再問一次） */
export default function MonthTaskList({ tasks, canManage, onEdit, onRemove }: {
  tasks: readonly UnitTask[]; canManage: boolean; onEdit: (t: UnitTask) => void; onRemove: (id: string) => void;
}) {
  if (tasks.length === 0) return null;
  return (
    <div className="mt-2.5 space-y-1.5 rounded-xl bg-sky-50/70 p-2 ring-1 ring-sky-200" data-testid="month-public-tasks">
      <div className="flex items-center gap-1 text-sm font-black text-sky-900"><Flag size={15} />本月公開任務</div>
      {tasks.map((t) => (
        <div key={t.id} className="flex items-center gap-1.5 rounded-xl bg-white py-1.5 pl-2.5 pr-1.5 ring-1 ring-sky-200">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-black leading-snug text-sky-950">[{TASK_CAT_LABELS[t.category]}] {t.title}</div>
            <div className="text-xs font-bold text-stone-500">{t.startDate.slice(5)}～{t.endDate.slice(5)}{t.note ? `・${t.note}` : ''}</div>
          </div>
          {canManage && (
            <>
              <button type="button" aria-label={`修改任務 ${t.title}`} onClick={() => onEdit(t)}
                className="tap flex h-11 shrink-0 items-center gap-1 rounded-xl bg-sky-600 px-2.5 text-xs font-black text-white">
                <Pencil size={15} />修改
              </button>
              <button type="button" aria-label={`刪除任務 ${t.title}`} onClick={() => { if (window.confirm(`確定刪除「${t.title}」？`)) onRemove(t.id); }}
                className="tap grid h-11 w-11 shrink-0 place-items-center rounded-xl text-red-600 ring-1 ring-red-200">
                <Trash2 size={17} />
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
