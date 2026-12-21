import type { WalletDemand } from './walletDemand';
import { LEAVE_TYPES } from '../constants/leaveTypes';
import type { LeaveType } from '../types/models';

/** 回報假別順序：先用完慰假、補假、榮譽假，才能用預假或事假 */
export const SAVINGS_FIRST: readonly LeaveType[] = ['COMFORT', 'COMPENSATORY', 'HONOR'];
export const GATED_AFTER_SAVINGS: readonly LeaveType[] = ['ADVANCE', 'PERSONAL'];

const half = (n: number) => Math.round(n * 2) / 2;

/** 事假、家庭照顧假、身心調適假共用每年 7 日事假額度（存摺「事假」剩餘＝三種合計後剩下的） */
export const SHARED_PERSONAL_TYPES: readonly LeaveType[] = ['PERSONAL', 'FAMILY_CARE', 'MENTAL_HEALTH'];

/** 額度不夠時超過的日數自動改記預假（欠部隊，之後要還）；觸發退伍欠假警告者預假已鎖，只能擋下 */
export const OVER_TO_ADVANCE = '超過的日數會自動改記預假（欠部隊，之後要還）';
export const OVER_LOCKED = '已觸發退伍欠假警告、預假已鎖，超過額度不能改記預假，請改選其他假別或減少天數';

/** 本次各假別合計：事假＋家庭照顧＋身心調適加總不得超過事假共用剩餘 */
export function sharedPersonalOverdraft(used: ReadonlyMap<LeaveType, number>, remainingOf: (t: LeaveType) => number | null): string | null {
  const rem = remainingOf('PERSONAL');
  const types = SHARED_PERSONAL_TYPES.filter((t) => (used.get(t) ?? 0) > 0);
  const sum = half(types.reduce((a, t) => a + (used.get(t) ?? 0), 0));
  if (rem === null || types.length < 2 || sum <= rem + 1e-6) return null;
  return `${types.map((t) => LEAVE_TYPES[t].label).join('＋')}共用事假 7 日，只剩 ${Math.max(0, rem)} 日，卻要用 ${sum} 日；超過的 ${half(sum - Math.max(0, rem))} 日改記預假（欠部隊）`;
}

/**
 * 本次填了預假或事假時，若慰假／補假／榮譽假扣掉本次所填後仍有剩，回傳錯誤訊息；否則 null。
 * remainingOf：存摺目前剩餘（未含本次所填；null 視為 0，例如身分未核定）
 */
export function savingsOrderIssue(
  allocations: readonly WalletDemand[],
  remainingOf: (t: LeaveType) => number | null,
): string | null {
  if (!allocations.some((a) => GATED_AFTER_SAVINGS.includes(a.leaveType) && !a.hourly)) return null;
  const used = (t: LeaveType) => allocations.filter((a) => a.leaveType === t).reduce((s, a) => s + a.days, 0);
  const left = SAVINGS_FIRST
    .map((t) => ({ t, n: half((remainingOf(t) ?? 0) - used(t)) }))
    .filter((x) => x.n > 0);
  if (!left.length) return null;
  const gated = GATED_AFTER_SAVINGS.filter((t) => allocations.some((a) => a.leaveType === t && a.days > 0 && !a.hourly)).map((t) => LEAVE_TYPES[t].label).join('、');
  return `還有${left.map((x) => `${LEAVE_TYPES[x.t].label} ${x.n} 日`).join('、')}可用，須先用完慰假、補假、榮譽假才能用${gated}`;
}

/** 其他假別（事假、病假、婚、喪、歲時祭儀…）在選單上顯示還剩幾天；沒有固定額度的寫「依事由核給」 */
export function otherLeaveRemainText(rows: readonly { leaveType: LeaveType; remaining: number | null; note: string | null }[], t: LeaveType): string {
  const r = rows.find((x) => x.leaveType === t);
  if (r && r.remaining !== null) return `剩 ${Math.max(0, r.remaining)} 日`;
  if (r?.note) return r.note;
  return '依事由核給';
}

/**
 * 額度超用：本次（含同人其他待審單）各假別合計不得超過存摺剩餘。
 * 預假（欠部隊假）不設上限；沒有固定額度（依事由核給，remaining 為 null）者不檢查。
 */
export function balanceOverdraftIssue(
  allocations: readonly WalletDemand[],
  remainingOf: (t: LeaveType) => number | null,
): string | null {
  const used = new Map<LeaveType, number>();
  for (const a of allocations) used.set(a.leaveType, half((used.get(a.leaveType) ?? 0) + a.days));
  // 零碎時數：同假別合計，未滿 4 小時也先預留 0.5 日（沒有額度就不能請，要改用下一個假別或預假）
  const hours = new Map<LeaveType, number>();
  for (const a of allocations) if ((a.fractionalHours ?? 0) > 0 && a.days === 0) hours.set(a.leaveType, (hours.get(a.leaveType) ?? 0) + a.fractionalHours!);
  const dayPart = new Map(used);
  for (const [t, h] of hours) used.set(t, half((used.get(t) ?? 0) + Math.ceil(h / 4) * 0.5));
  const over: string[] = [];
  for (const [t, n] of used) {
    if (t === 'ADVANCE' || n <= 0) continue;
    const rem = remainingOf(t) ?? (SAVINGS_FIRST.includes(t) ? 0 : null);
    if (rem !== null && n > rem + 1e-6) {
      const h = hours.get(t) ?? 0;
      const why = h > 0 ? `（整日 ${dayPart.get(t) ?? 0} 日＋零碎 ${h} 小時先預留 ${Math.ceil(h / 4) * 0.5} 日；零碎含已核准、還沒月結的）` : '';
      over.push(`${LEAVE_TYPES[t].label}只剩 ${Math.max(0, rem)} 日，卻要用 ${n} 日${why}，超過的 ${half(n - Math.max(0, rem))} 日改記預假`);
    }
  }
  const shared = sharedPersonalOverdraft(used, remainingOf);
  if (shared) over.push(shared);
  return over.length ? over.join('；') : null;
}

/** 存摺最後核對：額度超用會自動改記預假（只有預假被退伍欠假警告鎖住時才擋），再檢查用假順序 */
export function walletIssue(
  allocations: readonly WalletDemand[],
  remainingOf: (t: LeaveType) => number | null,
  opts: { lockAdvance?: boolean } = {},
): string | null {
  const over = opts.lockAdvance ? balanceOverdraftIssue(allocations, remainingOf) : null;
  return (over ? `${over}（${OVER_LOCKED}）` : null) ?? savingsOrderIssue(allocations, remainingOf);
}
