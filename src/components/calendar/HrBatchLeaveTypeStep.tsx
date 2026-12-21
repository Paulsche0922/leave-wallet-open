import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import type { Personnel } from '../../types/models';
import {
  BATCH_LEAVE_CHOICES, type BatchLeaveChoice, type BatchPersonPlan, type PersonBatchChoice,
} from '../../utils/batchProxyFillEngine';
import type { RangeDayCalc } from '../../utils/unitCalendarEngine';
import { Badge, Field, Input, Select } from '../ui';

export interface HrBatchLeaveTypeStepProps {
  range: RangeDayCalc;
  checkedList: readonly Personnel[];
  nameOf: (p: Personnel) => string;
  defaultPick: PersonBatchChoice;
  onDefaultPick: (p: PersonBatchChoice) => void;
  overrides: ReadonlyMap<string, PersonBatchChoice>;
  onOverride: (personId: string, pick: PersonBatchChoice | null) => void;
  plans: ReadonlyMap<string, BatchPersonPlan>;
  issues: readonly string[];
}

const labelOf = (c: BatchLeaveChoice) => BATCH_LEAVE_CHOICES.find((x) => x.value === c)?.label ?? c;

/**
 * 步驟 ③：同批先套同一假別（只用在非例假天數；週末／國定假日一律例假不扣），需要時展開逐人改假別。
 * 額度不足、預假缺事由、退伍欠假鎖預假等問題逐人列出，未修正前不能存檔，也不會默默略過。
 */
export default function HrBatchLeaveTypeStep({
  range, checkedList, nameOf, defaultPick, onDefaultPick, overrides, onOverride, plans, issues,
}: HrBatchLeaveTypeStepProps) {
  const [open, setOpen] = useState(false);
  if (range.nonRegularDays <= 0) {
    return (
      <div className="rounded-xl bg-emerald-50 p-2.5 text-xs font-bold text-emerald-900 ring-1 ring-emerald-200" data-testid="batch-leave-type-step">
        本批 {range.scheduledDays} 日全為週末／國定假日例假，不需選假別、不扣任何假。
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-xl bg-white p-2.5 text-xs ring-1 ring-stone-200" data-testid="batch-leave-type-step">
      <div className="font-black text-stone-900">
        非例假 {range.nonRegularDays} 日要用哪種假？（例假 {range.regularHolidayDays} 日照例假不扣）
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Field label="整批套用假別">
          <Select
            aria-label="整批假別"
            value={defaultPick.choice}
            onChange={(e) => onDefaultPick({ ...defaultPick, choice: e.target.value as BatchLeaveChoice })}
          >
            {BATCH_LEAVE_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
        <Field label={defaultPick.choice === 'ADVANCE' ? '預假事由（必填）' : '事由（選填）'}>
          <Input aria-label="整批事由" value={defaultPick.reason} onChange={(e) => onDefaultPick({ ...defaultPick, reason: e.target.value })} placeholder="例：家中有事" />
        </Field>
      </div>

      <button
        type="button"
        data-testid="batch-per-person-toggle"
        className="flex min-h-[44px] w-full items-center justify-between rounded-lg bg-stone-50 px-3 font-bold text-stone-800 ring-1 ring-stone-200"
        onClick={() => setOpen((v) => !v)}
      >
        <span>個別調整（已改 {overrides.size} 人・共 {checkedList.length} 人）</span>
        {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
      </button>
      {open && (
        <ul className="max-h-80 divide-y divide-stone-100 overflow-y-auto rounded-lg ring-1 ring-stone-200" data-testid="batch-per-person-list">
          {checkedList.map((p) => {
            const ov = overrides.get(p.personId);
            const pick = ov ?? defaultPick;
            const plan = plans.get(p.personId);
            return (
              <li key={p.personId} className={`space-y-1 p-2 ${plan?.issues.length ? 'bg-red-50/70' : ''}`}>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-bold text-stone-900">{nameOf(p)}</span>
                  {ov ? <Badge tone="amber">個別：{labelOf(ov.choice)}</Badge> : <Badge>同整批：{labelOf(defaultPick.choice)}</Badge>}
                </div>
                <div className="flex gap-1.5">
                  <Select
                    aria-label={`${nameOf(p)} 假別`}
                    className="flex-1"
                    value={ov ? ov.choice : ''}
                    onChange={(e) => onOverride(p.personId, e.target.value ? { choice: e.target.value as BatchLeaveChoice, reason: pick.reason } : null)}
                  >
                    <option value="">同整批（{labelOf(defaultPick.choice)}）</option>
                    {BATCH_LEAVE_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </Select>
                  {ov && (
                    <Input
                      aria-label={`${nameOf(p)} 事由`}
                      className="flex-1"
                      value={ov.reason}
                      onChange={(e) => onOverride(p.personId, { ...ov, reason: e.target.value })}
                      placeholder={ov.choice === 'ADVANCE' ? '預假事由（必填）' : '事由（選填）'}
                    />
                  )}
                </div>
                {plan?.issues.map((t) => <div key={t} className="font-bold text-red-700">{t}</div>)}
              </li>
            );
          })}
        </ul>
      )}

      {issues.length > 0 && (
        <div className="space-y-1 rounded-lg bg-red-50 p-2 font-bold text-red-800 ring-1 ring-red-300" data-testid="batch-issues">
          <div className="flex items-center gap-1"><AlertTriangle size={14} />有 {issues.length} 項需先修正（可改整批假別或展開個別調整、或取消勾選該員）：</div>
          {issues.map((t) => <div key={t}>・{t}</div>)}
        </div>
      )}
    </div>
  );
}
