import { differenceInCalendarDays, parseISO } from 'date-fns';

/** 第 4 季（10/1～12/31）且當年度慰勞假還有剩 ➔ 回傳提醒資訊；其他時間或已休完回傳 null */
export function comfortYearEndReminder(year: number, remaining: number | null, today: string): { remaining: number; daysLeft: number } | null {
  if (remaining === null || remaining <= 0) return null;
  if (Number(today.slice(0, 4)) !== year || Number(today.slice(5, 7)) < 10) return null;
  return { remaining, daysLeft: differenceInCalendarDays(parseISO(`${year}-12-31`), parseISO(today)) + 1 };
}
