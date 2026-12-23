import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { OffsetDeductionLeaveType } from '../../types/models';
import type { ValidatedLeaveDraft } from '../../utils/leaveValidationEngine';
import { formatShortIso } from '../../utils/taipeiTime';
import { Field, Input, Notice, Select } from '../ui';

const OFFSET_TYPES: OffsetDeductionLeaveType[] = ['COMPENSATORY', 'COMFORT', 'HONOR', 'ADVANCE'];

export interface LeaveRequestPreviewBoxProps {
  showCancelOffsetBox: boolean;
  remainingCancelCount: number;
  offsetEnabled: boolean;
  onOffsetEnabledChange: (v: boolean) => void;
  offsetType: OffsetDeductionLeaveType;
  onOffsetTypeChange: (v: OffsetDeductionLeaveType) => void;
  offsetReason: string;
  onOffsetReasonChange: (v: string) => void;
  lockAdvanceLeave: boolean;
  draft: ValidatedLeaveDraft;
}

export default function LeaveRequestPreviewBox({
  showCancelOffsetBox, remainingCancelCount,
  offsetEnabled, onOffsetEnabledChange, offsetType, onOffsetTypeChange,
  offsetReason, onOffsetReasonChange, lockAdvanceLeave, draft,
}: LeaveRequestPreviewBoxProps) {
  return (
    <>
      {showCancelOffsetBox && (
        <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-xs ring-1 ring-amber-300" data-testid="punishment-offset-box">
          <label className="flex items-center gap-2 font-bold text-amber-950">
            <input
              type="checkbox"
              checked={offsetEnabled}
              onChange={(e) => onOffsetEnabledChange(e.target.checked)}
            />
            {`🟠 受取消提早假管制（剩 ${remainingCancelCount} 次）：固定扣 0.5 日恢復原居住地提早假`}
          </label>
          {offsetEnabled && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label="扣抵 0.5 日假別（補／慰／榮譽假免事由）">
                <Select aria-label="處罰扣抵假別" value={offsetType} onChange={(e) => onOffsetTypeChange(e.target.value as OffsetDeductionLeaveType)}>
                  {OFFSET_TYPES.map((k) => (
                    <option key={k} value={k} disabled={k === 'ADVANCE' && lockAdvanceLeave}>
                      {LEAVE_TYPES[k].label}（固定扣 0.5 日）
                    </option>
                  ))}
                </Select>
              </Field>
              {offsetType === 'ADVANCE' && (
                <Field label="動用預假扣抵事由（必填）">
                  <Input aria-label="預假扣抵事由" value={offsetReason} onChange={(e) => onOffsetReasonChange(e.target.value)} placeholder="動用預假恢復提早假必填事由" />
                </Field>
              )}
            </div>
          )}
        </div>
      )}

      {draft.startAt && draft.endAt && (
        <div className="rounded-xl bg-brand-50 p-3 text-xs text-stone-800 ring-1 ring-brand-200" data-testid="request-clock-preview">
          <div className="font-bold text-brand-900">
            預覽離收假時段：{formatShortIso(draft.startAt)} 放 ～ {formatShortIso(draft.endAt)} 收
          </div>
          <div className="mt-0.5 text-stone-600">
            {draft.fractionalHours > 0 && draft.days > 0
              ? `本次扣 ${draft.days} 日＋${draft.fractionalHours} 小時（8 小時算 1 日，多的 ${draft.fractionalHours} 小時進零碎池，月底滿 4.0h 進位扣 0.5 日）`
              : draft.fractionalHours > 0
              ? `本次計入零碎假時池 ${draft.fractionalHours} 小時（當次 0 日，月底滿 4.0h 進位扣 0.5 日）`
              : `核計日數：${draft.days} 日｜連續離營總計：${draft.continuousAwayDays} 日（${draft.requiresBattalionApproval ? '≥ 7.0 日呈營長批示兩段鎖' : '≤ 6.5 日連長權責決行'}）`}
          </div>
        </div>
      )}

      {draft.warnings.map((w) => <Notice key={w} tone={w.startsWith('🔴') ? 'red' : 'amber'}>{w}</Notice>)}
      {draft.errors.length > 0 && (
        <Notice tone="red" title="防呆檢核尚未通過">
          <ul className="list-disc pl-4 text-xs">
            {draft.errors.map((er) => <li key={er}>{er}</li>)}
          </ul>
        </Notice>
      )}
    </>
  );
}
