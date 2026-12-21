import type { Personnel } from '../../types/models';
import { dowLabel } from '../../utils/taipeiTime';
import { getRegularHolidayInfo } from '../../utils/nationalHolidays';
import type { PersonSlotPreview } from '../../utils/unitCalendarEngine';
import { Badge } from '../ui';

const fmt = (d: string) => {
  const info = getRegularHolidayInfo(d);
  const tag = info?.nationalHoliday ? info.nationalHoliday.shortName : `週${dowLabel(d)}`;
  return `${d.slice(5).replace('-', '/')}（${tag}）`;
};

/** 送出前逐人列出：留守日期、抵掉的預假日數、實際新增的補假日數（留守不扣任何假別） */
export default function StaybehindSettlementSummary({
  checkedList, previews,
}: {
  checkedList: readonly Personnel[];
  previews: ReadonlyMap<string, PersonSlotPreview>;
}) {
  if (checkedList.length === 0) return null;
  let sumStay = 0; let sumOffset = 0; let sumCredit = 0; let sumConflict = 0;
  const rows = checkedList.map((p) => {
    const pv = previews.get(p.personId);
    const sb = pv?.staybehind;
    if (!pv || !sb) return null;
    const conf = Boolean(pv.staybehindConfinement);
    const offset = conf ? 0 : sb.totals.advanceOffsetDays;
    const credit = conf ? 0 : sb.totals.compensatoryCreditDays;
    sumStay += sb.newDates.length; sumOffset += offset; sumCredit += credit; sumConflict += sb.conflicts.length;
    const ifAll = sb.totalsIfAllConverted;
    return (
      <li key={p.personId} className="space-y-0.5 py-1.5" data-testid={`stay-summary-${p.personId}`}>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="font-black text-stone-900">{pv.personDisplayName}</span>
          <span className="flex flex-wrap gap-1">
            <Badge tone="stone">留守 {sb.newDates.length} 日</Badge>
            {conf
              ? <Badge tone="red">禁足留守不補假</Badge>
              : (
                <>
                  <Badge tone="amber">抵預假 {offset} 日</Badge>
                  <Badge tone="green">新增補假 {credit} 日</Badge>
                </>
              )}
          </span>
        </div>
        <div className="text-stone-700">留守日期：{sb.newDates.length ? sb.newDates.map(fmt).join('、') : '（無直接排入日期）'}</div>
        {sb.conflicts.length > 0 && (
          <div className="space-y-0.5 rounded-lg bg-red-50 p-1.5 ring-1 ring-red-200" data-testid={`stay-summary-conflict-${p.personId}`}>
            {sb.conflicts.map((c) => (
              <div key={c.date} className="font-bold text-red-800">
                ⚠️ 排休與留守衝突：{pv.personDisplayName}・{fmt(c.date)}・原 {c.label}
              </div>
            ))}
            <div className="text-[11px] text-red-700">
              待連長審核時逐筆決定「保留休假」或「改為留守」；核定前原排休與存摺都不變。
              {!conf && `若全部改為留守，合計抵預假 ${ifAll.advanceOffsetDays} 日、新增補假 ${ifAll.compensatoryCreditDays} 日。`}
            </div>
          </div>
        )}
        {sb.byYear.some((y) => y.advanceOutstandingBefore > 0) && !conf && (
          <div className="text-[11px] text-stone-500">
            {sb.byYear.map((y) => `${y.year} 年送出前尚欠預假 ${y.advanceOutstandingBefore} 日`).join('；')}
          </div>
        )}
      </li>
    );
  });
  return (
    <div className="space-y-1.5 rounded-xl bg-stone-50 p-3 text-xs ring-1 ring-stone-300" data-testid="staybehind-settlement-summary">
      <div className="font-black text-stone-900">
        送出前確認（共 {checkedList.length} 人・留守 {sumStay} 日・抵預假 {sumOffset} 日・新增補假 {sumCredit} 日{sumConflict > 0 ? `・排休衝突 ${sumConflict} 筆待連長決定` : ''}）
      </div>
      <div className="text-[11px] text-stone-600">
        只排框選範圍內的週六、週日與國定假日，平日不改；留守不扣假，每留守 1 日產生 1 日補假，先抵尚欠預假，剩下才加進補假。連長核定後入帳，同一天只入帳一次。
      </div>
      <ul className="max-h-72 divide-y divide-stone-200 overflow-y-auto rounded-lg bg-white px-2 ring-1 ring-stone-200">{rows}</ul>
    </div>
  );
}
