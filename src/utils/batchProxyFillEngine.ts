import { LEAVE_TYPES } from '../constants/leaveTypes';
import type { LeaveAllocation, LeaveType, WeeklyScheduleEntry, YMD } from '../types/models';

/**
 * 假參「批次代填」引擎（純函式）：
 * - 同一批（同日期區間）先套用同一假別給所有人，必要時逐人改假別；週末／國定假日一律算例假，不扣任何假別。
 * - 非例假天數才需要假別：檢查每人可用額度（扣掉其他尚未核定的草稿／待審已佔用額度）、預假必填事由、退伍欠假鎖預假。
 * - 有問題時逐人逐日說明，不默默略過、不覆蓋既有排假；代填結果只是草稿／送審，核定權仍在連長。
 */

/** 批次可套用之假別；MEMBER_REPORT＝不代填，由本人日後回報假別 */
export type BatchLeaveChoice = 'MEMBER_REPORT' | 'COMFORT' | 'COMPENSATORY' | 'HONOR' | 'ADVANCE';

export const BATCH_LEAVE_CHOICES: readonly { value: BatchLeaveChoice; label: string }[] = [
  { value: 'MEMBER_REPORT', label: '不代填（本人回報）' },
  { value: 'COMPENSATORY', label: '補假' },
  { value: 'COMFORT', label: '慰假' },
  { value: 'HONOR', label: '榮譽假' },
  { value: 'ADVANCE', label: '預假（必填事由）' },
];

export const PENDING_SCHEDULE_STATUSES = ['DRAFT', 'AWAITING_REPORT', 'PENDING_HR', 'PENDING_COMMANDER'] as const;

export interface PersonBatchChoice {
  choice: BatchLeaveChoice;
  reason: string;
}

export interface BatchPersonContext {
  personId: string;
  name: string;
  /** 該假別目前存摺剩餘（已核定口徑）；預假不適用 */
  remainingOf: (t: LeaveType) => number | null;
  /** 退伍前欠假：鎖死預假 */
  advanceLocked: boolean;
}

export interface BatchPersonPlan {
  personId: string;
  allocations: LeaveAllocation[];
  issues: string[];
  choice: BatchLeaveChoice;
}

const md = (d: YMD) => d.slice(5).replace('-', '/');

/** 其他尚未核定之排表（草稿／待審）已代填佔用之某假別日數，避免同一額度被兩批重複使用 */
export function pendingAllocatedDays(
  schedules: readonly WeeklyScheduleEntry[],
  personId: string,
  leaveType: LeaveType,
  excludeIds: ReadonlySet<string> = new Set(),
): number {
  let sum = 0;
  for (const s of schedules) {
    if (s.personId !== personId || excludeIds.has(s.id)) continue;
    if (!(PENDING_SCHEDULE_STATUSES as readonly string[]).includes(s.status)) continue;
    for (const a of s.allocations ?? []) if (a.leaveType === leaveType) sum += a.days;
  }
  return sum;
}

/** 依本批非例假天數，產生單人之代填假別配置與問題清單 */
export function planPersonBatchAllocation(opts: {
  ctx: BatchPersonContext;
  pick: PersonBatchChoice;
  nonRegularDays: number;
  startDate: YMD;
  endDate: YMD;
  schedules: readonly WeeklyScheduleEntry[];
}): BatchPersonPlan {
  const { ctx, pick, nonRegularDays, startDate, endDate } = opts;
  const base = { personId: ctx.personId, choice: pick.choice };
  if (nonRegularDays <= 0 || pick.choice === 'MEMBER_REPORT') return { ...base, allocations: [], issues: [] };

  const type = pick.choice as LeaveType;
  const label = LEAVE_TYPES[type].label;
  const span = `${md(startDate)}～${md(endDate)} 非例假 ${nonRegularDays} 日`;
  const issues: string[] = [];
  const reason = pick.reason.trim();

  if (type === 'ADVANCE') {
    if (ctx.advanceLocked) issues.push(`${ctx.name}：即將退伍且欠假，預假已鎖定（${span}），請改其他假別`);
    if (reason.length < 2) issues.push(`${ctx.name}：動用預假須填事由（${span}）`);
  } else {
    const remaining = ctx.remainingOf(type) ?? 0;
    const held = pendingAllocatedDays(opts.schedules, ctx.personId, type);
    const usable = Math.floor(Math.max(0, remaining - held) * 2) / 2;
    if (usable < nonRegularDays) {
      // 額度不夠：不夠的日數自動改記預假（欠部隊）；退伍欠假鎖預假時才擋
      if (ctx.advanceLocked) {
        issues.push(`${ctx.name}：${label}不足，剩 ${remaining} 日${held ? `（其中 ${held} 日已被其他待審排表佔用）` : ''}，本批需 ${nonRegularDays} 日（${span}）；預假已鎖，請改其他假別`);
      } else {
        const over = Math.round((nonRegularDays - usable) * 2) / 2;
        return {
          ...base, issues,
          allocations: [
            ...(usable > 0 ? [{ leaveType: type, days: usable, reason: reason || '假參批次代填' }] : []),
            { leaveType: 'ADVANCE' as const, days: over, reason: `${label}額度不足，自動改記預假` },
          ],
        };
      }
    }
  }
  return {
    ...base,
    allocations: [{ leaveType: type, days: nonRegularDays, reason: type === 'ADVANCE' ? reason : (reason || '假參批次代填') }],
    issues,
  };
}

/** 依批次預設假別＋個別調整，產出整批每人計畫與全部問題（以人為單位逐條列出） */
export function planBatch(opts: {
  people: readonly BatchPersonContext[];
  defaultPick: PersonBatchChoice;
  overrides: ReadonlyMap<string, PersonBatchChoice>;
  nonRegularDays: number;
  /** 每人另外多請半天（放假／收假）後的非例假日數；沒給就用 nonRegularDays */
  nonRegularDaysOf?: (personId: string) => number;
  startDate: YMD;
  endDate: YMD;
  schedules: readonly WeeklyScheduleEntry[];
}): { plans: Map<string, BatchPersonPlan>; issues: string[] } {
  const plans = new Map<string, BatchPersonPlan>();
  const issues: string[] = [];
  for (const ctx of opts.people) {
    const pick = opts.overrides.get(ctx.personId) ?? opts.defaultPick;
    const plan = planPersonBatchAllocation({ ctx, pick, nonRegularDays: opts.nonRegularDaysOf?.(ctx.personId) ?? opts.nonRegularDays, startDate: opts.startDate, endDate: opts.endDate, schedules: opts.schedules });
    plans.set(ctx.personId, plan);
    issues.push(...plan.issues);
  }
  return { plans, issues };
}

/** 一批（區塊）之假別彙總：各假別人數／日數、待本人回報人數、代填人數 */
export function summarizeBatchAllocations(entries: readonly WeeklyScheduleEntry[]): {
  people: number;
  byType: { leaveType: LeaveType; label: string; people: number; days: number }[];
  memberReportCount: number;
  proxyCount: number;
} {
  const m = new Map<LeaveType, { people: number; days: number }>();
  let memberReportCount = 0;
  let proxyCount = 0;
  for (const e of entries) {
    if (e.proxyFilledByUid) proxyCount++;
    if (e.nonRegularDays > 0 && (e.allocations ?? []).length === 0) memberReportCount++;
    for (const a of e.allocations ?? []) {
      const cur = m.get(a.leaveType) ?? { people: 0, days: 0 };
      cur.people++; cur.days += a.days;
      m.set(a.leaveType, cur);
    }
  }
  return {
    people: new Set(entries.map((e) => e.personId)).size,
    byType: [...m.entries()].map(([leaveType, v]) => ({ leaveType, label: LEAVE_TYPES[leaveType].label, ...v })),
    memberReportCount,
    proxyCount,
  };
}

export function formatBatchTypeSummary(s: ReturnType<typeof summarizeBatchAllocations>): string {
  const parts = s.byType.map((t) => `${t.label} ${t.people} 人／${t.days} 日`);
  if (s.memberReportCount) parts.push(`待本人回報 ${s.memberReportCount} 人`);
  return parts.length ? parts.join('・') : '全為例假（不扣假）';
}

/** 依排假批次（區塊標籤＋日期）分組，供「複製上一批」「上次名單」與連長彙總核定 */
export interface ScheduleBatchGroup {
  key: string;
  batchLabel: string;
  startDate: YMD;
  endDate: YMD;
  scheduledDays: number;
  nonRegularDays: number;
  entries: WeeklyScheduleEntry[];
  /** 本批多數人採用之假別（無代填時為 MEMBER_REPORT） */
  dominantChoice: BatchLeaveChoice;
}

export function batchKeyOf(e: WeeklyScheduleEntry): string {
  return `${(e.batchLabel ?? '').trim() || '未命名'}__${e.leaveStartDate ?? ''}__${e.leaveEndDate ?? ''}__${e.mode}`;
}

export function groupScheduleBatches(entries: readonly WeeklyScheduleEntry[]): ScheduleBatchGroup[] {
  const map = new Map<string, WeeklyScheduleEntry[]>();
  for (const e of entries) {
    const k = batchKeyOf(e);
    map.set(k, [...(map.get(k) ?? []), e]);
  }
  return [...map.entries()].map(([key, list]) => {
    const f = list[0];
    const counts = new Map<BatchLeaveChoice, number>();
    for (const e of list) {
      const c = (e.allocations?.[0]?.leaveType ?? 'MEMBER_REPORT') as BatchLeaveChoice;
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    const dominantChoice = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'MEMBER_REPORT';
    return {
      key, batchLabel: (f.batchLabel ?? '').trim() || '未命名', startDate: f.leaveStartDate ?? f.weekStart,
      endDate: f.leaveEndDate ?? f.weekStart, scheduledDays: f.scheduledDays, nonRegularDays: f.nonRegularDays,
      entries: list, dominantChoice,
    };
  }).sort((a, b) => b.startDate.localeCompare(a.startDate) || a.batchLabel.localeCompare(b.batchLabel, 'zh-Hant'));
}

/** 假參最近排過之批次（排休、非留守），新到舊，供「上次名單」「複製上一批」 */
export function recentLeaveBatches(schedules: readonly WeeklyScheduleEntry[], limit = 5): ScheduleBatchGroup[] {
  const leave = schedules.filter((s) => s.mode === 'LEAVE' && s.id.startsWith('CAL_') && s.leaveStartDate);
  return groupScheduleBatches(leave).slice(0, limit);
}
