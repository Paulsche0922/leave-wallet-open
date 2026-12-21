import type { LeaveRecord, LeaveRequest, WeeklyScheduleEntry, YMD } from '../types/models';
import { isRegularHolidayYmd } from './nationalHolidays';
import { addDaysYmd, daysBetween, isValidYmd } from './taipeiTime';

/**
 * 連長准假權限邊界偵測引擎（SPEC §4.1、§5.2、AGENTS §2.6）：
 * - 串連相鄰例假與續假之「實際連續離營總日數」：
 *   - <= 6.5 日：連長（或開放代理之管理者）直接決行。
 *   - >= 7.0 日：觸發使用者紅燈提醒、假參建營部簽呈檢核、連長兩段式核定鎖（同意轉呈營長批示 ➔ 奉營長批示准假）。
 */
export const COMMANDER_AUTHORITY_MAX_DAYS = 6.5;
export const BATTALION_APPROVAL_MIN_DAYS = 7.0;

interface AwayBlock {
  startDate: YMD;
  endDate: YMD;
  days: number;
  label: string;
}

export interface AuthorityLimitInput {
  personId: string;
  startDate: YMD;
  endDate: YMD;
  requestedDays: number;
  excludeRequestId?: string;
  schedules: readonly WeeklyScheduleEntry[];
  records: readonly LeaveRecord[];
  requests: readonly LeaveRequest[];
}

export interface AuthorityLimitResult {
  continuousAwayDays: number;
  requiresBattalionApproval: boolean;
  mergedStartDate: YMD;
  mergedEndDate: YMD;
  chainedBlocksCount: number;
}

/** 當天出去、當天回營（例：零碎假 07:30～15:30）＝沒有在外過夜，不算連續離營 */
const sameDayBack = (startAt?: string | null, endAt?: string | null) => Boolean(startAt && endAt && startAt.slice(0, 10) === endAt.slice(0, 10));

/** 兩段之間的空檔是否全為例假日（週六日／國定假日）且當天未排留守：是＝人沒回營，仍算連續離營 */
function gapIsRestOnly(from: YMD, to: YMD, stay: ReadonlySet<YMD>): boolean {
  if (daysBetween(from, to) > 6) return false;
  for (let d = addDaysYmd(from, 1); d < to; d = addDaysYmd(d, 1)) {
    if (!isRegularHolidayYmd(d) || stay.has(d)) return false;
  }
  return true;
}

function areBlocksAdjacentOrOverlapping(a: AwayBlock, b: AwayBlock, stay: ReadonlySet<YMD>): boolean {
  // 兩段休假若日期重疊或緊鄰相接（例如週六日例假 01/09~01/10 緊接週一至週五請假 01/11~01/15）即視為連續離營；
  // 中間只隔週末／國定假日（且未排留守）也算續假，例：12/24 請假＋12/25 國定＋12/26~27 週末＋12/28 請假
  if (a.startDate <= b.endDate && b.startDate <= a.endDate) return true;
  if (a.endDate < b.startDate) return gapIsRestOnly(a.endDate, b.startDate, stay);
  return gapIsRestOnly(b.endDate, a.startDate, stay);
}

export function computeAuthorityLimit(input: AuthorityLimitInput): AuthorityLimitResult {
  if (!isValidYmd(input.startDate) || !isValidYmd(input.endDate) || input.requestedDays <= 0) {
    return {
      continuousAwayDays: Math.max(0, input.requestedDays),
      requiresBattalionApproval: input.requestedDays >= BATTALION_APPROVAL_MIN_DAYS,
      mergedStartDate: input.startDate,
      mergedEndDate: input.endDate,
      chainedBlocksCount: 1,
    };
  }

  const candidateBlocks: AwayBlock[] = [];
  const stay = new Set<YMD>();
  for (const s of input.schedules) {
    if (s.personId !== input.personId || s.mode !== 'STAYBEHIND' || s.status === 'REJECTED_BY_HR') continue;
    for (const d of s.staybehindDates ?? []) stay.add(d);
  }
  const coveredScheduleIds = new Set<string>();
  const coveredRequestIds = new Set<string>();

  for (const s of input.schedules) {
    if (s.personId !== input.personId || s.mode !== 'LEAVE' || s.status === 'REJECTED_BY_HR') continue;
    if (!s.leaveStartDate || !s.leaveEndDate || s.scheduledDays <= 0) continue;
    coveredScheduleIds.add(s.id);
    candidateBlocks.push({
      startDate: s.leaveStartDate,
      endDate: s.leaveEndDate,
      days: s.scheduledDays,
      label: `排表(${s.leaveStartDate}~${s.leaveEndDate})`,
    });
  }

  for (const rq of input.requests) {
    if (rq.personId !== input.personId || rq.id === input.excludeRequestId) continue;
    if (rq.status === 'REJECTED_BY_HR' || rq.status === 'CANCELLED') continue;
    if (rq.leaveType === 'NIGHT_PASS' || rq.leaveType === 'NIGHT_STAY' || rq.days <= 0) continue;
    coveredRequestIds.add(rq.id);
    if (sameDayBack(rq.startAt, rq.endAt)) continue;
    candidateBlocks.push({
      startDate: rq.startDate,
      endDate: rq.endDate,
      days: rq.days,
      label: `請假單(${rq.startDate}~${rq.endDate})`,
    });
  }

  for (const r of input.records) {
    if (r.personId !== input.personId || r.status !== 'APPROVED') continue;
    if (r.leaveType === 'NIGHT_PASS' || r.leaveType === 'NIGHT_STAY' || r.days <= 0) continue;
    if (r.sourceScheduleId && coveredScheduleIds.has(r.sourceScheduleId)) continue;
    if (r.sourceRequestId && coveredRequestIds.has(r.sourceRequestId)) continue;
    if (sameDayBack(r.startAt, r.endAt)) continue;
    const sDate = r.startAt.slice(0, 10);
    const eDate = r.endAt.slice(0, 10);
    if (!isValidYmd(sDate) || !isValidYmd(eDate)) continue;
    const span = Math.max(1, Math.ceil(r.days));
    const normEnd = daysBetween(sDate, eDate) >= span ? addDaysYmd(sDate, span - 1) : eDate;
    candidateBlocks.push({
      startDate: sDate,
      endDate: normEnd,
      days: r.days,
      label: `假單(${sDate}~${normEnd})`,
    });
  }

  const selfBlock: AwayBlock = {
    startDate: input.startDate,
    endDate: input.endDate,
    days: input.requestedDays,
    label: '本次申請',
  };

  // BFS 串連所有與本次申請直接或間接相鄰之休假區段
  const cluster: AwayBlock[] = [selfBlock];
  const used = new Array<boolean>(candidateBlocks.length).fill(false);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < candidateBlocks.length; i++) {
      if (used[i]) continue;
      if (cluster.some((c) => areBlocksAdjacentOrOverlapping(c, candidateBlocks[i], stay))) {
        used[i] = true;
        cluster.push(candidateBlocks[i]);
        changed = true;
      }
    }
  }

  let minStart = selfBlock.startDate;
  let maxEnd = selfBlock.endDate;
  let totalDays = 0;
  for (const b of cluster) {
    if (b.startDate < minStart) minStart = b.startDate;
    if (b.endDate > maxEnd) maxEnd = b.endDate;
    totalDays = Math.round((totalDays + b.days) * 2) / 2;
  }
  // 段與段之間被串起來的例假日（不在任何一段日期內）也是人不在營，一併計入
  for (let d = minStart; d <= maxEnd; d = addDaysYmd(d, 1)) {
    if (!cluster.some((b) => b.startDate <= d && d <= b.endDate)) totalDays += 1;
  }

  return {
    continuousAwayDays: totalDays,
    requiresBattalionApproval: totalDays >= BATTALION_APPROVAL_MIN_DAYS,
    mergedStartDate: minStart,
    mergedEndDate: maxEnd,
    chainedBlocksCount: cluster.length,
  };
}
