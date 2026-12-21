import type { Activation } from '../types/models';
import { formatTaipeiDateTime } from './taipeiTime';
import { inviteLink } from './inviteLink';

export const SHARED_INVITE_MAX_HOURS = 168;
const HOUR = 3_600_000;

/** 目前有效的全連共用邀請碼（到期、註銷就不算），新的在前 */
export function activeSharedInvites(acts: Activation[], nowMs: number): Activation[] {
  return acts.filter((a) => a.type === 'SHARED_REGISTER' && !a.revoked && a.expiresAtMs > nowMs)
    .sort((x, y) => y.expiresAtMs - x.expiresAtMs);
}

/** 剩餘時間大字：3 天 4 小時／5 小時 20 分／12 分鐘 */
export function remainingText(expiresAtMs: number, nowMs: number): string {
  const min = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 60_000));
  const d = Math.floor(min / 1440); const h = Math.floor((min % 1440) / 60); const m = min % 60;
  if (d > 0) return `${d} 天${h ? ` ${h} 小時` : ''}`;
  if (h > 0) return `${h} 小時${m ? ` ${m} 分` : ''}`;
  return `${m} 分鐘`;
}

/** 自選截止時間（台灣時間 YYYY-MM-DDTHH:mm）→ 有效小時數；至少 1 小時後、最長 7 天 */
export function hoursUntil(local: string, nowMs: number): { hours: number | null; error: string | null } {
  const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ? Date.parse(`${local}:00+08:00`) : NaN;
  if (Number.isNaN(t)) return { hours: null, error: '請選失效的日期和時間' };
  const hours = (t - nowMs) / HOUR;
  if (hours < 1) return { hours: null, error: '失效時間至少要在 1 小時後' };
  if (hours > SHARED_INVITE_MAX_HOURS) return { hours: null, error: '最長只能設 7 天' };
  return { hours, error: null };
}

/** 貼到群組的文字 */
export function sharedInviteText(origin: string, a: Pick<Activation, 'code' | 'expiresAtMs'>): string {
  return [
    '【休假存摺】全連共用邀請碼',
    `邀請碼：${a.code}`,
    `使用期限：${formatTaipeiDateTime(a.expiresAtMs)} 前（時間到自動失效）`,
    `👉 點這裡開通：${inviteLink(origin, a.code)}`,
    '大家都用同一組碼。點連結 → 填自己的手機 → 自設密碼 → 填基本資料，就完成了。',
    '已經開通過的人不用再開，直接登入即可。',
  ].join('\n');
}
