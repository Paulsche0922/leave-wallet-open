import { CalendarHeart } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { LeaveType, YMD } from '../../types/models';
import { BEREAVEMENT_RELATIONS, EVENT_LEAVE_GUIDE, eventDeadline } from '../../utils/eventLeaveEngine';
import { Input } from '../ui';

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 婚、喪、產、產檢、陪產：申請頁引導填事件日期（喪假另選親屬關係），並顯示規定與最晚請到哪天 */
export default function EventLeavePicker({ leaveType, eventDate, eventRelation, serviceType, onChange }: {
  leaveType: LeaveType; eventDate?: YMD; eventRelation?: string; serviceType?: string | null;
  onChange: (patch: { eventDate?: YMD; eventRelation?: string }) => void;
}) {
  const g = EVENT_LEAVE_GUIDE[leaveType];
  if (!g) return null;
  const dl = eventDeadline(leaveType, eventDate, serviceType);
  const missing = !eventDate || (leaveType === 'BEREAVEMENT' && !eventRelation);
  return (
    <section className={`space-y-2 rounded-2xl p-3 ring-2 ${missing ? 'bg-red-50 ring-red-400' : 'bg-violet-50 ring-violet-300'}`} data-testid={`event-leave-${leaveType}`}>
      <div className="flex items-center gap-1.5 text-base font-black text-stone-900">
        <CalendarHeart size={20} />{LEAVE_TYPES[leaveType].label}：請先填下面資料
      </div>
      <ul className="list-disc space-y-0.5 pl-5 text-sm font-semibold text-stone-700">
        {g.rules.map((r) => <li key={r}>{r}</li>)}
      </ul>
      <label className="block">
        <span className="mb-1 block text-sm font-black text-stone-800">① {g.dateLabel}（必填）</span>
        <Input type="date" aria-label={g.dateLabel} value={eventDate ?? ''} onChange={(e) => onChange({ eventDate: e.target.value || undefined })} />
        <span className="mt-1 block text-xs text-stone-500">{g.dateHint}</span>
      </label>
      {leaveType === 'BEREAVEMENT' && (
        <div>
          <span className="mb-1 block text-sm font-black text-stone-800">② 是你的什麼親屬（必填）</span>
          <div className="grid gap-1.5">
            {BEREAVEMENT_RELATIONS.map((r) => (
              <button key={r.key} type="button" onClick={() => onChange({ eventRelation: r.key })} aria-pressed={eventRelation === r.key}
                className={`tap flex min-h-[48px] items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm font-bold ring-2 ${eventRelation === r.key ? 'bg-violet-700 text-white ring-violet-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
                <span>{r.label}</span><span className="shrink-0 font-black">{r.days} 日</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {dl && <div className="rounded-xl bg-white px-3 py-2 text-sm font-black text-violet-900 ring-1 ring-violet-200">⏰ 最晚要在 {dl.slice(0, 4)}/{md(dl)} 前請完</div>}
    </section>
  );
}
