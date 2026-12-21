import type {
  Personnel, PublicCalendarEntry, PublicRosterEntry, Punishment, SwapRequest, SwapSchedulePatch, YMD,
} from '../types/models';
import { buildAdoptedPatch, hasConfinementOnRange, summarizeSlot, type BuildSwapDraftResult, type ScheduleLikeSlot } from './swapEngine';
import { addDaysYmd, daysBetween, startOfWeekMonday } from './taipeiTime';

/**
 * 單向「代班」：我排了留守、想放假，請一位那幾天沒排休也沒留守的同袍代我留守。
 * 對方不必有排表；核定後對方新增一張留守單、我的留守改為例假放假（不扣假）。
 * 換班單沿用同一份申請單格式，乙方排表欄位以 COVER 標記。
 */
export const COVER_TARGET_ID = 'COVER';
export const isCoverSwap = (sw: Pick<SwapRequest, 'targetScheduleId'>) => sw.targetScheduleId === COVER_TARGET_ID;
export const coverScheduleId = (swapId: string) => `CAL_SB_SW_${swapId}`;

const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/**
 * 連續 2 週假日留守警告：把此人已公告的留守日加上這次要換入的留守日，
 * 依週（週一起算）分組，只要換入的那週與前一週或後一週都有留守就警告。
 */
export function consecutiveWeekendStayWarning(
  name: string,
  personId: string,
  newDates: readonly YMD[],
  entries: readonly PublicCalendarEntry[],
  excludeEntryIds: readonly string[] = [],
): string | null {
  const existing = entries
    .filter((c) => c.state === 'PUBLISHED' && c.personId === personId && c.mode === 'STAYBEHIND' && !excludeEntryIds.includes(c.entryId))
    .flatMap((c) => c.staybehindDates ?? []);
  return consecutiveStayWarningFromDates(name, existing, newDates);
}

/** 共用核心：已有留守日＋新留守日，新留守那週與前後一週都有留守就回傳警告文字 */
export function consecutiveStayWarningFromDates(name: string, existingDates: readonly YMD[], newDates: readonly YMD[]): string | null {
  if (newDates.length === 0) return null;
  const weeks = new Set<YMD>(existingDates.map(startOfWeekMonday));
  const mine = [...new Set(newDates.map(startOfWeekMonday))].sort();
  for (const w of mine) weeks.add(w);
  for (const w of mine) {
    const prev = addDaysYmd(w, -7);
    const next = addDaysYmd(w, 7);
    const pair = weeks.has(prev) ? [prev, w] : weeks.has(next) ? [w, next] : null;
    if (pair) return `⚠️ ${name} 會連續 2 週假日留守（${md(pair[0])} 那週、${md(pair[1])} 那週），請假參與連長確認`;
  }
  return null;
}

export function joinWarnings(...ws: (string | null | undefined)[]): string | null {
  const s = ws.filter((w): w is string => !!w).join('；');
  return s ? s.slice(0, 200) : null;
}

/** 互換時，換後要留守的一方也檢查連續 2 週留守 */
export function swapWeekendWarnings(
  draft: BuildSwapDraftResult,
  requesterSlot: ScheduleLikeSlot,
  targetSlot: ScheduleLikeSlot,
  entries: readonly PublicCalendarEntry[],
): string | null {
  const ex = [requesterSlot.id, targetSlot.id];
  const r = draft.requesterAfterPatch.mode === 'STAYBEHIND'
    ? consecutiveWeekendStayWarning(requesterSlot.personDisplayName, requesterSlot.personId, draft.requesterAfterPatch.staybehindDates, entries, ex) : null;
  const t = draft.targetAfterPatch.mode === 'STAYBEHIND'
    ? consecutiveWeekendStayWarning(targetSlot.personDisplayName, targetSlot.personId, draft.targetAfterPatch.staybehindDates, entries, ex) : null;
  return joinWarnings(draft.manningWarning, r, t);
}

export interface BuildCoverDraftInput {
  requesterSlot: ScheduleLikeSlot;
  target: PublicRosterEntry;
  requesterPerson: Personnel | null;
  requesterPunishments: readonly Punishment[];
  publishedEntries: readonly PublicCalendarEntry[];
  reason: string;
  /** 今天（已過的留守日不能再找人代班） */
  today?: YMD;
}

/** 同袍在這些日期是否已有排休或留守（有就不能代班，請改用互換） */
export function coverBusyEntry(personId: string, dates: readonly YMD[], entries: readonly PublicCalendarEntry[]): PublicCalendarEntry | null {
  return entries.find((c) => c.state === 'PUBLISHED' && c.personId === personId && dates.some((d) => (
    c.mode === 'STAYBEHIND'
      ? (c.staybehindDates ?? []).includes(d)
      : !!c.leaveStartDate && !!c.leaveEndDate && d >= c.leaveStartDate && d <= c.leaveEndDate
  ))) ?? null;
}

export function buildCoverDraft(input: BuildCoverDraftInput): BuildSwapDraftResult {
  const { requesterSlot: mine, target } = input;
  const errors: string[] = [];
  const dates = [...mine.staybehindDates].sort();
  if (mine.mode !== 'STAYBEHIND' || dates.length === 0) errors.push('代班只能用在「我排了留守」的梯次');
  if (target.personId === mine.personId) errors.push('代班對象不可選擇本人');
  if (target.employmentStatus !== 'ACTIVE') errors.push('代班對象須為在職現員');
  if (input.reason.trim().length < 2) errors.push('請填寫代班事由（至少 2 字）');
  if (dates.length > 0 && daysBetween(dates[0], dates[dates.length - 1]) + 1 !== dates.length) {
    errors.push('這張留守日期不連續，請假參分開排後再申請代班');
  }
  if (input.today && dates.length > 0 && dates[0] < input.today) errors.push('這張留守已經開始或已過，不能再找人代班');
  if (dates.length > 0 && hasConfinementOnRange(dates[0], dates[dates.length - 1], input.requesterPunishments)) {
    errors.push('你這幾天在「🔴 禁足」管制中，必須本人留守，不能請人代班');
  }
  const busy = coverBusyEntry(target.personId, dates, input.publishedEntries);
  if (busy) {
    errors.push(`${target.personDisplayName} 這幾天已有${busy.mode === 'STAYBEHIND' ? '留守' : '排休'}，不能代班；要對調請改選「互換」`);
  }

  const first = dates[0] ?? mine.weekStart;
  const last = dates[dates.length - 1] ?? mine.weekStart;
  const leaveSlot: ScheduleLikeSlot = {
    ...mine, mode: 'LEAVE', batchLabel: '換班放假', leaveStartDate: first, leaveEndDate: last,
    scheduledDays: dates.length, staybehindDates: [], startAt: null, endAt: null,
  };
  const adopted = buildAdoptedPatch(mine.id, leaveSlot, input.requesterPerson, 'LOCAL_COUNTY', input.requesterPunishments);
  // 原本就是留守的假日：放假全部算例假、不扣假
  const requesterAfterPatch: SwapSchedulePatch = {
    ...adopted, batchLabel: `換班放假（${target.personDisplayName}代留守）`.slice(0, 40),
    regularHolidayDays: dates.length, nonRegularDays: 0,
  };
  const targetAfterPatch: SwapSchedulePatch = {
    scheduleId: COVER_TARGET_ID, mode: 'STAYBEHIND', batchLabel: '在營留守（代班）',
    leaveStartDate: null, leaveEndDate: null, scheduledDays: 0, regularHolidayDays: 0, nonRegularDays: 0,
    staybehindDays: dates.length, staybehindDates: dates,
    staybehindReason: `代${mine.personDisplayName}留守`.slice(0, 100),
    cancelEarlyLeaveApplied: false, startAt: null, endAt: null,
  };
  const tier = mine.rankTier !== target.rankTier
    ? `注意：雙方官士兵層級不同（${mine.personDisplayName} vs ${target.personDisplayName}），請確認各級留守人數` : null;
  const weekend = consecutiveWeekendStayWarning(target.personDisplayName, target.personId, dates, input.publishedEntries);
  return {
    ok: errors.length === 0,
    errors,
    manningWarning: joinWarnings(weekend, tier),
    requesterBeforeSummary: summarizeSlot(mine),
    targetBeforeSummary: '這幾天沒有排休或留守（可代班）',
    requesterAfterPatch,
    targetAfterPatch,
  };
}
