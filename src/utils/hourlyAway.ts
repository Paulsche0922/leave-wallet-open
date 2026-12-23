/**
 * 「只出去幾小時（會回營）」與「整天不在營」的分辨：
 * 幾小時的假起訖在同一天；整天／半日假的收假時間一定落在隔天以後。
 */
export const HOURLY_AWAY_LABEL = '只出去幾小時（會回來）';

export function isHourlyAway(s: { startAt?: string | null; endAt?: string | null }): boolean {
  if (!s.startAt || !s.endAt || s.startAt.slice(0, 10) !== s.endAt.slice(0, 10)) return false;
  const hours = (Date.parse(s.endAt) - Date.parse(s.startAt)) / 3_600_000;
  return hours > 0 && hours <= 12;
}

export const hourlyClock = (s: { startAt?: string | null; endAt?: string | null }): string =>
  `${(s.startAt ?? '').slice(11, 16)}～${(s.endAt ?? '').slice(11, 16)}`;

/** 事由看起來是「出去辦個事就回來」：提醒本人與審核人再確認一次 */
export const looksLikeShortErrand = (reason: string): boolean => /洽公|看診|就醫|回診|辦事|辦理|送件|開會|回營|小時/.test(reason);

interface DatedSlot {
  id: string; mode: string; personId: string; personDisplayName: string; department: string;
  leaveStartDate: string | null; startAt: string | null; endAt: string | null;
}

/** 這筆是不是「ymd 那天只出去幾小時」 */
export const hourlyOn = (s: DatedSlot, ymd: string): boolean => s.mode === 'LEAVE' && s.leaveStartDate === ymd && isHourlyAway(s);
