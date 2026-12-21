import { useMemo, useState } from 'react';
import type { LeaveType, YMD } from '../types/models';
import { evaluateFragmentBatch, fragmentWeekdays, type FragmentBatchBase, type FragmentBatchEval, type FragmentDayPlan } from '../utils/fragmentBatchEngine';

/**
 * 零碎時數「一天一格」：每天各自的假別、起始鐘點、時數（沒改過的天沿用上方「全部套用」的預設）。
 * 換框選範圍就重來；即時重算每天能不能請、額度不夠時自動改記預假。
 */
export function useFragmentBatch(enabled: boolean, rangeKey: string, startDate: YMD, endDate: YMD, base: FragmentBatchBase,
  defaults: { leaveType: LeaveType; startTimeHm: string; hours: number }): {
  batch: FragmentBatchEval | null;
  plans: ReadonlyMap<YMD, FragmentDayPlan>;
  setDay: (d: YMD | readonly YMD[], patch: Partial<FragmentDayPlan>) => void;
  setFrom: (d: YMD, patch: Partial<FragmentDayPlan>) => void;
} {
  const [over, setOver] = useState<{ key: string; map: ReadonlyMap<YMD, Partial<FragmentDayPlan>> }>({ key: '', map: new Map() });
  const edits = over.key === rangeKey ? over.map : new Map<YMD, Partial<FragmentDayPlan>>();
  const plans = useMemo(() => new Map(fragmentWeekdays(startDate, endDate).map((d) => [d, { ...defaults, ...edits.get(d) } as FragmentDayPlan])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [startDate, endDate, defaults.leaveType, defaults.startTimeHm, defaults.hours, edits]);
  const write = (dates: readonly YMD[], patch: Partial<FragmentDayPlan>) => {
    const next = new Map(edits);
    for (const d of dates) next.set(d, { ...next.get(d), ...patch });
    setOver({ key: rangeKey, map: next });
  };
  const days = [...plans.keys()];
  return {
    batch: enabled ? evaluateFragmentBatch(base, startDate, endDate, plans) : null,
    plans,
    setDay: (d, patch) => write(typeof d === 'string' ? [d] : d, patch),
    setFrom: (d, patch) => write(days.filter((x) => x >= d), patch),
  };
}
