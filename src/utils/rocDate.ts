import type { YMD } from '../types/models';
import { dowLabel, isValidYmd } from './taipeiTime';

export const ROC_OFFSET = 1911;

/** 2024-07-01 → 民國 113 年 7 月 1 日（一）＝西元 2024/07/01 */
export function rocDateText(d: YMD): string {
  if (!isValidYmd(d)) return '';
  const [y, m, day] = d.split('-').map(Number);
  return `民國 ${y - ROC_OFFSET} 年 ${m} 月 ${day} 日（${dowLabel(d)}）＝西元 ${d.replace(/-/g, '/')}`;
}

export interface DateParts { y: string; m: string; d: string }

export function splitYmd(v: YMD): DateParts {
  return isValidYmd(v) ? { y: v.slice(0, 4), m: v.slice(5, 7), d: v.slice(8, 10) } : { y: '', m: '', d: '' };
}

/** 年月日都選了、而且真的有這一天才回傳日期；否則回傳空字串（不替人猜日期） */
export function joinYmd(p: DateParts): YMD {
  const v = `${p.y}-${p.m}-${p.d}`;
  return isValidYmd(v) ? v : '';
}

/** 那個月有幾天；年或月還沒選時先給 31（2 月未選年給 29） */
export function daysInParts(p: DateParts): number {
  if (!p.m) return 31;
  return new Date(Date.UTC(p.y ? Number(p.y) : 2024, Number(p.m), 0)).getUTCDate();
}
