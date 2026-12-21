import { CalendarSearch } from 'lucide-react';
import { dowLabel } from '../../utils/taipeiTime';
import type { RangeDayCalc } from '../../utils/unitCalendarEngine';
import { Badge, Field, Input } from '../ui';

export interface HrBatchDateStepProps {
  range: RangeDayCalc | null;
  shortRangeText: string;
  batchLabel: string;
  onBatchLabel: (v: string) => void;
  onReset: () => void;
}

/** 步驟 ①：在月曆框選起訖日，系統自動算天數並把週末／國定假日列為例假 */
export default function HrBatchDateStep({
  range, shortRangeText, batchLabel, onBatchLabel, onReset,
}: HrBatchDateStepProps) {
  return (
    <div className="rounded-xl bg-brand-50/70 p-3 text-xs ring-1 ring-brand-200" data-testid="hr-step-1-dates">
      {!range ? (
        <div className="mt-1.5 flex items-start gap-2 text-stone-700">
          <CalendarSearch size={16} className="mt-0.5 shrink-0 text-brand-700" />
          <span>請在上方月曆點選起日與迄日（例如點 <code>12/12</code> 再點 <code>12/14</code>），系統會自動計算天數、自動標列國定假日為例假，接著勾選這一梯人員存成區塊。</span>
        </div>
      ) : (
        <div className="mt-1.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-black text-brand-950" data-testid="hr-auto-range-summary">
              已框選：{shortRangeText}｜<b>{range.scheduledDays} 日</b>（例假 {range.regularHolidayDays} 日免扣額度・非例假 {range.nonRegularDays} 日排表不先扣假）
            </span>
            <button type="button" className="font-bold text-brand-700 underline" onClick={onReset}>
              重選日期
            </button>
          </div>

          {range.regularHolidays.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-rose-50 px-2.5 py-1.5 font-bold text-rose-900 ring-1 ring-rose-200" data-testid="hr-national-holiday-notice">
              <Badge tone="red">週末／國定假日自動列為例假</Badge>
              <span>
                {range.regularHolidays.map((h) => (
                  h.nationalHoliday
                    ? `${h.date.slice(5).replace('-', '/')} ${h.nationalHoliday.name}${h.isWeekend ? '（週末同日僅計 1 日）' : ''}`
                    : `${h.date.slice(5).replace('-', '/')} 週${dowLabel(h.date)}例假`
                )).join('、')} ➔ 共 {range.regularHolidayDays} 日自動計入例假，不扣慰假／補假等額度
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Field label="區塊／梯次名稱（自動編號，可自訂）">
              <Input
                aria-label="區塊名稱"
                value={batchLabel}
                onChange={(e) => onBatchLabel(e.target.value)}
                placeholder="例：區塊一、區塊二"
              />
            </Field>
            <p className="self-end text-[11px] font-semibold text-stone-500">只排放假的日子就好；誰要提早放或延後收，選完人後第 ③ 步再問。</p>
          </div>
        </div>
      )}
    </div>
  );
}
