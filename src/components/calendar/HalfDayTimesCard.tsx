import type { ReactNode } from 'react';
import type { YMD } from '../../types/models';
import type { HalfDayAdjust } from '../../utils/dayGridLeaveEngine';
import type { EffectiveProfile } from '../../utils/effectiveProfileResolver';
import { RESIDENCE_TIME_SPECS, departTimeFor, headHalfDepartTime, resolveDepartIdentity } from '../../utils/residenceTimeEngine';
import { addDaysYmd, dowLabel, formatShortIso } from '../../utils/taipeiTime';

const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}（${dowLabel(d)}）`;

/**
 * ③ 放假／收假時間：依居住地與身分別直接寫出時間。
 * - 放假多請半天：16:00、15:00 放改前一日 12:00；其他縣市 12:00 改前一日 08:00。
 * - 收假多請半天：07:30、09:00 收改 12:00；其他縣市 12:00 改 16:00。兩邊都多請＝扣 1 日。
 * - 續假（接在上一筆收假後）只選 1 個平日：可「只續到中午」扣 0.5 日。
 * - 只選例假日（週末）：多請的半天要另外選扣哪種假（halfTypePicker）。
 */
export default function HalfDayTimesCard(p: {
  firstDate: YMD; lastDate: YMD; head: boolean; adjust: HalfDayAdjust; effProfile: EffectiveProfile;
  onChange: (adjust: HalfDayAdjust, head: boolean) => void;
  lastIsSplit: boolean; continuationFrom: string | null; singleWorkDay: boolean; halfTypePicker: ReactNode | null;
}) {
  const spec = RESIDENCE_TIME_SPECS[p.effProfile.residenceZone];
  const normalDepart = departTimeFor(p.effProfile.residenceZone, resolveDepartIdentity(p.effProfile));
  const departDay = md(addDaysYmd(p.firstDate, -1));
  const returnDay = md(addDaysYmd(p.lastDate, 1));
  const contHalf = Boolean(p.continuationFrom) && p.singleWorkDay;
  type Row = [string, string, [HalfDayAdjust | boolean, string, string, boolean][]];
  const rows: Row[] = contHalf
    ? [['收假', 'tail', [[0, '續一整天', `${returnDay} ${spec.returnTime} 收`, false], [-0.5, '只續到中午（扣 0.5 日）', `${md(p.firstDate)} ${spec.tailHalfDayReturnTime} 收`, false]]]]
    : [
        ['放假', 'head', [[false, '照常', `${departDay} ${normalDepart} 放`, false], [true, '多請半天', `${departDay} ${headHalfDepartTime(normalDepart)} 放`, false]]],
        ['收假', 'tail', [[0, '照常', `${returnDay} ${spec.returnTime} 收`, false], [0.5, '多請半天', `${returnDay} ${spec.tailHalfDayReturnTime} 收`, p.lastIsSplit]]],
      ];
  const extra = (p.head ? 0.5 : 0) + (p.adjust > 0 ? 0.5 : 0);
  return (
    <div className="space-y-2 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200" data-testid="half-day-times">
      <div className="text-sm font-black text-stone-800">③ 放假／收假時間（多請半天＝多扣 0.5 日）</div>
      {contHalf && <p className="rounded-lg bg-cyan-50 px-2.5 py-1.5 text-xs font-bold text-cyan-900">🔗 續假：接在 {formatShortIso(p.continuationFrom!)} 收假後直接續休，不用回營。</p>}
      {rows.map(([name, key, opts]) => (
        <div key={name} className="grid grid-cols-[3rem_1fr_1fr] items-center gap-1.5 text-xs">
          <span className="font-bold text-stone-600">{name}</span>
          {opts.map(([v, label, time, locked]) => {
            const on = key === 'head' ? p.head === v : p.adjust === v;
            return (
              <button key={label} type="button" disabled={locked} aria-pressed={on}
                onClick={() => (key === 'head' ? p.onChange(p.adjust, v as boolean) : p.onChange(v as HalfDayAdjust, p.head))}
                className={`min-h-[44px] rounded-xl px-2 py-1 text-left font-black ring-1 disabled:opacity-40 ${on ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
                <span className="block">{label}</span><span className="block text-[11px] font-bold opacity-90">{time}</span>
              </button>
            );
          })}
        </div>
      ))}
      {extra > 0 && <p className="text-xs font-black text-amber-800" data-testid="half-day-extra">多請 {extra} 日（{extra === 1 ? '放假、收假各半天＝1 日' : '半天'}），從選的假別扣</p>}
      {p.halfTypePicker && (
        <div className="rounded-xl bg-white p-2.5 ring-1 ring-amber-200" data-testid="half-type-picker">
          <div className="mb-1.5 text-xs font-black text-stone-800">只選了例假日：多請的半天要扣哪種假？</div>
          {p.halfTypePicker}
        </div>
      )}
      <p className="text-[11px] font-semibold text-stone-500">取消提早假期間不能提早半天放假。最後一天上下午分開選時，不能再多請收假半天。</p>
    </div>
  );
}
