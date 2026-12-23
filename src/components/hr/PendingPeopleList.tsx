import { ChevronRight } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { useUnitTasks } from '../../hooks/useCalendarAndCalculator';
import type { LeaveRequest } from '../../types/models';
import { overlappingTasks } from '../../utils/unitTaskOverlap';

export interface PendingPerson { personId: string; name: string; department: string; items: LeaveRequest[] }

export function groupByPerson(list: readonly LeaveRequest[]): PendingPerson[] {
  const map = new Map<string, PendingPerson>();
  for (const r of [...list].sort((a, b) => a.startAt.localeCompare(b.startAt))) {
    const p = map.get(r.personId) ?? { personId: r.personId, name: r.personDisplayName, department: r.department, items: [] };
    p.items.push(r);
    map.set(r.personId, p);
  }
  return [...map.values()];
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 待審名單：一人一列，點進去才看事由與審核 */
export default function PendingPeopleList({ people, onOpen }: { people: readonly PendingPerson[]; onOpen: (personId: string) => void }) {
  const tasks = useUnitTasks(true).data;
  return (
    <ul className="space-y-2" data-testid="pending-people">
      {people.map((p) => {
        const types = [...new Set(p.items.map((r) => LEAVE_TYPES[r.leaveType].label))].join('、');
        const dates = [...new Set(p.items.map((r) => (r.startDate === r.endDate ? md(r.startDate) : `${md(r.startDate)}～${md(r.endDate)}`)))];
        const clash = p.items.some((r) => overlappingTasks(tasks, r.startDate, r.endDate).length > 0);
        return (
          <li key={p.personId}>
            <button type="button" onClick={() => onOpen(p.personId)} data-testid={`pending-person-${p.personId}`}
              className="tap flex min-h-[76px] w-full items-center gap-3 rounded-2xl bg-white px-3 py-2.5 text-left ring-2 ring-stone-200 active:scale-[0.99]">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-stone-800 text-xl font-black text-white">{p.items.length}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-black leading-tight text-stone-900">{p.name}<span className="ml-1.5 text-xs font-bold text-stone-500">{p.department}</span></span>
                <span className="mt-0.5 block text-sm font-bold text-stone-600">{types}・{dates.slice(0, 3).join('、')}{dates.length > 3 ? '…' : ''}</span>
                {clash && <span className="mt-1 inline-block rounded-full bg-red-600 px-2 py-0.5 text-xs font-black text-white">⚠️ 撞公開任務</span>}
              </span>
              <ChevronRight size={22} className="shrink-0 text-stone-400" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
