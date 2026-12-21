import type { Personnel, PersonSeniorityRecord } from '../types/models';
import { computeComfortLeaveCKPage, type ComfortLeaveCalcResult } from './comfortLeaveEngine';
import { isValidYmd } from './taipeiTime';

/** 手動「設定期初慰假」僅保留至 2026 年（含）；既有資料維持不變 */
export const MANUAL_OPENING_COMFORT_MAX_YEAR = 2026;
/** 2027 年起不再手動設定期初慰假，亦不沿用上年度額度或餘額，一律依個人基本資料與所選年度逐年計算 */
export const AUTO_COMFORT_START_YEAR = 2027;
/** 基本資料不足以計算慰假時之標準提示文字（嚴禁當成 0 日） */
export const INSUFFICIENT_PROFILE_COMFORT_TEXT = '基本資料未齊，暫無法計算';

export interface AnnualComfortQuotaResolution {
  /** null 代表基本資料未齊，暫無法計算（嚴禁當成 0 日） */
  quota: number | null;
  insufficientProfile: boolean;
  note: string | null;
  calc: ComfortLeaveCalcResult | null;
}

/**
 * 共用慰假計算機（CKPage 標準公式）逐年計算個人指定年度（2027 起）之慰勞假額度：
 * - 義務役（已具明確役別 CONSCRIPT）：依法不適用志願役慰勞假，額度為 0 日。
 * - 志願役若缺少有效之任官／志願役生效日（commissionDate）或基本資料缺漏／矛盾：
 *   回傳 quota: null, insufficientProfile: true, note: '基本資料未齊，暫無法計算'（絕不當成 0 日）。
 * - 志願役已填有效生效日但基本資料尚待連長核定（approvedProfile === null）：
 *   依未核定保底規則暫計 0 日，核定後即自動依該年度年資與前一年在職月數計算。
 * - 志願役已核定且具生效日：直接呼叫 computeComfortLeaveCKPage 依 targetYear 逐年獨立核算，不結轉、不沿用上年度額度或餘額。
 */
export function resolvePersonAnnualComfortQuota(opts: {
  year: number;
  person: Pick<Personnel, 'approvalStatus' | 'approvedProfile' | 'submittedProfile'> | null | undefined;
  seniorityRecord?: Pick<PersonSeniorityRecord, 'priorSegments' | 'absencePeriods'> | null;
}): AnnualComfortQuotaResolution {
  const { year, person, seniorityRecord } = opts;
  if (!person) {
    return { quota: null, insufficientProfile: true, note: INSUFFICIENT_PROFILE_COMFORT_TEXT, calc: null };
  }

  const raw = person.approvedProfile ?? person.submittedProfile;
  const isApproved = person.approvedProfile !== null;
  if (!raw || (raw.serviceType !== 'VOLUNTEER' && raw.serviceType !== 'CONSCRIPT')) {
    return { quota: null, insufficientProfile: true, note: INSUFFICIENT_PROFILE_COMFORT_TEXT, calc: null };
  }

  if (raw.serviceType === 'CONSCRIPT') {
    const calc = computeComfortLeaveCKPage({
      targetYear: year,
      serviceType: 'CONSCRIPT',
      commissionDate: null,
    });
    return {
      quota: 0,
      insufficientProfile: false,
      note: isApproved ? '義務役不適用志願役慰勞假' : '基本資料待連長核定（義務役不適用慰勞假）',
      calc,
    };
  }

  // 志願役：必須具備有效之任官／志願役生效日（commissionDate），且不可晚於預計退伍日
  const comm = raw.commissionDate;
  const dis = raw.expectedDischargeDate;
  if (!comm || !isValidYmd(comm) || (dis && isValidYmd(dis) && comm > dis)) {
    const calc = computeComfortLeaveCKPage({
      targetYear: year,
      serviceType: 'VOLUNTEER',
      commissionDate: null,
      priorSegments: seniorityRecord?.priorSegments ?? [],
      absencePeriods: seniorityRecord?.absencePeriods ?? [],
    });
    return {
      quota: null,
      insufficientProfile: true,
      note: INSUFFICIENT_PROFILE_COMFORT_TEXT,
      calc,
    };
  }

  if (!isApproved) {
    return {
      quota: 0,
      insufficientProfile: false,
      note: '基本資料待連長核定，核定前依保底規則以 0 日計',
      calc: null,
    };
  }

  const calc = computeComfortLeaveCKPage({
    targetYear: year,
    serviceType: 'VOLUNTEER',
    commissionDate: comm,
    priorSegments: seniorityRecord?.priorSegments ?? [],
    absencePeriods: seniorityRecord?.absencePeriods ?? [],
  });

  if (!calc.eligible) {
    return {
      quota: calc.finalDays,
      insufficientProfile: false,
      note: calc.ineligibleReason,
      calc,
    };
  }

  const activePart = calc.activeMonths < 12 ? ` × 在職 ${calc.activeMonths}/12 月` : '';
  return {
    quota: calc.finalDays,
    insufficientProfile: false,
    note: `依基本資料計算（截至 ${calc.prevYear} 年底年資 ${calc.seniorityText}・基數 ${calc.baseDays} 日${activePart}）`,
    calc,
  };
}
