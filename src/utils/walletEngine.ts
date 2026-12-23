import type { HistoryEntry, LeaveRecord, LeaveType, Personnel, PersonSeniorityRecord, WeeklyScheduleEntry } from '../types/models';
import { collectStaybehindCreditDates, settleStaybehind, type StaybehindSettlement } from './staybehindCreditEngine';
import { DAY_LEAVE_TYPE_KEYS, LEAVE_TYPES } from '../constants/leaveTypes';
import { approvedOffsetDays, type AdvanceOffset } from './advanceOffsetEngine';
import { aggregateHistoryYear } from './historyLedgerEngine';
import type { EffectiveOpening } from './effectiveProfileResolver';
import { hasYearQuota, isRuleConfirmed, QUOTA_CONFIGURABLE_TYPES, quotaDaysOf, type RuleStatusMap } from '../constants/leaveRulesHelp';
import { currentYearTaipei, isValidYear } from './taipeiTime';
import { inferRecordLeaveDates, splitDateRangeDays } from './dailyLeaveAllocator';
import {
  AUTO_COMFORT_START_YEAR, MANUAL_OPENING_COMFORT_MAX_YEAR, resolvePersonAnnualComfortQuota,
} from './annualComfortQuotaResolver';

export { AUTO_COMFORT_START_YEAR, MANUAL_OPENING_COMFORT_MAX_YEAR };

/**
 * 個人透明存摺年度彙總：休假只計日數、不計次數，各假別顯示期初、已用與剩餘日數。
 * - 跨年假單／歷史明細按實際休假日期切分歸入各該年度。
 * - 待確認規則的額度（如病假上限）不顯示剩餘，只標示「上限待確認」。
 */
export interface WalletRow {
  leaveType: LeaveType;
  label: string;
  usedDays: number;
  opening: number | null;
  remaining: number | null;
  note: string | null;
  insufficientProfile?: boolean;
  /** 補假列：本年度已核准留守轉入補假之日數（先抵預假後之淨額）；預假列：留守抵銷之預假日數 */
  staybehindAdjustDays?: number;
  sources: ('歷史合計' | '歷史明細' | '正式假單' | '零碎折算（待月結）' | '按時數洽公' | '預假折抵')[];
}

export interface WalletYear {
  year: number;
  rows: WalletRow[];
  totalUsedDays: number;
  hasOpening: boolean;
  openingApproved: boolean;
  /** 本年度已核准留守之入帳結算（留守日數、抵預假、新增補假） */
  staybehind: StaybehindSettlement;
  /** 補假／預假一本帳：＋留守換補假、＋期初補假，－已休補假、－期初欠、－已休預假；net > 0 為可用補假，< 0 為欠部隊假（預假） */
  compAdvance: CompAdvanceLedger;
}

export interface CompAdvanceLedger {
  compOpening: number;
  stayDays: number;
  compUsed: number;
  advOpening: number;
  advUsed: number;
  net: number;
  /** 補假用超、改記為欠預假之日數 */
  foldedDebt: number;
}

interface QuotaInfo {
  quota: number | null;
  note: string | null;
  insufficientProfile?: boolean;
}

function quotaFor(input: WalletInput, t: LeaveType, opening: EffectiveOpening | null, isIndigenous: boolean, rules: RuleStatusMap): QuotaInfo {
  switch (t) {
    case 'COMFORT': {
      // 2026（含）以前保留手動設定期初慰假，既有資料不變
      if (input.year <= MANUAL_OPENING_COMFORT_MAX_YEAR) {
        return opening
          ? { quota: opening.comfortQuota, note: opening.isApproved ? null : '期初未核定，暫以 0 日計' }
          : { quota: null, note: null };
      }
      // 調出後年中回鍋復歸攜入當年度剩餘假數之特殊覆寫（未提供 person 時相容既有回鍋快照測試）
      if (input.returnResetDate?.startsWith(`${input.year}-`) && !input.person && opening) {
        return { quota: opening.comfortQuota, note: opening.isApproved ? null : '期初未核定，暫以 0 日計' };
      }
      // 2027 起共用慰假計算機（CKPage 公式）依個人基本資料與所選年度逐年計算，不沿用上年度額度或剩餘日數
      const auto = resolvePersonAnnualComfortQuota({
        year: input.year,
        person: input.person,
        seniorityRecord: input.seniorityRecord,
      });
      return { quota: auto.quota, note: auto.note, insufficientProfile: auto.insufficientProfile };
    }
    case 'COMPENSATORY':
      return opening ? { quota: opening.compensatory, note: null } : { quota: null, note: null };
    case 'HONOR': {
      const granted = (input.honorGrants ?? []).filter((g) => g.personId === input.personId && g.year === input.year && g.status === 'ACTIVE')
        .reduce((n, g) => Math.round((n + g.days) * 2) / 2, 0);
      const base = opening?.honor ?? 0;
      const quota = Math.round((base + granted) * 2) / 2;
      return {
        quota,
        note: granted > 0 ? `含連長本年度核給 ${granted} 日${base > 0 ? `、期初 ${base} 日` : ''}` : base ? null : '尚無已核定的榮譽假額度',
      };
    }
    case 'PERSONAL': {
      // 個別年度可由連長改事假額度（例：某年度規定變更）；沒設定照 7 日
      if (hasYearQuota(rules, 'PERSONAL', input.year)) {
        const yq = quotaDaysOf(rules, 'PERSONAL', input.year);
        return { quota: yq, note: yq !== null ? '家庭照顧假、身心調適假用了也扣這裡' : `${input.year} 年度已停用` };
      }
      return isRuleConfirmed('STATUTE_PERSONAL_QUOTA', rules) ? { quota: 7, note: '家庭照顧假、身心調適假用了也扣這 7 日' } : { quota: null, note: '額度待確認' };
    }
    case 'INDIGENOUS':
      if (!isIndigenous) return { quota: null, note: '未具核定原住民身分' };
      if (hasYearQuota(rules, 'INDIGENOUS', input.year)) { const yq = quotaDaysOf(rules, 'INDIGENOUS', input.year); return { quota: yq, note: yq !== null ? null : `${input.year} 年度已停用` }; }
      return isRuleConfirmed('STATUTE_INDIGENOUS_QUOTA', rules) ? { quota: 3, note: null } : { quota: null, note: '額度待確認' };
    default:
      if (QUOTA_CONFIGURABLE_TYPES.some((c) => c.type === t)) {
        const d = quotaDaysOf(rules, t, input.year);
        return d !== null ? { quota: d, note: null } : { quota: null, note: '後台尚未設定額度' };
      }
      return { quota: null, note: null };
  }
}

export interface WalletInput {
  personId: string;
  year: number;
  history: readonly HistoryEntry[];
  records: readonly LeaveRecord[];
  opening: EffectiveOpening | null;
  isIndigenous: boolean;
  rules?: RuleStatusMap;
  /** 調出後回鍋復歸生效日（YYYY-MM-DD）：若有設定，早於此日之舊假單已於調出時結算，不重複扣入回鍋後新攜入額度 */
  returnResetDate?: string | null;
  /** 2027 年度起逐年自動計算慰假所需之人員基本資料與已核定年資／不在職紀錄 */
  person?: Pick<Personnel, 'approvalStatus' | 'approvedProfile' | 'submittedProfile'> | null;
  seniorityRecord?: Pick<PersonSeniorityRecord, 'priorSegments' | 'absencePeriods'> | null;
  /** 該員週表／留守紀錄：已核准留守之週末／國定假日每日轉 1 日補假（先抵預假），同日只入帳一次 */
  schedules?: readonly WeeklyScheduleEntry[];
  /** 零碎假未月結先預扣日數（每滿 4 小時 0.5 日；見 projectUnsettledFragmentDays） */
  fragmentProjectedDays?: Partial<Record<LeaveType, number>>;
  /** 連長核給榮譽假（lw_honor_grants，只計 ACTIVE、同人同年度） */
  honorGrants?: readonly { personId: string; year: number; days: number; status: string }[];
  /** 預假折抵（lw_advance_offsets，只算連長核定 APPROVED）：慰／補／榮已用增加、預假欠假同額減少 */
  advanceOffsets?: readonly Pick<AdvanceOffset, 'personId' | 'year' | 'status' | 'comfort' | 'compensatory' | 'honor'>[];
}

const ALWAYS_SHOWN: LeaveType[] = ['COMFORT', 'COMPENSATORY', 'ADVANCE', 'HONOR', 'PERSONAL'];
/** 用了一起扣事假 7 日的假別 */
const MERGED_INTO_PERSONAL: LeaveType[] = ['FAMILY_CARE', 'MENTAL_HEALTH'];

/**
 * 計算單筆已核准正式假單落在指定年度內的扣額日數：
 * - 歲時祭儀假（INDIGENOUS）若屬跨年度祭儀，依《國軍軍官士官士兵休請假作業規定》第五點（四）以「公告年度」為準歸屬額度；
 * - 其餘一般跨年假單按實際休假日期拆分歸入各該日曆年度。
 */
function formalDaysInYear(r: LeaveRecord, year: number): number {
  if (r.days <= 0) return 0;
  if (r.leaveType === 'INDIGENOUS') {
    const noticeYear = r.ritualNoticeYear ?? r.year;
    return noticeYear === year ? r.days : 0;
  }
  const { startDate, endDate } = inferRecordLeaveDates(r);
  const y1 = Number(startDate.slice(0, 4));
  const y2 = Number(endDate.slice(0, 4));
  if (y1 === year && y2 === year) return r.days;
  if (year < y1 || year > y2) return 0;
  let sum = 0;
  for (const sl of splitDateRangeDays(startDate, endDate, r.days)) {
    if (Number(sl.date.slice(0, 4)) === year) sum = Math.round((sum + sl.days) * 2) / 2;
  }
  return sum;
}

export function buildWalletYear(input: WalletInput): WalletYear {
  const rules = input.rules ?? {};
  const hist = input.returnResetDate && Number(input.returnResetDate.slice(0, 4)) >= input.year
    ? new Map()
    : aggregateHistoryYear(input.history, input.personId, input.year);
  const approvedRecords = input.records.filter((r) => {
    if (r.personId !== input.personId || r.status !== 'APPROVED') return false;
    if (input.returnResetDate) {
      const { endDate } = inferRecordLeaveDates(r);
      if (endDate < input.returnResetDate) return false;
    }
    return true;
  });
  const rows: WalletRow[] = [];
  const opening = input.opening;

  const formalDaysOf = (t: LeaveType) => approvedRecords
    .filter((r) => r.leaveType === t)
    .reduce((acc, r) => Math.round((acc + formalDaysInYear(r, input.year)) * 2) / 2, 0);

  // 已核准留守（週末／國定假日，同日只計 1 次）→ 先抵預假淨欠額，剩餘轉補假
  const stayDates = collectStaybehindCreditDates(input.schedules ?? [], input.personId, input.year)
    .filter((d) => !input.returnResetDate || d >= input.returnResetDate);
  const fragOf = (t: LeaveType) => input.fragmentProjectedDays?.[t] ?? 0;
  const offDays = approvedOffsetDays(input.advanceOffsets ?? [], input.personId, input.year);
  const offOf = (t: LeaveType) => offDays[t] ?? 0;
  const offTotal = Math.round((offOf('COMFORT') + offOf('COMPENSATORY') + offOf('HONOR')) * 2) / 2;
  const advanceGross = Math.round(((opening?.advanceDebt ?? 0) + (hist.get('ADVANCE')?.days ?? 0) + formalDaysOf('ADVANCE') + fragOf('ADVANCE') - offTotal) * 2) / 2;
  const stay = settleStaybehind(stayDates.length, advanceGross);

  for (const t of DAY_LEAVE_TYPE_KEYS) {
    const h = hist.get(t);
    const formalDays = formalDaysOf(t);
    const outHours = t !== 'OFFICIAL' ? 0 : approvedRecords.filter((r) => r.leaveType === t && r.startAt.startsWith(`${input.year}-`)).reduce((a, r) => a + (r.fractionalHours ?? 0), 0);
    const used = Boolean(h) || formalDays > 0 || fragOf(t) > 0 || offOf(t) > 0 || outHours > 0;
    const showQuotaRow = ALWAYS_SHOWN.includes(t) || (t === 'INDIGENOUS' && input.isIndigenous) || quotaDaysOf(rules, t, input.year) !== null;
    if (!used && !showQuotaRow && !(t === 'COMPENSATORY' && stay.compensatoryCreditDays > 0)) continue;

    const sources: WalletRow['sources'] = [];
    let days = 0;
    if (h) { sources.push(h.mode === 'SUMMARY' ? '歷史合計' : '歷史明細'); days = Math.round((days + h.days) * 2) / 2; }
    if (formalDays > 0) { sources.push('正式假單'); days = Math.round((days + formalDays) * 2) / 2; }
    if (fragOf(t) > 0) { sources.push(t === 'OFFICIAL' ? '按時數洽公' : '零碎折算（待月結）'); days = Math.round((days + fragOf(t)) * 2) / 2; }
    if (offOf(t) > 0) { sources.push('預假折抵'); days = Math.round((days + offOf(t)) * 2) / 2; }

    const q = quotaFor(input, t, opening, input.isIndigenous, rules);
    let remaining: number | null = null;
    let note = q.note;
    let openingVal: number | null = q.quota;
    let staybehindAdjustDays: number | undefined;
    if (t === 'ADVANCE') {
      openingVal = opening ? opening.advanceDebt : null;
      remaining = opening || days > 0 || stay.advanceOffsetDays > 0 || offTotal > 0
        ? Math.round((advanceGross - stay.advanceOffsetDays) * 2) / 2
        : null;
      note = stay.advanceOffsetDays > 0
        ? `預假為欠部隊假；已以留守抵銷 ${stay.advanceOffsetDays} 日，剩餘欄顯示目前欠假日數`
        : '預假為欠部隊假，剩餘欄顯示目前欠假日數';
      if (stay.advanceOffsetDays > 0) staybehindAdjustDays = stay.advanceOffsetDays;
      if (offTotal > 0) note = `${note}；已用慰／補／榮折抵 ${offTotal} 日`;
    } else if (t === 'COMPENSATORY' && stay.compensatoryCreditDays > 0) {
      remaining = Math.round(((q.quota ?? 0) + stay.compensatoryCreditDays - days) * 2) / 2;
      note = `含留守新增補假 ${stay.compensatoryCreditDays} 日（留守 ${stay.staybehindDays} 日${stay.advanceOffsetDays > 0 ? `，先抵預假 ${stay.advanceOffsetDays} 日` : ''}）`;
      staybehindAdjustDays = stay.compensatoryCreditDays;
    } else if (q.quota !== null) {
      remaining = Math.round((q.quota - days) * 2) / 2;
    } else if (!q.insufficientProfile && !opening && (t === 'COMPENSATORY' || (t === 'COMFORT' && input.year <= MANUAL_OPENING_COMFORT_MAX_YEAR))) {
      note = '此年度無期初額度資料';
    }

    if (outHours > 0) note = `${note ? `${note}；` : ''}按時數出去共 ${outHours} 小時（每滿 4 小時算 0.5 日，已含在「已用」；公假不扣假）`;
    else if (fragOf(t) > 0) note = `${note ? `${note}；` : ''}已用含零碎假折算 ${fragOf(t)} 日（每滿 4 小時先扣 0.5 日，月底月結入帳）`;
    rows.push({
      leaveType: t, label: LEAVE_TYPES[t].label, usedDays: days, opening: openingVal, remaining, note,
      ...(q.insufficientProfile ? { insufficientProfile: true } : {}),
      ...(staybehindAdjustDays !== undefined ? { staybehindAdjustDays } : {}),
      sources,
    });
  }

  // 家庭照顧假、身心調適假用了一起扣事假 7 日；身心調適假剩餘不超過事假剩餘
  const personalRow = rows.find((r) => r.leaveType === 'PERSONAL');
  if (personalRow && personalRow.remaining !== null) {
    const mergedUsed = rows.filter((r) => MERGED_INTO_PERSONAL.includes(r.leaveType)).reduce((a, r) => a + r.usedDays, 0);
    personalRow.remaining = Math.round((personalRow.remaining - mergedUsed) * 2) / 2;
    if (mergedUsed > 0) personalRow.note = `${personalRow.note}（含家庭照顧／身心調適 ${mergedUsed} 日）`;
    for (const r of rows.filter((x) => MERGED_INTO_PERSONAL.includes(x.leaveType))) {
      r.remaining = r.remaining === null ? personalRow.remaining : Math.min(r.remaining, personalRow.remaining);
      r.note = `與事假共用 7 日${r.note && r.note !== '後台尚未設定額度' ? `；${r.note}` : ''}`;
    }
  }

  // 任何有額度的假別用超（剩餘為負）＝多放的假，自動改記入預假欠假；該假別剩餘顯示 0（家照／身心跟著事假）
  const compRow = rows.find((r) => r.leaveType === 'COMPENSATORY');
  const advRow = rows.find((r) => r.leaveType === 'ADVANCE');
  let foldedDebt = 0;
  for (const r of rows) {
    if (r.leaveType === 'ADVANCE' || r.remaining === null || r.remaining >= 0) continue;
    if (MERGED_INTO_PERSONAL.includes(r.leaveType)) { r.remaining = 0; continue; }
    const over = -r.remaining;
    r.remaining = 0;
    r.note = `${r.note ? `${r.note}；` : ''}${r.label}多用 ${over} 日，已改記為欠預假`;
    if (r.leaveType === 'COMPENSATORY') foldedDebt = over;
    if (advRow) {
      advRow.remaining = Math.round(((advRow.remaining ?? 0) + over) * 2) / 2;
      advRow.note = `${advRow.note}；含${r.label}多用 ${over} 日`;
    }
  }
  const advUsed = advRow?.usedDays ?? 0;
  const compAdvance: CompAdvanceLedger = {
    compOpening: opening?.compensatory ?? 0,
    stayDays: stay.staybehindDays,
    compUsed: compRow?.usedDays ?? 0,
    advOpening: opening?.advanceDebt ?? 0,
    advUsed,
    net: Math.round(((compRow?.remaining ?? 0) - (advRow?.remaining ?? 0)) * 2) / 2,
    foldedDebt,
  };

  return {
    year: input.year,
    compAdvance,
    rows,
    totalUsedDays: rows.reduce((a, r) => Math.round((a + r.usedDays) * 2) / 2, 0),
    hasOpening: opening !== null,
    openingApproved: opening?.isApproved ?? false,
    staybehind: stay,
  };
}

/** 年度切換器可選年份：台灣時間當年、往年（至少前兩年）∪ 資料中出現的所有年份 */
export function availableYears(dataYears: readonly number[], currentYear: number = currentYearTaipei()): number[] {
  const set = new Set<number>([currentYear - 2, currentYear - 1, currentYear, ...dataYears]);
  return [...set].filter((y) => isValidYear(y)).sort((a, b) => a - b);
}

/** 「我的存摺」年度選項下限：2024、2025 不列入年度選項（不刪資料庫既有紀錄） */
export const WALLET_OPTION_MIN_YEAR = 2026;

export type WalletYearSlotPosition = 'PREV' | 'CURRENT' | 'NEXT';

export interface WalletYearSlot {
  position: WalletYearSlotPosition;
  relativeLabel: '去年' | '今年' | '明年';
  /** 小於 2026（如 2024、2025）時為 null，該格留空不顯示年份 */
  year: number | null;
  /** 顯示文字，例如「2026 今年」、「2027 明年」；留空時為空字串 */
  displayLabel: string;
}

/**
 * 依網路取得並換算為台灣時間之「今年（currentTaipeiYear）」，動態產生固定三格「去年｜今年｜明年」：
 * - 不寫死當年或月份；跨入新年度 1/1 自動整體往後推一年。
 * - 小於 2026（如 2024、2025）不列入選項，對應格子留空（year: null）。
 *   例：2026 年 → [留空, "2026 今年", "2027 明年"]；
 *       2027/1/1 起 → ["2026 去年", "2027 今年", "2028 明年"]；
 *       2028/1/1 起 → ["2027 去年", "2028 今年", "2029 明年"]，依此無限延伸。
 */
export function buildWalletThreeYearSlots(
  currentTaipeiYear: number,
): readonly [WalletYearSlot, WalletYearSlot, WalletYearSlot] {
  const mk = (
    position: WalletYearSlotPosition,
    relativeLabel: '去年' | '今年' | '明年',
    candidateYear: number,
  ): WalletYearSlot => {
    if (!isValidYear(candidateYear) || candidateYear < WALLET_OPTION_MIN_YEAR) {
      return { position, relativeLabel, year: null, displayLabel: '' };
    }
    return {
      position,
      relativeLabel,
      year: candidateYear,
      displayLabel: `${candidateYear} ${relativeLabel}`,
    };
  };

  return [
    mk('PREV', '去年', currentTaipeiYear - 1),
    mk('CURRENT', '今年', currentTaipeiYear),
    mk('NEXT', '明年', currentTaipeiYear + 1),
  ] as const;
}
