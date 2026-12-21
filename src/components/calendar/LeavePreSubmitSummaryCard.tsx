import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { OffsetDeductionLeaveType } from '../../types/models';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import type { DailyPlannedLeaveItem, LeaveBalanceProjection } from '../../utils/segmentedLeaveEngine';
import { formatShortIso } from '../../utils/taipeiTime';
import { RESTORE_EARLY_TYPES } from '../../utils/weeklyScheduleEngine';
import { Badge, Field, Input, Notice, Select } from '../ui';

export interface PreSubmitPreviewModel {
  headerTitle: string;
  rangeStart: string;
  rangeEnd: string;
  overallStartAt: string;
  overallEndAt: string;
  regularHolidayDays: number;
  continuousAwayDays: number;
  requiresBattalionApproval: boolean;
  isHoursMode?: boolean;
  dailyItems: readonly DailyPlannedLeaveItem[];
  balanceSummaries: readonly LeaveBalanceProjection[];
  warnings: readonly string[];
  errors: readonly string[];
}

export interface LeavePreSubmitSummaryCardProps {
  preview: PreSubmitPreviewModel;
  showCancelOffsetBox: boolean;
  remainingCancelCount: number;
  offsetEnabled: boolean;
  onOffsetEnabledChange: (v: boolean) => void;
  offsetType: OffsetDeductionLeaveType;
  onOffsetTypeChange: (v: OffsetDeductionLeaveType) => void;
  offsetReason: string;
  onOffsetReasonChange: (v: string) => void;
  lockAdvanceLeave: boolean;
  /** 慰假、補假、榮譽假還沒用完：不能用預假扣 0.5 日 */
  advanceGated?: boolean;
}

/**
 * 送出前逐日色塊＋文字明細與額度確認卡：
 * - 用色塊＋文字清楚列出每一天的假別（週六、週日與國定假日自動標為「例假・不扣額度」）和日數／時數。
 * - 確認各假別扣抵與預計剩餘額度後呈報假參。
 */
export default function LeavePreSubmitSummaryCard({
  preview, showCancelOffsetBox, remainingCancelCount, offsetEnabled, onOffsetEnabledChange,
  offsetType, onOffsetTypeChange, offsetReason, onOffsetReasonChange, lockAdvanceLeave, advanceGated = false,
}: LeavePreSubmitSummaryCardProps) {
  return (
    <div className="space-y-3" data-testid="leave-pre-submit-summary">
      {showCancelOffsetBox && (
        <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-xs ring-1 ring-amber-200">
          <div className="font-bold text-amber-900">
            🟠 申請人尚有「取消提早假」處罰未執行 {remainingCancelCount} 次（整日假起假預設改首日 08:00）
          </div>
          <label className="flex cursor-pointer items-center gap-2 font-semibold text-stone-800">
            <input type="checkbox" className="h-4 w-4" checked={offsetEnabled} onChange={(e) => onOffsetEnabledChange(e.target.checked)} />
            固定扣 0.5 日恢復原居住地提早假（補／慰／榮譽假免事由；預假必填事由）
          </label>
          {offsetEnabled && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label="扣抵 0.5 日假別">
                <Select aria-label="恢復提早假扣抵假別" value={offsetType} onChange={(e) => onOffsetTypeChange(e.target.value as OffsetDeductionLeaveType)}>
                  {RESTORE_EARLY_TYPES.map((k) => (
                    <option key={k} value={k} disabled={k === 'ADVANCE' && (lockAdvanceLeave || advanceGated)}>
                      {LEAVE_TYPES[k].label}{k === 'ADVANCE' && lockAdvanceLeave ? '（已鎖定）' : k === 'ADVANCE' && advanceGated ? '（先用完慰假、補假、榮譽假）' : ''}
                    </option>
                  ))}
                </Select>
              </Field>
              {offsetType === 'ADVANCE' && (
                <Field label="動用預假事由（必填）">
                  <Input aria-label="恢復提早假事由" value={offsetReason} onChange={(e) => onOffsetReasonChange(e.target.value)} placeholder="填寫動用預假事由" />
                </Field>
              )}
            </div>
          )}
        </div>
      )}

      <div className="space-y-2.5 rounded-xl bg-stone-50 p-3 text-xs ring-1 ring-stone-200" data-testid="leave-request-preview">
        <div className="flex flex-wrap items-center justify-between gap-1 font-black text-stone-900">
          <span>{preview.headerTitle}</span>
          {!preview.isHoursMode && (
            <Badge tone={preview.requiresBattalionApproval ? 'red' : 'green'}>
              {preview.requiresBattalionApproval
                ? `連續離營 ${preview.continuousAwayDays} 日・呈營長兩段鎖`
                : `連續離營 ${preview.continuousAwayDays} 日（≤6.5日連長決行）`}
            </Badge>
          )}
        </div>

        {preview.overallStartAt && preview.overallEndAt && (
          <div className="font-bold text-brand-800">
            離收假鐘點：{formatShortIso(preview.overallStartAt)} 放 ～ {formatShortIso(preview.overallEndAt)} 收
          </div>
        )}

        {/* ① 送出前逐日色塊＋文字明細 */}
        {preview.dailyItems.length > 0 && (
          <div className="space-y-1.5 rounded-lg bg-white p-2.5 ring-1 ring-stone-200" data-testid="leave-daily-breakdown">
            <div className="font-bold text-stone-700">
              ① 逐日假別與日數／時數明細（{preview.rangeStart} ～ {preview.rangeEnd}）：
            </div>
            <div className="space-y-1.5">
              {preview.dailyItems.map((it, idx) => {
                const pal = getLeaveBlockPalette(it.tag);
                const dateText = `${it.date.slice(5).replace('-', '/')}（週${it.dow}${it.holidayName ? `・${it.holidayName}` : ''}）`;
                const regNote = it.regularHolidayKind === 'WEEKEND_AND_NATIONAL_HOLIDAY'
                  ? '週末兼國定假日，僅計 1 日・不扣額度'
                  : it.regularHolidayKind === 'NATIONAL_HOLIDAY' || it.holidayName
                    ? '國定假日自動列計・不扣額度'
                    : '週末例假自動列計・不扣額度';
                const qtyText = it.tag === 'REGULAR'
                  ? `例假 ${it.days} 日（${regNote}）`
                  : it.hours && it.hours > 0
                    ? `${it.leaveLabel} ${it.hours} 小時${it.timeRangeText ? `（${it.timeRangeText}）` : ''}${it.days > 0 ? `｜折算扣 ${it.days} 日` : '｜入零碎假時池'}`
                    : `${it.leaveLabel} ${it.days} 日`;
                return (
                  <div
                    key={`${it.date}-${it.tag}-${idx}`}
                    data-testid={`pre-submit-day-${it.date}`}
                    className={`flex flex-wrap items-center gap-2 rounded-xl px-2.5 py-2 font-bold ring-1 ${pal.blockCls}`}
                  >
                    <span className={`inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[11px] font-black ${pal.swatchCls}`}>
                      {it.tag === 'REGULAR' ? '例假' : it.leaveLabel}
                    </span>
                    <span className="min-w-0 flex-1">
                      {dateText}：{qtyText}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ② 各假別扣抵日數與預計剩餘額度 */}
        {(preview.regularHolidayDays > 0 || preview.balanceSummaries.length > 0) && (
          <div className="space-y-1 rounded-lg bg-white p-2.5 ring-1 ring-stone-200" data-testid="leave-balance-projection">
            <div className="font-bold text-stone-700">② 各假別扣抵與預計剩餘額度：</div>
            <ul className="divide-y divide-stone-100">
              {preview.regularHolidayDays > 0 && (
                <li className="flex flex-wrap items-center justify-between gap-1 py-1.5 text-rose-900">
                  <span className="font-black">例假（週末／國定假日自動列計）</span>
                  <span className="font-bold">共 {preview.regularHolidayDays} 日 ➔ <b>扣 0 日</b>（不扣慰假、補假等額度）</span>
                </li>
              )}
              {preview.balanceSummaries.map((b) => (
                <li key={b.key} className="flex flex-wrap items-center justify-between gap-1 py-1.5">
                  <span className="font-black text-stone-900">{b.leaveLabel}（{b.year} 年）</span>
                  {b.fractionalHoursNote ? (
                    <span className="font-bold text-brand-800">{b.fractionalHoursNote}</span>
                  ) : b.isAdvanceDebt ? (
                    <span className="font-bold text-amber-900">
                      目前欠 {b.currentAvailable ?? 0} 日 ➔ 本次借 <b>{b.deductDays} 日</b> ➔ 預計欠 <b>{b.projectedRemaining} 日</b>
                    </span>
                  ) : b.currentAvailable !== null ? (
                    (b.projectedRemaining ?? 0) < 0 ? (
                      <span className="font-bold text-orange-800">
                        可用 {Math.max(0, b.currentAvailable)} 日 ➔ 扣 <b>{b.deductDays} 日</b> ➔ 剩 0 日，不夠的 <b>{-(b.projectedRemaining ?? 0)} 日改記預假</b>（欠部隊，之後要還）
                      </span>
                    ) : (
                      <span className="font-bold text-brand-800">
                        可用 {b.currentAvailable} 日 ➔ 扣 <b>{b.deductDays} 日</b> ➔ 預計剩 <b>{b.projectedRemaining} 日</b>
                      </span>
                    )
                  ) : (
                    <span className="font-semibold text-stone-700">
                      本次扣／計 <b>{b.deductDays} 日</b>（法定核實給假，無預扣額度上限）
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {preview.warnings.map((w) => <Notice key={w} tone="amber">{w}</Notice>)}
        {preview.errors.map((e) => <Notice key={e} tone="red">{e}</Notice>)}
      </div>
    </div>
  );
}
