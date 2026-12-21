import { LEAVE_TYPES } from '../constants/leaveTypes';
import type {
  LeaveRecord, LeaveRequest, PublicCalendarEntry, PublicRosterEntry, WeeklyScheduleEntry, YMD,
} from '../types/models';
import { addDaysYmd, formatShortIso } from './taipeiTime';
import type { Punishment } from '../types/models';

export function intervalsOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const tA1 = Date.parse(aStart);
  const tA2 = Date.parse(aEnd);
  const tB1 = Date.parse(bStart);
  const tB2 = Date.parse(bEnd);
  if ([tA1, tA2, tB1, tB2].some(Number.isNaN)) return false;
  return tA1 < tB2 && tB1 < tA2;
}

export function addHoursToHm(ymd: YMD, startHm: string, hours: number): { endYmd: YMD; endHm: string } {
  const [hh, mm] = startHm.split(':').map(Number);
  const totalMin = hh * 60 + mm + Math.round(hours * 60);
  const dayShift = Math.floor(totalMin / 1440);
  const rem = totalMin % 1440;
  const endHm = `${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`;
  return { endYmd: dayShift > 0 ? addDaysYmd(ymd, dayShift) : ymd, endHm };
}

export function isDateInConfinement(d: YMD, punishments: readonly Punishment[]): boolean {
  for (const p of punishments) {
    if (p.status !== 'ACTIVE' || p.type !== 'CONFINEMENT') continue;
    const rem = Math.max(0, (p.days ?? 0) - p.executedDays);
    if (rem <= 0) continue;
    const confEnd = addDaysYmd(p.startDate, rem - 1);
    if (d >= p.startDate && d <= confEnd) return true;
  }
  return false;
}

export function isDateNightOutBanned(d: YMD, punishments: readonly Punishment[]): boolean {
  return punishments.some(
    (p) => p.status === 'ACTIVE' && p.type === 'BAN_NIGHTOUT' && p.endDate !== null && d >= p.startDate && d <= p.endDate,
  );
}

/** 檢查申請人名下排表（含放假與留守）／假單／待審申請是否重疊（嚴禁重疊 1 分鐘或撞到留守日） */
export function checkOwnTimeOverlap(opts: {
  personId: string;
  startAt: string;
  endAt: string;
  startDate?: YMD;
  endDate?: YMD;
  excludeRequestId?: string;
  excludeRequestIds?: ReadonlySet<string>;
  allSchedules: readonly WeeklyScheduleEntry[];
  allRequests: readonly LeaveRequest[];
  allRecords: readonly LeaveRecord[];
}): string[] {
  const errs: string[] = [];
  if (!opts.startAt || !opts.endAt) return errs;
  const rangeLo = opts.startDate ?? opts.startAt.slice(0, 10);
  const rangeHi = opts.endDate ?? opts.endAt.slice(0, 10);

  for (const s of opts.allSchedules) {
    if (s.personId !== opts.personId || s.status === 'REJECTED_BY_HR') continue;
    if (s.mode === 'LEAVE' && s.startAt && s.endAt && intervalsOverlap(opts.startAt, opts.endAt, s.startAt, s.endAt)) {
      errs.push(`與既有排表休假時段重疊（${formatShortIso(s.startAt)} ～ ${formatShortIso(s.endAt)}）`);
      break;
    }
    if (s.mode === 'STAYBEHIND') {
      const sbDates = s.staybehindDates && s.staybehindDates.length > 0
        ? s.staybehindDates
        : [addDaysYmd(s.weekStart, 5), addDaysYmd(s.weekStart, 6)];
      const hitDates = sbDates.filter((d) =>
        (d >= rangeLo && d <= rangeHi)
        || intervalsOverlap(opts.startAt, opts.endAt, `${d}T08:00:00+08:00`, `${d}T23:59:59+08:00`),
      );
      if (hitDates.length > 0) {
        errs.push(`與已排定在營留守（${hitDates.map((d) => d.slice(5)).join('、')}${s.staybehindReason ? `・${s.staybehindReason}` : ''}）時段衝突`);
        break;
      }
    }
  }
  for (const rq of opts.allRequests) {
    if (rq.personId !== opts.personId) continue;
    if (rq.id === opts.excludeRequestId || opts.excludeRequestIds?.has(rq.id)) continue;
    if (rq.status === 'REJECTED_BY_HR' || rq.status === 'CANCELLED') continue;
    if (intervalsOverlap(opts.startAt, opts.endAt, rq.startAt, rq.endAt)) {
      errs.push(`與已送出之${LEAVE_TYPES[rq.leaveType].label}申請時段重疊（${formatShortIso(rq.startAt)} ～ ${formatShortIso(rq.endAt)}）`);
      break;
    }
  }
  for (const r of opts.allRecords) {
    if (r.personId !== opts.personId || r.status !== 'APPROVED') continue;
    if (r.sourceRequestId && (r.sourceRequestId === opts.excludeRequestId || opts.excludeRequestIds?.has(r.sourceRequestId))) continue;
    if (r.sourceScheduleId) continue;
    if (intervalsOverlap(opts.startAt, opts.endAt, r.startAt, r.endAt)) {
      errs.push(`與已核准之${LEAVE_TYPES[r.leaveType].label}時段重疊（${formatShortIso(r.startAt)} ～ ${formatShortIso(r.endAt)}）`);
      break;
    }
  }
  return errs;
}

/**
 * 續假：本人有既有休假（排表／申請／已核准紀錄）的收假日剛好是這次起日（例：12/24～12/28 休、12/29 07:30 收，這次選 12/29），
 * 回傳那筆的收假時間，當作這次放假時間直接接續（不回營、不重算前一日提早放假）；找不到回傳 null。
 */
export function findContinuationStartAt(opts: {
  personId: string;
  startDate: YMD;
  allSchedules: readonly WeeklyScheduleEntry[];
  allRequests: readonly LeaveRequest[];
  allRecords: readonly LeaveRecord[];
}): string | null {
  const night = (t: string) => t === 'NIGHT_PASS' || t === 'NIGHT_STAY';
  const ends: { startAt: string; endAt: string }[] = [
    ...opts.allSchedules.filter((s) => s.personId === opts.personId && s.mode === 'LEAVE' && s.status !== 'REJECTED_BY_HR' && s.startAt && s.endAt)
      .map((s) => ({ startAt: s.startAt!, endAt: s.endAt! })),
    ...opts.allRequests.filter((r) => r.personId === opts.personId && r.status !== 'REJECTED_BY_HR' && r.status !== 'CANCELLED' && !night(r.leaveType)),
    ...opts.allRecords.filter((r) => r.personId === opts.personId && r.status === 'APPROVED' && !night(r.leaveType)),
  ];
  let best: string | null = null;
  for (const x of ends) {
    if (x.endAt.slice(0, 10) !== opts.startDate || x.startAt.slice(0, 10) >= opts.startDate) continue;
    if (!best || Date.parse(x.endAt) > Date.parse(best)) best = x.endAt;
  }
  return best;
}

/** 續假提示文字 */
export const continuationNote = (fromIso: string) => `🔗 續假：接在 ${formatShortIso(fromIso)} 收假後直接續休（不用回營，放假時間從這裡接續）`;

/** 檢查職務代理人（選填）與雙向防撞期 */
export function checkDeputyBidirectionalConflict(opts: {
  personId: string;
  dutyDeputyId: string | null;
  startAt: string;
  endAt: string;
  excludeRequestId?: string;
  allSchedules: readonly WeeklyScheduleEntry[];
  allRequests: readonly LeaveRequest[];
  publicRoster: readonly PublicRosterEntry[];
  publicCalendar: readonly PublicCalendarEntry[];
}): string[] {
  // 職務代理人為選填：有指定才檢查代理人本身；沒指定仍要檢查「自己是否正擔任他人代理人」
  if (opts.dutyDeputyId === opts.personId) return ['職務代理人不可指定本人'];
  const errs: string[] = [];
  if (opts.dutyDeputyId) {
    const deputyRoster = opts.publicRoster.find((p) => p.personId === opts.dutyDeputyId && p.employmentStatus === 'ACTIVE');
    if (!deputyRoster) return ['所選職務代理人目前非在職現員'];
    if (!opts.startAt || !opts.endAt) return [];
    const depLeaveSched = opts.allSchedules.find(
      (s) => s.personId === opts.dutyDeputyId && s.mode === 'LEAVE' && s.status !== 'REJECTED_BY_HR'
        && s.startAt && s.endAt && intervalsOverlap(opts.startAt, opts.endAt, s.startAt, s.endAt),
    );
    const depLeaveReq = opts.allRequests.find(
      (rq) => rq.personId === opts.dutyDeputyId && rq.status !== 'REJECTED_BY_HR' && rq.status !== 'CANCELLED'
        && rq.leaveType !== 'NIGHT_PASS' && rq.leaveType !== 'NIGHT_STAY'
        && intervalsOverlap(opts.startAt, opts.endAt, rq.startAt, rq.endAt),
    );
    const depLeavePub = opts.publicCalendar.find(
      (c) => c.personId === opts.dutyDeputyId && c.state === 'PUBLISHED' && c.mode === 'LEAVE'
        && c.startAt && c.endAt && intervalsOverlap(opts.startAt, opts.endAt, c.startAt, c.endAt),
    );
    if (depLeaveSched || depLeaveReq || depLeavePub) {
      errs.push(`職務代理人撞期：${deputyRoster.personDisplayName} 於該時段已排休或申請休假，請改選其他在營同袍`);
    }
  }
  if (!opts.startAt || !opts.endAt) return errs;

  const actingForSched = opts.allSchedules.find(
    (s) => s.dutyDeputyId === opts.personId && s.personId !== opts.personId
      && s.mode === 'LEAVE' && s.status !== 'REJECTED_BY_HR'
      && s.startAt && s.endAt && intervalsOverlap(opts.startAt, opts.endAt, s.startAt, s.endAt),
  );
  const actingForReq = opts.allRequests.find(
    (rq) => rq.dutyDeputyId === opts.personId && rq.personId !== opts.personId
      && rq.id !== opts.excludeRequestId && rq.status !== 'REJECTED_BY_HR' && rq.status !== 'CANCELLED'
      && intervalsOverlap(opts.startAt, opts.endAt, rq.startAt, rq.endAt),
  );
  if (actingForSched || actingForReq) {
    const ownerName = actingForSched?.personDisplayName ?? actingForReq?.personDisplayName ?? '同袍';
    errs.push(`代理人雙向防撞期：您於該時段已擔任「${ownerName}」之職務代理人，請先協調更換代理人後再請假`);
  }
  return errs;
}

