import type { AccountRole, Punishment, PunishmentType, YMD } from '../types/models';
import { addDaysYmd, daysBetween, isValidYmd } from './taipeiTime';

/**
 * 連長三級懲處引擎（SPEC §5.1）。只有 commander 可下達／解除，必填事由。
 * 本階段完成「下達／解除／存摺顯示」；扣 0.5 日折抵於 Phase 3 與假單流程一起實作。
 */
export interface IssuePunishmentInput {
  personId: string;
  type: PunishmentType;
  startDate: YMD;
  days?: number | null;
  count?: number | null;
  reason: string;
}

export const MAX_PUNISHMENT_DAYS = 360;
export const MAX_CANCEL_EARLY_COUNT = 52;

export function validateIssue(actorRole: AccountRole, input: IssuePunishmentInput): string[] {
  const errs: string[] = [];
  if (actorRole !== 'commander') errs.push('只有連長可以下達處分');
  if (!input.personId) errs.push('未選擇人員');
  if (input.reason.trim().length < 2) errs.push('必須填寫處分事由');
  if (!isValidYmd(input.startDate)) errs.push('起始日格式錯誤');
  if (input.type === 'CANCEL_EARLY_LEAVE') {
    const n = input.count ?? 0;
    if (!Number.isInteger(n) || n < 1 || n > MAX_CANCEL_EARLY_COUNT) errs.push(`取消提早假次數須為 1～${MAX_CANCEL_EARLY_COUNT} 的整數`);
  } else {
    const d = input.days ?? 0;
    if (!Number.isInteger(d) || d < 1 || d > MAX_PUNISHMENT_DAYS) errs.push(`天數須為 1～${MAX_PUNISHMENT_DAYS} 的整數`);
  }
  return errs;
}

export function buildPunishment(id: string, input: IssuePunishmentInput): Punishment {
  const isCount = input.type === 'CANCEL_EARLY_LEAVE';
  const days = isCount ? null : (input.days ?? null);
  return {
    id,
    personId: input.personId,
    type: input.type,
    status: 'ACTIVE',
    reason: input.reason.trim(),
    startDate: input.startDate,
    days,
    endDate: input.type === 'BAN_NIGHTOUT' && days ? addDaysYmd(input.startDate, days - 1) : null,
    count: isCount ? (input.count ?? null) : null,
    remainingCount: isCount ? (input.count ?? null) : null,
    executedDays: 0,
    liftReason: null,
  };
}

export function validateLift(actorRole: AccountRole, p: Punishment, liftReason: string): string[] {
  const errs: string[] = [];
  if (actorRole !== 'commander') errs.push('只有連長可以解除處分');
  if (p.status !== 'ACTIVE') errs.push('此處分已非執行中');
  if (liftReason.trim().length < 2) errs.push('必須填寫解除事由');
  return errs;
}

export interface ActivePunishmentSummary {
  unexecutedConfinementDays: number;
  remainingCancelEarlyLeaveCount: number;
  banNightOutUntil: YMD | null;
  isNightOutBannedToday: boolean;
  activeCount: number;
}

export function summarizePunishments(list: readonly Punishment[], today: YMD): ActivePunishmentSummary {
  const active = list.filter((p) => p.status === 'ACTIVE');
  let confinement = 0;
  let cancelCount = 0;
  let banUntil: YMD | null = null;
  for (const p of active) {
    if (p.type === 'CONFINEMENT') confinement += Math.max(0, (p.days ?? 0) - p.executedDays);
    if (p.type === 'CANCEL_EARLY_LEAVE') cancelCount += Math.max(0, p.remainingCount ?? 0);
    if (p.type === 'BAN_NIGHTOUT' && p.endDate && daysBetween(today, p.endDate) >= 0) {
      if (!banUntil || daysBetween(banUntil, p.endDate) > 0) banUntil = p.endDate;
    }
  }
  const bannedToday = active.some(
    (p) => p.type === 'BAN_NIGHTOUT' && p.endDate !== null && daysBetween(p.startDate, today) >= 0 && daysBetween(today, p.endDate) >= 0,
  );
  return {
    unexecutedConfinementDays: confinement,
    remainingCancelEarlyLeaveCount: cancelCount,
    banNightOutUntil: banUntil,
    isNightOutBannedToday: bannedToday,
    activeCount: active.length,
  };
}
