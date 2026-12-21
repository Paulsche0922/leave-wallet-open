import type { Personnel, Punishment, YMD } from '../../types/models';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { summarizePunishments } from '../../utils/punishmentEngine';
import { RESIDENCE_TIME_SPECS, departTimeFor, headHalfDepartTime, resolveDepartIdentity } from '../../utils/residenceTimeEngine';
import { addDaysYmd, dowLabel } from '../../utils/taipeiTime';
import type { RangeDayCalc } from '../../utils/unitCalendarEngine';
import { Notice } from '../ui';

export interface HalfAdj { head: boolean; tail: boolean }
const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}（${dowLabel(d)}）`;

/**
 * 假參排假步驟 ③：名單選好後，問每個人「有沒有要提早放或延後收？」——跟使用者請假一樣「照常／多請半天」。
 * 放假多請半天：16:00、15:00 改前一日 12:00；其他縣市 12:00 改前一日 08:00。
 * 收假多請半天：07:30、09:00 改 12:00；其他縣市 12:00 改 16:00。兩邊都多請＝多扣 1 日。
 * 每人直接寫出放收假時間與這次共扣幾日。
 */
export default function HrBatchHalfDayStep(p: {
  range: RangeDayCalc; people: readonly Personnel[]; nameOf: (p: Personnel) => string;
  adjOf: (pid: string) => HalfAdj; onChange: (pid: string, patch: Partial<HalfAdj>) => void; onResetAll: () => void;
  punishmentsOf: (pid: string) => readonly Punishment[]; today: YMD;
}) {
  const departDay = md(addDaysYmd(p.range.startDate, -1));
  const returnDay = md(addDaysYmd(p.range.endDate, 1));
  const changed = p.people.filter((x) => { const a = p.adjOf(x.personId); return a.head || a.tail; }).length;
  return (
    <div className="space-y-2.5" data-testid="hr-step-half">
      <Notice tone="blue" title="名單選好了，再問一下大家">
        有沒有人要<b>提早放</b>（前一天多請半天）或<b>延後收</b>（收假日多請半天）？沒有就全部「照常」，直接下一步。多請半天＝多扣 0.5 日，兩邊都多請＝多扣 1 日。
      </Notice>
      <div className="flex items-center justify-between text-xs font-bold text-stone-600">
        <span>已調整 {changed} 人</span>
        {changed > 0 && <button type="button" className="tap rounded-lg px-2 text-brand-700 underline" onClick={p.onResetAll}>全部改回照常</button>}
      </div>
      <ul className="space-y-2">
        {p.people.map((person) => {
          const eff = resolveEffectiveProfile(person);
          const spec = RESIDENCE_TIME_SPECS[eff.residenceZone];
          const normal = departTimeFor(eff.residenceZone, resolveDepartIdentity(eff));
          const cancelEarly = summarizePunishments(p.punishmentsOf(person.personId), p.today).remainingCancelEarlyLeaveCount > 0;
          const a = p.adjOf(person.personId);
          const total = Math.round((p.range.nonRegularDays + (a.head ? 0.5 : 0) + (a.tail ? 0.5 : 0)) * 2) / 2;
          const rows: [string, keyof HalfAdj, [boolean, string, string, boolean][]][] = [
            ['放假', 'head', [[false, '照常', cancelEarly ? `${md(p.range.startDate)} 08:00 放` : `${departDay} ${normal} 放`, false],
              [true, '多請半天', cancelEarly ? '取消提早假中不能' : `${departDay} ${headHalfDepartTime(normal)} 放`, cancelEarly]]],
            ['收假', 'tail', [[false, '照常', `${returnDay} ${spec.returnTime} 收`, false], [true, '多請半天', `${returnDay} ${spec.tailHalfDayReturnTime} 收`, false]]],
          ];
          return (
            <li key={person.personId} className={`rounded-2xl p-2.5 ring-1 ${a.head || a.tail ? 'bg-amber-50 ring-amber-300' : 'bg-white ring-stone-200'}`} data-testid={`hr-half-${person.personId}`}>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-sm font-black text-stone-900">{p.nameOf(person)}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-black ${a.head || a.tail ? 'bg-amber-200 text-amber-950' : 'bg-stone-100 text-stone-700'}`}>
                  這次扣 {total} 日{a.head || a.tail ? `（多請 ${(a.head ? 0.5 : 0) + (a.tail ? 0.5 : 0)} 日）` : ''}
                </span>
              </div>
              {rows.map(([name, key, opts]) => (
                <div key={name} className="mt-1 grid grid-cols-[2.5rem_1fr_1fr] items-center gap-1.5 text-xs">
                  <span className="font-bold text-stone-600">{name}</span>
                  {opts.map(([v, label, time, locked]) => (
                    <button key={label} type="button" disabled={locked} aria-pressed={a[key] === v} onClick={() => p.onChange(person.personId, { [key]: v })}
                      className={`min-h-[44px] rounded-xl px-2 py-1 text-left font-black ring-1 disabled:opacity-40 ${a[key] === v ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
                      <span className="block">{label}</span><span className="block text-[11px] font-bold opacity-90">{time}</span>
                    </button>
                  ))}
                </div>
              ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
