import { describe, expect, it } from 'vitest';
import {
  formatBatchTypeSummary, groupScheduleBatches, pendingAllocatedDays, planBatch, recentLeaveBatches,
  summarizeBatchAllocations, type BatchPersonContext,
} from '../../src/utils/batchProxyFillEngine';
import type { LeaveType, WeeklyScheduleEntry } from '../../src/types/models';
import { can } from '../../src/utils/rbacGuard';

const ctx = (id: string, rem: Partial<Record<LeaveType, number>>, advanceLocked = false): BatchPersonContext => ({
  personId: id, name: `人員${id}`, remainingOf: (t) => rem[t] ?? 0, advanceLocked,
});

const entry = (id: string, personId: string, over: Partial<WeeklyScheduleEntry> = {}): WeeklyScheduleEntry => ({
  id, weekStart: '2027-01-04', year: 2027, personId, personDisplayName: `人員${personId}`, department: '一排', rankTier: 'ENLISTED',
  mode: 'LEAVE', batchLabel: '區塊一', leaveStartDate: '2027-01-07', leaveEndDate: '2027-01-10', scheduledDays: 4,
  regularHolidayDays: 2, nonRegularDays: 2, staybehindDays: 0, staybehindReason: '', confinementApplied: false,
  cancelEarlyLeaveApplied: false, restoreEarlyLeave: null, allocations: [], startAt: null, endAt: null, dutyDeputyId: null,
  taskNote: '', status: 'DRAFT', rejectionReason: null, reviewedByHrUid: null, approvedByUid: null, approvalMode: null,
  isCommanderDirectOverride: false, revision: 1, ...over,
} as WeeklyScheduleEntry);

const base = { startDate: '2027-01-07', endDate: '2027-01-10', nonRegularDays: 2 };

describe('批次代填：同批套假別、個別調整、逐人逐日指出問題', () => {
  it('整批套補假：額度足者配置非例假 2 日；不足者不夠的自動改記預假；預假被退伍鎖住才擋（含日期與剩餘）', () => {
    const r = planBatch({
      ...base, schedules: [], overrides: new Map(), defaultPick: { choice: 'COMPENSATORY', reason: '' },
      people: [ctx('a', { COMPENSATORY: 3 }), ctx('b', { COMPENSATORY: 1 }), ctx('c', { COMPENSATORY: 1 }, true)],
      nonRegularDaysOf: (pid) => (pid === 'a' ? 2.5 : 2),
    });
    expect(r.plans.get('a')!.allocations).toEqual([{ leaveType: 'COMPENSATORY', days: 2.5, reason: '假參批次代填' }]);
    expect(r.plans.get('b')!.allocations).toEqual([
      { leaveType: 'COMPENSATORY', days: 1, reason: '假參批次代填' }, { leaveType: 'ADVANCE', days: 1, reason: '補假額度不足，自動改記預假' },
    ]);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toContain('人員c');
    expect(r.issues[0]).toContain('補假不足，剩 1 日');
    expect(r.issues[0]).toContain('01/07～01/10 非例假 2 日');
  });

  it('其他待審草稿已佔用之額度要扣掉，避免同一額度被兩批重複使用', () => {
    const held = entry('CAL_x', 'a', { status: 'PENDING_COMMANDER', allocations: [{ leaveType: 'COMPENSATORY', days: 2, reason: '' }] });
    expect(pendingAllocatedDays([held], 'a', 'COMPENSATORY')).toBe(2);
    const r = planBatch({ ...base, schedules: [held], overrides: new Map(), defaultPick: { choice: 'COMPENSATORY', reason: '' }, people: [ctx('a', { COMPENSATORY: 3 }, true)] });
    expect(r.issues[0]).toContain('其中 2 日已被其他待審排表佔用');
    // 已核定者不算佔用（已扣在存摺剩餘內）
    const done = { ...held, status: 'APPROVED' as const };
    expect(pendingAllocatedDays([done], 'a', 'COMPENSATORY')).toBe(0);
  });

  it('個別調整：某人改慰假；預假須事由；退伍欠假者鎖預假', () => {
    const r = planBatch({
      ...base, schedules: [], defaultPick: { choice: 'COMPENSATORY', reason: '' },
      overrides: new Map([
        ['b', { choice: 'COMFORT', reason: '' }],
        ['c', { choice: 'ADVANCE', reason: '' }],
        ['d', { choice: 'ADVANCE', reason: '家中有事' }],
      ]),
      people: [ctx('a', { COMPENSATORY: 2 }), ctx('b', { COMFORT: 5 }), ctx('c', {}), ctx('d', {}, true)],
    });
    expect(r.plans.get('b')!.allocations[0].leaveType).toBe('COMFORT');
    expect(r.plans.get('c')!.issues.join()).toContain('動用預假須填事由');
    expect(r.plans.get('d')!.issues.join()).toContain('預假已鎖定');
    expect(r.issues).toHaveLength(2);
  });

  it('不代填（本人回報）或全為例假：不配置假別、不檢查額度', () => {
    const r1 = planBatch({ ...base, schedules: [], overrides: new Map(), defaultPick: { choice: 'MEMBER_REPORT', reason: '' }, people: [ctx('a', {})] });
    expect(r1.plans.get('a')!.allocations).toEqual([]);
    expect(r1.issues).toEqual([]);
    const r2 = planBatch({ ...base, nonRegularDays: 0, schedules: [], overrides: new Map(), defaultPick: { choice: 'COMPENSATORY', reason: '' }, people: [ctx('a', {})] });
    expect(r2.issues).toEqual([]);
  });

  it('批次彙總：假別人數／日數、待本人回報、代填人數；複製上一批帶出多數假別', () => {
    const es = [
      entry('CAL_1', 'a', { allocations: [{ leaveType: 'COMPENSATORY', days: 2, reason: '' }], proxyFilledByUid: 'u-hr' }),
      entry('CAL_2', 'b', { allocations: [{ leaveType: 'COMPENSATORY', days: 2, reason: '' }], proxyFilledByUid: 'u-hr' }),
      entry('CAL_3', 'c', { allocations: [{ leaveType: 'COMFORT', days: 2, reason: '' }], proxyFilledByUid: 'u-hr' }),
      entry('CAL_4', 'd'),
    ];
    const s = summarizeBatchAllocations(es);
    expect(s.people).toBe(4);
    expect(s.proxyCount).toBe(3);
    expect(s.memberReportCount).toBe(1);
    expect(formatBatchTypeSummary(s)).toBe('補假 2 人／4 日・慰勞假 1 人／2 日・待本人回報 1 人');
    const g = groupScheduleBatches(es);
    expect(g).toHaveLength(1);
    expect(g[0].dominantChoice).toBe('COMPENSATORY');
    const older = entry('CAL_9', 'z', { batchLabel: '區塊零', leaveStartDate: '2026-12-01', leaveEndDate: '2026-12-02' });
    expect(recentLeaveBatches([older, ...es])[0].batchLabel).toBe('區塊一');
  });

  it('權限：只有假參能批次排表代填；假參無核定權，連長才有', () => {
    expect(can(['hr'], 'SCHEDULE_WEEK')).toBe(true);
    expect(can(['hr'], 'FINAL_APPROVE_LEAVE')).toBe(false);
    expect(can(['commander'], 'FINAL_APPROVE_LEAVE')).toBe(true);
    expect(can(['member'], 'SCHEDULE_WEEK')).toBe(false);
  });
});
