import { usesFragmentPool, LEAVE_TYPES } from '../constants/leaveTypes';
import type { PickedDayVisual } from '../components/calendar/UnitMonthCalendar';
import type { PreSubmitPreviewModel } from '../components/calendar/LeavePreSubmitSummaryCard';
import type { LeaveType, YMD } from '../types/models';
import { getLeaveBlockPalette } from './leaveColorTheme';
import type { LeaveDurationMode, ValidatedLeaveDraft } from './leaveValidationEngine';
import { getNationalHoliday, getRegularHolidayInfo } from './nationalHolidays';
import type {
  DailyPlannedLeaveItem, LeaveBalanceProjection, SegmentedLeaveEvaluation,
} from './segmentedLeaveEngine';
import { dowLabel, isValidYmd } from './taipeiTime';
import type { WalletYear } from './walletEngine';
import type { FragmentBatchEval } from './fragmentBatchEngine';
import { expandDates } from './weeklyScheduleEngine';

export function buildPickedLeaveVisualMap(opts: {
  hasPickedRange: boolean;
  mode: LeaveDurationMode;
  segmentedEval: SegmentedLeaveEvaluation;
  startDate: YMD;
  endDate: YMD;
  activeHoursDate: YMD;
  leaveType: LeaveType;
  requestedHours: string;
  specialDraft: ValidatedLeaveDraft | null;
  fragmentBatch?: FragmentBatchEval | null;
  /** 請假格子還沒選假別的平日：月曆顯示「未選」 */
  unsetDates?: ReadonlySet<YMD>;
}): Map<YMD, PickedDayVisual> {
  const map = new Map<YMD, PickedDayVisual>();
  if (!opts.hasPickedRange) return map;

  if (opts.mode === 'DAYS') {
    for (const it of opts.segmentedEval.dailyItems) {
      const reg = getRegularHolidayInfo(it.date);
      map.set(it.date, it.tag === 'REGULAR'
        ? { tag: 'REGULAR', badgeText: reg?.nationalHoliday ? `例假・${reg.nationalHoliday.shortName}` : '例假・週末' }
        : opts.unsetDates?.has(it.date) ? { tag: 'SELECTED', badgeText: '未選' }
        : { tag: it.tag, badgeText: `${getLeaveBlockPalette(it.tag).shortTag} ${it.days}日` });
    }
    return map;
  }

  if (opts.mode === 'HOURS') {
    for (const d of expandDates(opts.startDate, opts.endDate)) {
      const reg = getRegularHolidayInfo(d);
      if (reg) map.set(d, { tag: 'REGULAR', badgeText: reg.nationalHoliday ? `例假・${reg.nationalHoliday.shortName}` : '例假・週末' });
      else if (opts.fragmentBatch ? opts.fragmentBatch.days.some((x) => x.date === d) : d === opts.activeHoursDate) {
        const x = opts.fragmentBatch?.days.find((y) => y.date === d);
        const t = x?.leaveType ?? opts.leaveType;
        map.set(d, { tag: t, badgeText: `${getLeaveBlockPalette(t).shortTag} ${x ? opts.fragmentBatch!.days.filter((y) => y.date === d).reduce((a, y) => a + y.hours, 0) : opts.requestedHours || 0}h` });
      } else map.set(d, { tag: 'SELECTED', badgeText: '不請' });
    }
    return map;
  }

  if (opts.specialDraft?.startDate && opts.specialDraft?.endDate && isValidYmd(opts.specialDraft.startDate) && isValidYmd(opts.specialDraft.endDate)) {
    for (const d of expandDates(opts.specialDraft.startDate, opts.specialDraft.endDate)) {
      map.set(d, { tag: 'TRAINING_END', badgeText: '結訓假' });
    }
  }
  return map;
}

export function buildLeavePreSubmitModel(opts: {
  hasPickedRange: boolean;
  mode: LeaveDurationMode;
  segmentedEval: SegmentedLeaveEvaluation;
  specialDraft: ValidatedLeaveDraft | null;
  activeHoursDate: YMD;
  requestedHours: string;
  startTimeHm: string;
  leaveType: LeaveType;
  walletForYear: (year: number) => WalletYear;
  fragmentBatch?: FragmentBatchEval | null;
}): PreSubmitPreviewModel | null {
  if (!opts.hasPickedRange) return null;

  if (opts.mode === 'DAYS') {
    const ev = opts.segmentedEval;
    return {
      headerTitle: `送出前休假明細與額度確認（框選 ${ev.totalDays} 日｜實扣 ${ev.deductedDays} 日）`,
      rangeStart: ev.rangeStart,
      rangeEnd: ev.rangeEnd,
      overallStartAt: ev.overallStartAt,
      overallEndAt: ev.overallEndAt,
      regularHolidayDays: ev.regularHolidayDays,
      continuousAwayDays: ev.continuousAwayDays,
      requiresBattalionApproval: ev.requiresBattalionApproval,
      dailyItems: ev.dailyItems,
      balanceSummaries: ev.balanceSummaries,
      warnings: ev.warnings,
      errors: ev.errors,
    };
  }

  if (opts.mode === 'HOURS' && opts.fragmentBatch) {
    const fb = opts.fragmentBatch;
    const first = fb.days[0];
    const daily: DailyPlannedLeaveItem[] = fb.days.map(({ date, draft, leaveType, hours }) => ({
      date, dow: dowLabel(date), tag: leaveType, leaveType, leaveLabel: LEAVE_TYPES[leaveType].label, holidayName: null,
      days: draft.days, hours, deductsQuota: true,
      timeRangeText: draft.startAt && draft.endAt ? `${draft.startAt.slice(11, 16)}～${draft.endAt.slice(11, 16)}` : opts.startTimeHm,
    }));
    const yr = first ? Number(first.date.slice(0, 4)) : 0;
    // 每個假別各自一個零碎池：分假別列出本次扣幾日、幾小時進池
    const types = [...new Set(fb.days.map((x) => x.leaveType))];
    const balanceSummaries = types.map((t) => {
      const mine = fb.days.filter((x) => x.leaveType === t);
      const cur = opts.walletForYear(yr).rows.find((r) => r.leaveType === t)?.remaining ?? null;
      const deduct = Math.round(mine.reduce((a, x) => a + x.draft.days, 0) * 2) / 2;
      const frac = mine.reduce((a, x) => a + x.draft.fractionalHours, 0);
      return {
        key: `${yr}_${t}_hrs`, year: yr, leaveType: t, leaveLabel: LEAVE_TYPES[t].label,
        currentAvailable: cur, deductDays: deduct, projectedRemaining: cur === null ? null : Math.round((t === 'ADVANCE' ? cur + deduct : cur - deduct) * 2) / 2,
        isAdvanceDebt: t === 'ADVANCE',
        fractionalHoursNote: frac > 0 && !usesFragmentPool(t) ? `本次 ${frac} 小時只記時數（公假不扣假、不進零碎池）` : frac > 0 ? `本次 ${frac} 小時進${LEAVE_TYPES[t].label}零碎池（滿 4 小時扣 0.5 日）${t === 'ADVANCE' ? '，是欠部隊的時數，之後要還' : ''}` : null,
      };
    });
    return {
      headerTitle: `送出前零碎時數明細（${new Set(fb.days.map((x) => x.date)).size} 天，共 ${fb.totalHours} 小時）`,
      rangeStart: first?.date ?? '', rangeEnd: fb.days[fb.days.length - 1]?.date ?? '',
      overallStartAt: '', overallEndAt: '', regularHolidayDays: 0, continuousAwayDays: 0, requiresBattalionApproval: false,
      isHoursMode: true, dailyItems: daily, balanceSummaries,
      warnings: fb.warnings, errors: fb.errors,
    };
  }

  const sd = opts.specialDraft;
  if (!sd) return null;

  if (opts.mode === 'HOURS') {
    const reg = getRegularHolidayInfo(opts.activeHoursDate);
    const hrs = Number(opts.requestedHours) || 0;
    const hmRange = sd.startAt && sd.endAt ? `${sd.startAt.slice(11, 16)}～${sd.endAt.slice(11, 16)}` : opts.startTimeHm;
    const daily: DailyPlannedLeaveItem[] = reg
      ? [{
          date: opts.activeHoursDate, dow: dowLabel(opts.activeHoursDate), tag: 'REGULAR', leaveType: null,
          leaveLabel: '例假', holidayName: reg.nationalHoliday?.name ?? null, regularHolidayKind: reg.kind,
          days: 1, deductsQuota: false,
        }]
      : [{
          date: opts.activeHoursDate, dow: dowLabel(opts.activeHoursDate), tag: opts.leaveType, leaveType: opts.leaveType,
          leaveLabel: LEAVE_TYPES[opts.leaveType].label, holidayName: null, days: sd.days,
          hours: hrs, timeRangeText: hmRange, deductsQuota: true,
        }];
    const yr = Number(opts.activeHoursDate.slice(0, 4));
    const row = opts.walletForYear(yr).rows.find((r) => r.leaveType === opts.leaveType);
    const cur = row?.remaining ?? null;
    const bal: LeaveBalanceProjection[] = reg ? [] : [{
      key: `${yr}_${opts.leaveType}_hrs`, year: yr, leaveType: opts.leaveType, leaveLabel: LEAVE_TYPES[opts.leaveType].label,
      currentAvailable: cur, deductDays: sd.days,
      projectedRemaining: cur === null ? null : Math.round((cur - sd.days) * 2) / 2,
      isAdvanceDebt: opts.leaveType === 'ADVANCE',
      fractionalHoursNote: sd.fractionalHours > 0 && !usesFragmentPool(opts.leaveType)
        ? `本次 ${sd.fractionalHours} 小時只記時數（公假不扣假、不進零碎池）`
        : sd.fractionalHours > 0
        ? `本次計入當月零碎池 ${sd.fractionalHours} 小時（月底滿 4 小時折算 0.5 日）`
        : null,
    }];
    return {
      headerTitle: `送出前零碎時數明細與額度確認（${opts.activeHoursDate}・${hrs} 小時）`,
      rangeStart: opts.activeHoursDate, rangeEnd: opts.activeHoursDate,
      overallStartAt: '', overallEndAt: '', regularHolidayDays: reg ? 1 : 0,
      continuousAwayDays: sd.continuousAwayDays, requiresBattalionApproval: false,
      isHoursMode: true, dailyItems: daily, balanceSummaries: bal,
      warnings: sd.warnings,
      errors: reg ? ['所選日期為週末／國定假日（例假，免請零碎時數），請改點選其他平日日期色塊'] : sd.errors,
    };
  }

  const trDates = isValidYmd(sd.startDate) && isValidYmd(sd.endDate) ? expandDates(sd.startDate, sd.endDate) : [];
  const trDaily: DailyPlannedLeaveItem[] = trDates.map((d) => ({
    date: d, dow: dowLabel(d), tag: 'TRAINING_END', leaveType: 'TRAINING_END',
    leaveLabel: LEAVE_TYPES.TRAINING_END.label, holidayName: getNationalHoliday(d)?.name ?? null, days: 1, deductsQuota: false,
  }));
  return {
    headerTitle: `送出前結訓假明細確認（共 ${sd.days} 日）`,
    rangeStart: sd.startDate, rangeEnd: sd.endDate,
    overallStartAt: sd.startAt, overallEndAt: sd.endAt,
    regularHolidayDays: 0, continuousAwayDays: sd.continuousAwayDays,
    requiresBattalionApproval: sd.requiresBattalionApproval,
    dailyItems: trDaily, balanceSummaries: [], warnings: sd.warnings, errors: sd.errors,
  };
}
