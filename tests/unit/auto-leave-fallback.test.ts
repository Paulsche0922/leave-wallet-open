import { describe, expect, it } from 'vitest';
import { planAutoFallback } from '../../src/utils/autoLeaveFallbackEngine';
import type { LeaveType } from '../../src/types/models';

const rem = (m: Partial<Record<LeaveType, number>>) => (t: LeaveType) => m[t] ?? 0;
const base = { advanceLocked: false, confinementApplied: false, profileApproved: true };
const pick = (p: ReturnType<typeof planAutoFallback>) => p.allocations.map((a) => `${a.leaveType}:${a.days}`);

describe('未回報假別自動登記：慰 ➔ 補 ➔ 榮 ➔ 預假', () => {
  it('慰假夠就全用慰假', () => {
    expect(pick(planAutoFallback({ ...base, nonRegularDays: 3, remainingOf: rem({ COMFORT: 5, COMPENSATORY: 2 }) }))).toEqual(['COMFORT:3']);
  });
  it('依序用完慰、補、榮，不足才轉預假', () => {
    const p = planAutoFallback({ ...base, nonRegularDays: 5, remainingOf: rem({ COMFORT: 1.5, COMPENSATORY: 1, HONOR: 0.5 }) });
    expect(pick(p)).toEqual(['COMFORT:1.5', 'COMPENSATORY:1', 'HONOR:0.5', 'ADVANCE:2']);
    expect(p.allocations.find((a) => a.leaveType === 'ADVANCE')!.reason.length).toBeGreaterThanOrEqual(2);
  });
  it('扣掉其他待審排表佔用的額度', () => {
    const p = planAutoFallback({ ...base, nonRegularDays: 2, remainingOf: rem({ COMFORT: 2 }), heldOf: (t) => (t === 'COMFORT' ? 1.5 : 0) });
    expect(pick(p)).toEqual(['COMFORT:0.5', 'ADVANCE:1.5']);
  });
  it('基本資料未核定：存款視為 0，全部轉預假', () => {
    expect(pick(planAutoFallback({ ...base, profileApproved: false, nonRegularDays: 2, remainingOf: rem({ COMFORT: 9 }) }))).toEqual(['ADVANCE:2']);
  });
  it('退伍欠假鎖預假且存款不足：不自動登記，交人工', () => {
    const p = planAutoFallback({ ...base, advanceLocked: true, nonRegularDays: 3, remainingOf: rem({ COMFORT: 1 }) });
    expect(p.allocations).toEqual([]);
    expect(p.issues[0]).toContain('人工');
  });
  it('禁足期間不自動登記', () => {
    expect(planAutoFallback({ ...base, confinementApplied: true, nonRegularDays: 2, remainingOf: rem({ COMFORT: 9 }) }).issues.length).toBe(1);
  });
});

