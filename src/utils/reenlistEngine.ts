import type { AbsencePeriod, ServiceType, YMD } from '../types/models';
import { addDaysYmd, isValidYmd } from './taipeiTime';

/** 「有沒有退伍後再入營」的填答；answer 為 null 代表還沒選 */
export interface ReenlistAnswer {
  answer: 'NO' | 'YES' | null;
  /** 第一次退伍日（最後在營那天） */
  dischargeDate: YMD;
  /** 再入營生效日 */
  reentryDate: YMD;
}

export const emptyReenlist = (): ReenlistAnswer => ({ answer: null, dischargeDate: '', reentryDate: '' });

/**
 * 年資從「第一次志願役生效日」起算，退伍～再入營中間不在營的期間扣掉。
 * 退伍隔天就再入營（沒有空窗）→ 沒有要扣的期間，回傳 null。
 */
export function reenlistBreak(a: ReenlistAnswer, id = 'REENLIST'): AbsencePeriod | null {
  if (a.answer !== 'YES' || !isValidYmd(a.dischargeDate) || !isValidYmd(a.reentryDate)) return null;
  const startDate = addDaysYmd(a.dischargeDate, 1);
  const endDate = addDaysYmd(a.reentryDate, -1);
  if (endDate < startDate) return null;
  return { id, kind: 'SUSPENSION_BREAK', startDate, endDate, returnDate: a.reentryDate, note: '' };
}

/** 只換掉第一段「退伍再入營中斷」，受訓、留停等其他期間原封不動；沒改就保持原樣 */
export function mergeReenlist(periods: readonly AbsencePeriod[], next: AbsencePeriod | null): AbsencePeriod[] {
  const old = periods.find((p) => p.kind === 'SUSPENSION_BREAK');
  if (old && next && old.startDate === next.startDate && old.endDate === next.endDate) return [...periods];
  const rest = periods.filter((p) => p !== old);
  return next ? [{ ...next, id: old?.id ?? next.id }, ...rest] : rest;
}

/** 已存的中斷期間還原成填答（修正年資時帶回畫面） */
export function reenlistFromBreak(p: AbsencePeriod | undefined): ReenlistAnswer {
  if (!p) return { ...emptyReenlist(), answer: 'NO' };
  return { answer: 'YES', dischargeDate: addDaysYmd(p.startDate, -1), reentryDate: p.returnDate || addDaysYmd(p.endDate, 1) };
}

export function validateReenlist(a: ReenlistAnswer, serviceType: ServiceType, commissionDate: YMD | null): string[] {
  if (serviceType !== 'VOLUNTEER' || a.answer === 'NO') return [];
  if (a.answer === null) return ['請點選「有沒有退伍後再入營」'];
  if (!isValidYmd(a.dischargeDate)) return ['請填「第一次退伍日」'];
  if (!isValidYmd(a.reentryDate)) return ['請填「再入營生效日」'];
  const e: string[] = [];
  if (a.reentryDate <= a.dischargeDate) e.push('再入營生效日要在第一次退伍日之後');
  if (commissionDate && commissionDate >= a.dischargeDate) {
    e.push('生效日要填「第一次」志願役的日期（退伍前那次），不是再入營那天');
  }
  return e;
}
