import { isHourlyAway } from './hourlyAway';
import type {
  DutyRoster, ManningRulesConfig, PublicCalendarEntry, PublicRosterEntry,
  RankTier, WeeklyScheduleEntry, YMD,
} from '../types/models';
import { addDaysYmd, daysBetween, isValidYmd } from './taipeiTime';

/**
 * 動態在營留守人數與職務互斥／代理人撞期檢核引擎（AGENTS.md §1 動態人數鐵律）：
 * - 嚴禁寫死任何人數常數；全連官／士／兵應到母數一律依當下 employmentStatus === 'ACTIVE' 動態計算。
 * - 即時計算每日官、士、兵休假與在營留守人數，低於留守底線或發生職務／代理人撞期即發出警示。
 */

export interface DailyTierManning {
  date: YMD;
  totalActive: number;
  onLeaveTotal: number;
  inCampTotal: number;
  byTier: Record<RankTier, { total: number; onLeave: number; inCamp: number }>;
  holidayStaybehindTaggedCount: number;
  alerts: string[];
}

export interface DutyConflictAlert {
  kind: 'DUTY_OFFICER_LEAVE' | 'DUTY_NCO_LEAVE' | 'DEPUTY_ALSO_ON_LEAVE' | 'DEPUTY_OVERLOADED';
  personId: string;
  message: string;
}

export type ScheduleLikeSlot = Pick<
  WeeklyScheduleEntry,
  | 'id' | 'weekStart' | 'personId' | 'personDisplayName' | 'rankTier' | 'mode'
  | 'leaveStartDate' | 'leaveEndDate' | 'startAt' | 'endAt' | 'status'
> & {
  staybehindDates?: YMD[];
  dutyDeputyId?: string | null;
};

/** 判斷某筆排假於特定日曆日 ymd 是否屬於離營休假日 */
export function isPersonOnLeaveOnDate(
  slot: Pick<ScheduleLikeSlot, 'mode' | 'leaveStartDate' | 'leaveEndDate'> & { status?: string; state?: string; startAt?: string | null; endAt?: string | null },
  ymd: YMD,
): boolean {
  if ('status' in slot && slot.status === 'REJECTED_BY_HR') return false;
  if ('state' in slot && slot.state === 'CANCELLED') return false;
  if (slot.mode !== 'LEAVE' || !slot.leaveStartDate || !slot.leaveEndDate) return false;
  if (isHourlyAway(slot)) return false; // 只出去幾小時的人當天仍算在營
  return ymd >= slot.leaveStartDate && ymd <= slot.leaveEndDate;
}

/** 判斷兩個 ISO 時間區間 [aStart, aEnd) 與 [bStart, bEnd) 是否重疊 */
export function intervalsOverlap(
  aStart: string | null | undefined,
  aEnd: string | null | undefined,
  bStart: string | null | undefined,
  bEnd: string | null | undefined,
): boolean {
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  const as = Date.parse(aStart);
  const ae = Date.parse(aEnd);
  const bs = Date.parse(bStart);
  const be = Date.parse(bEnd);
  if ([as, ae, bs, be].some((n) => Number.isNaN(n))) return false;
  return as < be && bs < ae;
}

/**
 * 計算指定日期區間 [rangeStart .. rangeEnd] 每日官、士、兵在營與休假人數及底線警示。
 * 當總現員較少（如測試環境 < 底線人數）時，各級底線自動按該級實際現員數上限夾擠，避免假警報，但一旦低於可行底線即刻提示。
 */
export function computeDailyManningRange(opts: {
  rangeStart: YMD;
  rangeEnd: YMD;
  activeRoster: readonly Pick<PublicRosterEntry, 'personId' | 'rankTier' | 'employmentStatus'>[];
  slots: readonly (ScheduleLikeSlot | PublicCalendarEntry)[];
  rules: ManningRulesConfig;
}): DailyTierManning[] {
  if (!isValidYmd(opts.rangeStart) || !isValidYmd(opts.rangeEnd)) return [];
  const span = daysBetween(opts.rangeStart, opts.rangeEnd);
  if (span < 0) return [];

  const active = opts.activeRoster.filter((p) => p.employmentStatus === 'ACTIVE');
  const tierMap = new Map<string, RankTier>(active.map((p) => [p.personId, p.rankTier]));
  const totalByTier: Record<RankTier, number> = { OFFICER: 0, NCO: 0, ENLISTED: 0 };
  for (const p of active) totalByTier[p.rankTier]++;
  const totalActive = active.length;

  const minTotal = Math.ceil((totalActive * opts.rules.minTotalRatioPercent) / 100);
  const effMinOfficer = Math.min(totalByTier.OFFICER, opts.rules.minOfficer);
  const effMinNco = Math.min(totalByTier.NCO, opts.rules.minNco);
  const effMinEnlisted = Math.min(totalByTier.ENLISTED, opts.rules.minEnlisted);

  const out: DailyTierManning[] = [];
  for (let i = 0; i <= span; i++) {
    const date = addDaysYmd(opts.rangeStart, i);
    const leavePids = new Set<string>();
    const stayTaggedPids = new Set<string>();

    for (const s of opts.slots) {
      if (!tierMap.has(s.personId) || s.mode !== 'STAYBEHIND') continue;
      const sbDates = s.staybehindDates && s.staybehindDates.length > 0
        ? s.staybehindDates
        : [addDaysYmd(s.weekStart, 5), addDaysYmd(s.weekStart, 6)];
      if (sbDates.includes(date)) stayTaggedPids.add(s.personId);
    }
    // 連長核定「改為留守」之假日：以留守為準，不計入當日離營
    for (const s of opts.slots) {
      if (tierMap.has(s.personId) && !stayTaggedPids.has(s.personId) && isPersonOnLeaveOnDate(s, date)) leavePids.add(s.personId);
    }

    const onLeaveByTier: Record<RankTier, number> = { OFFICER: 0, NCO: 0, ENLISTED: 0 };
    for (const pid of leavePids) {
      const t = tierMap.get(pid);
      if (t) onLeaveByTier[t]++;
    }

    const byTier: DailyTierManning['byTier'] = {
      OFFICER: { total: totalByTier.OFFICER, onLeave: onLeaveByTier.OFFICER, inCamp: totalByTier.OFFICER - onLeaveByTier.OFFICER },
      NCO: { total: totalByTier.NCO, onLeave: onLeaveByTier.NCO, inCamp: totalByTier.NCO - onLeaveByTier.NCO },
      ENLISTED: { total: totalByTier.ENLISTED, onLeave: onLeaveByTier.ENLISTED, inCamp: totalByTier.ENLISTED - onLeaveByTier.ENLISTED },
    };

    const onLeaveTotal = leavePids.size;
    const inCampTotal = totalActive - onLeaveTotal;
    const alerts: string[] = [];

    if (totalActive > 0 && inCampTotal < minTotal) {
      alerts.push(`全連在營 ${inCampTotal}/${totalActive} 人，低於 ${opts.rules.minTotalRatioPercent}% 留守底線（需 ≥${minTotal} 人）`);
    }
    if (byTier.OFFICER.inCamp < effMinOfficer) {
      alerts.push(`軍官在營 ${byTier.OFFICER.inCamp} 人，低於底線（需 ≥${effMinOfficer} 人）`);
    }
    if (byTier.NCO.inCamp < effMinNco) {
      alerts.push(`士官在營 ${byTier.NCO.inCamp} 人，低於底線（需 ≥${effMinNco} 人）`);
    }
    if (byTier.ENLISTED.inCamp < effMinEnlisted) {
      alerts.push(`士兵在營 ${byTier.ENLISTED.inCamp} 人，低於底線（需 ≥${effMinEnlisted} 人）`);
    }

    out.push({
      date,
      totalActive,
      onLeaveTotal,
      inCampTotal,
      byTier,
      holidayStaybehindTaggedCount: stayTaggedPids.size,
      alerts,
    });
  }

  return out;
}

/** 偵測職務衝突（職務代理人本人同時段休假、或同一代理人同時代理多人） */
export function detectDutyConflicts(opts: {
  slots: readonly WeeklyScheduleEntry[];
  duty: DutyRoster | null;
  nameOf: (personId: string) => string;
}): DutyConflictAlert[] {
  const activeLeaveSlots = opts.slots.filter(
    (s) => s.status !== 'REJECTED_BY_HR' && s.mode === 'LEAVE' && s.startAt && s.endAt,
  );
  const alerts: DutyConflictAlert[] = [];

  // 值星官／值星班長已改為固定身分，其本人休假不再列為職務衝突（連長指示關閉）

  // 職務代理人雙向撞期與多重代理檢查
  for (let i = 0; i < activeLeaveSlots.length; i++) {
    const a = activeLeaveSlots[i];
    if (!a.dutyDeputyId) continue;
    for (const b of activeLeaveSlots) {
      if (b.id === a.id) continue;
      if (b.personId === a.dutyDeputyId && intervalsOverlap(a.startAt, a.endAt, b.startAt, b.endAt)) {
        alerts.push({
          kind: 'DEPUTY_ALSO_ON_LEAVE',
          personId: a.personId,
          message: `代理人撞期：${a.personDisplayName} 指定之代理人 ${opts.nameOf(a.dutyDeputyId)} 於同一時段亦排休`,
        });
      }
    }
    for (let j = i + 1; j < activeLeaveSlots.length; j++) {
      const b = activeLeaveSlots[j];
      if (b.dutyDeputyId === a.dutyDeputyId && a.personId !== b.personId
          && intervalsOverlap(a.startAt, a.endAt, b.startAt, b.endAt)) {
        alerts.push({
          kind: 'DEPUTY_OVERLOADED',
          personId: a.dutyDeputyId,
          message: `多重代理衝突：${opts.nameOf(a.dutyDeputyId)} 同時段重複擔任 ${a.personDisplayName} 與 ${b.personDisplayName} 之職務代理人`,
        });
      }
    }
  }

  return alerts;
}
