import type { AbsenceKind, AbsencePeriod, PriorServiceSegment, ServiceType, YMD } from '../types/models';
import { addDaysYmd, daysBetween, isValidYmd } from './taipeiTime';

/** 國軍慰勞假與國旅卡休假補助費引擎（對齊 CKPage 公式與《國軍軍官士官請假規則》第 3 條：年資算至前年底、1日掛責在職月、半日／一日進位、補助費級距） */

export const ABSENCE_KIND_LABELS: Record<AbsenceKind, string> = {
  TRAINING: '受訓（校班／長訓）',
  HOSPITAL: '疾病休養／住院',
  STUDY_LEAVE: '進修研讀留職',
  PARENTAL_LEAVE: '育嬰留職停薪',
  SUSPENSION_BREAK: '退伍再入營中斷',
};

export const SENIORITY_DEDUCTED_KINDS: ReadonlySet<AbsenceKind> = new Set([
  'PARENTAL_LEAVE',
  'SUSPENSION_BREAK',
]);

export interface ComfortMonthJudgement {
  month: number;
  totalDays: number;
  activeDays: number;
  inactiveDays: number;
  /** 該月只要有 1 天掛責即算在職月 */
  isActiveMonth: boolean;
  reasons: string[];
}

export interface DischargeSimulationSummary {
  dischargeDate: YMD;
  dischargedBeforeTargetYear: boolean;
  inServiceMonthsInTargetYear: number;
  recommendedProratedDays: number;
  recommendedProratedSubsidyNtd: number;
  daysUntilDischargeFromYearStart: number;
  note: string;
}

export interface ComfortLeaveCalcInput {
  targetYear: number;
  serviceType?: ServiceType;
  commissionDate: YMD | null;
  priorSegments?: readonly PriorServiceSegment[];
  absencePeriods?: readonly AbsencePeriod[];
  /** 沙盤試算專用：模擬退伍日期 */
  simulatedDischargeDate?: YMD | null;
}

export interface ComfortLeaveCalcResult {
  targetYear: number;
  prevYear: number;
  eligible: boolean;
  insufficientProfile?: boolean;
  ineligibleReason: string | null;
  /** 步驟 ①：截至前年底累計年資月數 */
  seniorityMonths: number;
  seniorityYearsPart: number;
  seniorityMonthsPart: number;
  seniorityText: string;
  priorServiceMonthsAdded: number;
  deductedBreakMonths: number;
  /** 步驟 ②：對應慰假基數（日） */
  baseDays: number;
  tierLabel: string;
  nextTierHint: string | null;
  /** 步驟 ③：前一年 1～12 月在職／不在職判定 */
  months: ComfortMonthJudgement[];
  activeMonths: number;
  /** 步驟 ④：比例折算與半日／一日進位結果 */
  rawProportionalDays: number;
  finalDays: number;
  roundingRuleText: string;
  /** 步驟 ⑤：當年度預估國旅卡休假補助費（新台幣元） */
  estimatedSubsidyNtd: number;
  subsidyFormulaText: string;
  /** 沙盤退伍模擬結果（若有） */
  dischargeSimulation: DischargeSimulationSummary | null;
}

export function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

/** CKPage dayrule(mmm)：依截至前年底累計年資月數對照慰假基數 */
export function ckDayRule(seniorityMonths: number): { baseDays: number; tierLabel: string; nextTierHint: string | null } {
  const yrs = seniorityMonths / 12;
  if (yrs >= 14) return { baseDays: 30, tierLabel: '滿 14 年以上（30 日基數）', nextTierHint: null };
  if (yrs >= 9) return { baseDays: 28, tierLabel: '滿 9 年未滿 14 年（28 日基數）', nextTierHint: `再滿 ${168 - seniorityMonths} 個月升為 30 日基數` };
  if (yrs >= 6) return { baseDays: 21, tierLabel: '滿 6 年未滿 9 年（21 日基數）', nextTierHint: `再滿 ${108 - seniorityMonths} 個月升為 28 日基數` };
  if (yrs >= 3) return { baseDays: 14, tierLabel: '滿 3 年未滿 6 年（14 日基數）', nextTierHint: `再滿 ${72 - seniorityMonths} 個月升為 21 日基數` };
  return { baseDays: 7, tierLabel: '未滿 3 年（7 日基數）', nextTierHint: `再滿 ${Math.max(1, 36 - seniorityMonths)} 個月升為 14 日基數` };
}

/** CKPage halfday(m)：未滿半日以半日計，超過半日未滿一日以一日計（先消除二進位極小浮點誤差） */
export function ckHalfDayRound(rawDays: number): number {
  if (!Number.isFinite(rawDays) || rawDays <= 0) return 0;
  const clean = Math.round(rawDays * 1e6) / 1e6;
  const whole = Math.floor(clean);
  const frac = clean - whole;
  if (frac > 0.5) return whole + 1;
  if (frac > 0) return whole + 0.5;
  return whole;
}

/** CKPage showmethemoney(m)：國旅卡休假補助費基準表 */
export function ckTravelSubsidyNtd(finalDays: number): { amount: number; formulaText: string } {
  if (finalDays <= 0) return { amount: 0, formulaText: '慰假 0 日 → 補助費 0 元' };
  if (finalDays >= 14) return { amount: 16000, formulaText: '慰假達 14 日以上 → 全額最高補助 16,000 元' };
  if (Math.abs(finalDays - 10.5) < 1e-6) return { amount: 12000, formulaText: '慰假 10.5 日級距基準 → 補助 12,000 元' };
  if (Math.abs(finalDays - 7) < 1e-6) return { amount: 8000, formulaText: '慰假 7 日級距基準 → 補助 8,000 元' };
  if (Math.abs(finalDays - 3.5) < 1e-6) return { amount: 4000, formulaText: '慰假 3.5 日級距基準 → 補助 4,000 元' };
  const amount = Math.round(finalDays * 1143);
  return { amount, formulaText: `${finalDays} 日 × 1,143 元（四捨五入）＝ ${amount.toLocaleString()} 元` };
}

function emptyMonths(prevYear: number, active: boolean, reason?: string): ComfortMonthJudgement[] {
  return Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    const totalDays = daysInMonth(prevYear, month);
    return { month, totalDays, activeDays: active ? totalDays : 0, inactiveDays: active ? 0 : totalDays, isActiveMonth: active, reasons: reason ? [reason] : [] };
  });
}

export function computeComfortLeaveCKPage(input: ComfortLeaveCalcInput): ComfortLeaveCalcResult {
  const { targetYear } = input;
  const prevYear = targetYear - 1;
  const serviceType = input.serviceType ?? 'VOLUNTEER';
  const priorSegments = input.priorSegments ?? [];
  const absencePeriods = input.absencePeriods ?? [];

  if (serviceType === 'CONSCRIPT') {
    return {
      targetYear, prevYear, eligible: false,
      ineligibleReason: '義務役人員不適用志願役慰勞假與補助費（排休適用紅字例假、補假與榮譽假）。',
      seniorityMonths: 0, seniorityYearsPart: 0, seniorityMonthsPart: 0, seniorityText: '0 個月',
      priorServiceMonthsAdded: 0, deductedBreakMonths: 0, baseDays: 0, tierLabel: '義務役不適用', nextTierHint: null,
      months: emptyMonths(prevYear, false, '義務役不計慰假年資'), activeMonths: 0,
      rawProportionalDays: 0, finalDays: 0, roundingRuleText: '不適用',
      estimatedSubsidyNtd: 0, subsidyFormulaText: '義務役不適用補助費', dischargeSimulation: null,
    };
  }

  if (!input.commissionDate || !isValidYmd(input.commissionDate)) {
    return {
      targetYear, prevYear, eligible: false, insufficientProfile: true,
      ineligibleReason: '基本資料未齊，暫無法計算（尚未填寫或核定任官／志願役生效日；可點選「提出年資資料修正」送審）。',
      seniorityMonths: 0, seniorityYearsPart: 0, seniorityMonthsPart: 0, seniorityText: '基本資料未齊',
      priorServiceMonthsAdded: 0, deductedBreakMonths: 0, baseDays: 0, tierLabel: '基本資料未齊，暫無法計算', nextTierHint: null,
      months: emptyMonths(prevYear, false, '基本資料未齊'), activeMonths: 0,
      rawProportionalDays: 0, finalDays: 0, roundingRuleText: '基本資料未齊，暫無法計算',
      estimatedSubsidyNtd: 0, subsidyFormulaText: '基本資料未齊，暫無法計算', dischargeSimulation: null,
    };
  }

  const commYear = Number(input.commissionDate.slice(0, 4));
  const commMonth = Number(input.commissionDate.slice(5, 7));
  const commDay = Number(input.commissionDate.slice(8, 10));

  // 先前服役年資月數（再入營前一春：依 CKPage 只算至月數，不計日數尾數）
  let priorServiceMonthsAdded = 0;
  for (const seg of priorSegments) {
    if (!isValidYmd(seg.startDate) || !isValidYmd(seg.endDate) || seg.startDate > seg.endDate) continue;
    const sY = Number(seg.startDate.slice(0, 4));
    const sM = Number(seg.startDate.slice(5, 7));
    if (sY >= targetYear) continue;
    const clippedEnd = seg.endDate > `${prevYear}-12-31` ? `${prevYear}-12-31` : seg.endDate;
    const eY = Number(clippedEnd.slice(0, 4));
    const eM = Number(clippedEnd.slice(5, 7));
    priorServiceMonthsAdded += Math.max(0, (eY - sY) * 12 + (eM - sM));
  }

  if (commYear >= targetYear && priorServiceMonthsAdded === 0) {
    return {
      targetYear, prevYear, eligible: false,
      ineligibleReason: `${input.commissionDate} 初任（生效年度 ≥ ${targetYear} 年），${targetYear} 當年度尚無慰勞假；自 ${commYear + 1} 年起依前一年在職月數比例核給。`,
      seniorityMonths: 0, seniorityYearsPart: 0, seniorityMonthsPart: 0, seniorityText: '0 個月（初任當年）',
      priorServiceMonthsAdded: 0, deductedBreakMonths: 0, baseDays: 0, tierLabel: '初任當年無慰假', nextTierHint: `${commYear + 1} 年度起按在職月數折算 7 日基數`,
      months: emptyMonths(prevYear, false, `${prevYear} 年尚未任官／生效`), activeMonths: 0,
      rawProportionalDays: 0, finalDays: 0, roundingRuleText: '初任當年 0 日',
      estimatedSubsidyNtd: 0, subsidyFormulaText: '初任當年 0 元', dischargeSimulation: null,
    };
  }

  // 步驟 ①：截至前年底年資月數 = (targetYear - 1 - commYear)*12 + (12 - commMonth) + 先前服役段 - 育嬰留停/中斷月數
  const continuousMonths = commYear >= targetYear ? 0 : Math.max(0, (prevYear - commYear) * 12 + (12 - commMonth));
  let deductedBreakMonths = 0;
  for (const ab of absencePeriods) {
    if (!SENIORITY_DEDUCTED_KINDS.has(ab.kind)) continue;
    if (!isValidYmd(ab.startDate) || !isValidYmd(ab.endDate) || ab.startDate > ab.endDate) continue;
    if (ab.startDate > `${prevYear}-12-31` || ab.endDate < input.commissionDate) continue;
    const effStart = ab.startDate < input.commissionDate ? input.commissionDate : ab.startDate;
    const sY = Number(effStart.slice(0, 4));
    const sM = Number(effStart.slice(5, 7));
    const retDate = ab.returnDate && isValidYmd(ab.returnDate) ? ab.returnDate : addDaysYmd(ab.endDate, 1);
    const rY = Number(retDate.slice(0, 4));
    const rM = Number(retDate.slice(5, 7));
    const deduct = rY >= targetYear
      ? (prevYear - sY) * 12 + (12 - sM)
      : (rY - sY) * 12 + (rM - sM);
    deductedBreakMonths += Math.max(0, deduct);
  }

  const seniorityMonths = Math.max(0, continuousMonths + priorServiceMonthsAdded - deductedBreakMonths);
  const seniorityYearsPart = Math.floor(seniorityMonths / 12);
  const seniorityMonthsPart = seniorityMonths % 12;
  const seniorityText = seniorityYearsPart > 0
    ? `${seniorityYearsPart} 年${seniorityMonthsPart > 0 ? ` ${seniorityMonthsPart} 個月` : ''}（共 ${seniorityMonths} 個月）`
    : `${seniorityMonths} 個月`;

  // 步驟 ②：慰假基數
  const { baseDays, tierLabel, nextTierHint } = ckDayRule(seniorityMonths);

  // 步驟 ③：建立 prevYear 1～12 月逐日在職矩陣（1 = 在職掛責，0 = 不在職）
  const grid: number[][] = Array.from({ length: 13 }, (_, m) =>
    m === 0 ? [] : Array.from({ length: daysInMonth(prevYear, m) + 1 }, () => 0),
  );
  const monthReasons: Set<string>[] = Array.from({ length: 13 }, () => new Set<string>());

  if (commYear < prevYear) {
    for (let m = 1; m <= 12; m++) {
      for (let d = 1; d <= daysInMonth(prevYear, m); d++) grid[m][d] = 1;
    }
  } else if (commYear === prevYear) {
    for (let m = 1; m < commMonth; m++) monthReasons[m].add(`${input.commissionDate} 前尚未任官生效`);
    if (commDay > 1) monthReasons[commMonth].add(`1～${commDay - 1} 日尚未任官生效`);
    for (let m = commMonth; m <= 12; m++) {
      const startD = m === commMonth ? commDay : 1;
      for (let d = startD; d <= daysInMonth(prevYear, m); d++) grid[m][d] = 1;
    }
  }

  // 若前一年有再入營前之先前服役區間，該在營區間亦標記為 1（對應 CKPage p==1）
  const prevStart = `${prevYear}-01-01`;
  const prevEnd = `${prevYear}-12-31`;
  for (const seg of priorSegments) {
    if (!isValidYmd(seg.startDate) || !isValidYmd(seg.endDate) || seg.endDate < prevStart || seg.startDate > prevEnd) continue;
    const cs = seg.startDate < prevStart ? prevStart : seg.startDate;
    const ce = seg.endDate > prevEnd ? prevEnd : seg.endDate;
    const span = daysBetween(cs, ce);
    for (let i = 0; i <= span; i++) {
      const cur = addDaysYmd(cs, i);
      grid[Number(cur.slice(5, 7))][Number(cur.slice(8, 10))] = 1;
    }
  }

  // 扣除前一年所有不在職區間（受訓、住院、進修、育嬰留停、退伍中斷）
  for (const ab of absencePeriods) {
    if (!isValidYmd(ab.startDate) || !isValidYmd(ab.endDate) || ab.startDate > ab.endDate) continue;
    if (ab.endDate < prevStart || ab.startDate > prevEnd) continue;
    const cs = ab.startDate < prevStart ? prevStart : ab.startDate;
    const ce = ab.endDate > prevEnd ? prevEnd : ab.endDate;
    const span = daysBetween(cs, ce);
    const label = `${ABSENCE_KIND_LABELS[ab.kind]}${ab.note ? `（${ab.note}）` : ''}`;
    for (let i = 0; i <= span; i++) {
      const cur = addDaysYmd(cs, i);
      const m = Number(cur.slice(5, 7));
      const d = Number(cur.slice(8, 10));
      grid[m][d] = 0;
      monthReasons[m].add(label);
    }
  }

  const months: ComfortMonthJudgement[] = [];
  let activeMonths = 0;
  for (let m = 1; m <= 12; m++) {
    const totalDays = daysInMonth(prevYear, m);
    let activeDays = 0;
    for (let d = 1; d <= totalDays; d++) if (grid[m][d] === 1) activeDays++;
    const isActiveMonth = activeDays >= 1;
    if (isActiveMonth) activeMonths++;
    months.push({
      month: m,
      totalDays,
      activeDays,
      inactiveDays: totalDays - activeDays,
      isActiveMonth,
      reasons: [...monthReasons[m]],
    });
  }

  // 步驟 ④：比例折算與進位
  const rawProportionalDays = Math.round(((baseDays * activeMonths) / 12) * 10000) / 10000;
  const finalDays = ckHalfDayRound((baseDays * activeMonths) / 12);
  const roundingRuleText = Math.abs(finalDays - rawProportionalDays) < 1e-6
    ? `${baseDays} 日 × ${activeMonths}/12 ＝ ${finalDays} 日（整除免進位）`
    : `${baseDays} 日 × ${activeMonths}/12 ＝ ${rawProportionalDays} 日 → 進位為 ${finalDays} 日（未滿半日以半日計、逾半日以一日計）`;

  // 步驟 ⑤：國旅卡休假補助費
  const sub = ckTravelSubsidyNtd(finalDays);

  // 沙盤退伍模擬（純試算參考，不改動正式核定規則）
  let dischargeSimulation: DischargeSimulationSummary | null = null;
  if (input.simulatedDischargeDate && isValidYmd(input.simulatedDischargeDate)) {
    const dd = input.simulatedDischargeDate;
    if (dd < `${targetYear}-01-01`) {
      dischargeSimulation = {
        dischargeDate: dd,
        dischargedBeforeTargetYear: true,
        inServiceMonthsInTargetYear: 0,
        recommendedProratedDays: 0,
        recommendedProratedSubsidyNtd: 0,
        daysUntilDischargeFromYearStart: 0,
        note: `模擬退伍日 ${dd} 早於 ${targetYear}/01/01，${targetYear} 年度不在營，慰假 0 日、補助費 0 元。`,
      };
    } else if (dd <= `${targetYear}-12-31`) {
      const mInYear = Number(dd.slice(5, 7));
      // 使用者確認：退伍當年慰假可休滿全年核定日數，不按在職月數折算
      const recDays = finalDays;
      const recSub = sub.amount;
      const span = daysBetween(`${targetYear}-01-01`, dd) + 1;
      dischargeSimulation = {
        dischargeDate: dd,
        dischargedBeforeTargetYear: false,
        inServiceMonthsInTargetYear: mInYear,
        recommendedProratedDays: recDays,
        recommendedProratedSubsidyNtd: recSub,
        daysUntilDischargeFromYearStart: span,
        note: `模擬於 ${dd} 退伍：退伍當年慰假不按比例折算，可休滿 ${finalDays} 日（補助 ${sub.amount.toLocaleString()} 元），須於退伍生效前排休完畢並完成刷卡核銷。`,
      };
    }
  }

  return {
    targetYear,
    prevYear,
    eligible: true,
    ineligibleReason: null,
    seniorityMonths,
    seniorityYearsPart,
    seniorityMonthsPart,
    seniorityText,
    priorServiceMonthsAdded,
    deductedBreakMonths,
    baseDays,
    tierLabel,
    nextTierHint,
    months,
    activeMonths,
    rawProportionalDays,
    finalDays,
    roundingRuleText,
    estimatedSubsidyNtd: sub.amount,
    subsidyFormulaText: sub.formulaText,
    dischargeSimulation,
  };
}
