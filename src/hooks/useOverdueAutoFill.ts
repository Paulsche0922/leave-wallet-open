import { useEffect, useMemo, useState } from 'react';
import { db } from '../config/firebase';
import type { RuleStatusMap } from '../constants/leaveRulesHelp';
import { useHonorGrants } from '../services/honorGrantService';
import { useAdvanceOffsets } from '../services/advanceOffsetService';
import { finalApproveWeeklySchedule, passInitialReview, scheduleSyncId } from '../services/leaveApprovalService';
import type { RollcallLeaveSyncDoc } from '../services/rollcallSyncContract';
import { submitWeeklyLeaveReport } from '../services/weeklyScheduleService';
import type {
  AccountRole, LeaveAllocation, LeaveRecord, Personnel, Punishment, WeeklyScheduleEntry, YMD,
} from '../types/models';
import { heldFromSchedules, isOverdueUnreported, planAutoFallback } from '../utils/autoLeaveFallbackEngine';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../utils/effectiveProfileResolver';
import { summarizePunishments } from '../utils/punishmentEngine';
import { computeDischarge } from '../utils/separationAndDischargeEngine';
import { buildWalletYear } from '../utils/walletEngine';
import { validateAndApplyLeaveReport } from '../utils/weeklyScheduleEngine';
import { useAllHistory, useAllOpenings } from './useLedger';

export interface OverduePlan { entry: WeeklyScheduleEntry; updated: WeeklyScheduleEntry | null; allocations: LeaveAllocation[]; issues: string[] }

export interface OverdueData {
  today: YMD;
  rules: RuleStatusMap;
  people: readonly Personnel[];
  schedules: readonly WeeklyScheduleEntry[];
  records: readonly LeaveRecord[];
  punishments: readonly Punishment[];
}

/** 每 5 分鐘重算一次「現在時間」，讓 24 小時期限到了自動觸發 */
export function useNowTick(ms = 5 * 60000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** 已核定、超過 24 小時仍未回報假別者：依「慰 ➔ 補 ➔ 榮 ➔ 預假」算出要扣的假 */
export function useOverdueAutoFillPlans(d: OverdueData, nowMs: number): { loading: boolean; plans: OverduePlan[] } {
  const openings = useAllOpenings(true);
  const history = useAllHistory(true);
  const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const { today, rules, people, schedules, records, punishments } = d;
  const plans = useMemo<OverduePlan[]>(() => {
    const personMap = new Map(people.map((p) => [p.personId, p]));
    return schedules.filter((s) => isOverdueUnreported(s, today, nowMs)).map((entry) => {
      const person = personMap.get(entry.personId);
      if (!person) return { entry, updated: null, allocations: [], issues: ['找不到人員資料'] };
      const eff = resolveEffectiveProfile(person);
      const walletForYear = (y: number) => {
        const op = openings.data.find((o) => o.personId === person.personId && o.year === y) ?? null;
        return buildWalletYear({ honorGrants, advanceOffsets,
          personId: person.personId, year: y, history: history.data, records, schedules,
          opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: eff.isIndigenous, rules,
          returnResetDate: person.returnResetDate ?? null, person,
        });
      };
      const wallet = walletForYear(entry.year);
      const rem = (t: string) => wallet.rows.find((r) => r.leaveType === t)?.remaining ?? null;
      const myPuns = punishments.filter((p) => p.personId === person.personId);
      const lock = computeDischarge({
        today, expectedDischargeDate: eff.expectedDischargeDate || null, comfortRemaining: rem('COMFORT') ?? 0,
        compensatory: rem('COMPENSATORY') ?? 0, honor: rem('HONOR') ?? 0, advanceDebt: rem('ADVANCE') ?? 0,
        unexecutedConfinementDays: summarizePunishments(myPuns, today).unexecutedConfinementDays, rules,
      }).lockAdvanceLeave;
      const plan = planAutoFallback({
        nonRegularDays: entry.nonRegularDays, remainingOf: rem, heldOf: heldFromSchedules(schedules, person.personId, entry.id),
        advanceLocked: lock, confinementApplied: entry.confinementApplied, profileApproved: eff.isApproved,
      });
      if (plan.issues.length) return { entry, updated: null, allocations: [], issues: plan.issues };
      const { updated, errors } = validateAndApplyLeaveReport({
        entry, person, allocations: plan.allocations, restoreEarlyLeave: entry.restoreEarlyLeave,
        wallet, walletForYear, lockAdvanceLeave: lock,
      });
      return { entry, updated, allocations: plan.allocations, issues: errors };
    });
  }, [people, schedules, records, punishments, openings.data, history.data, rules, today, honorGrants, advanceOffsets, nowMs]);
  return { loading: openings.loading || history.loading, plans };
}

export interface RunOverdueCtx {
  actor: { uid: string; role: AccountRole };
  commanderDelegating: boolean;
  people: readonly Personnel[];
  records: readonly LeaveRecord[];
  punishments: readonly Punishment[];
  syncDocs: readonly RollcallLeaveSyncDoc[];
}

/** 連長（或代理複審之管理者）：直接核定扣假；假參：登記後送連長複審 */
export async function runOverdueAutoFill(ready: readonly OverduePlan[], ctx: RunOverdueCtx): Promise<{ ok: number; fails: string[] }> {
  const canFinal = ctx.actor.role === 'commander' || (ctx.actor.role === 'manager' && ctx.commanderDelegating);
  let ok = 0;
  const fails: string[] = [];
  for (const p of ready) {
    if (!p.updated) continue;
    try {
      if (canFinal) {
        await finalApproveWeeklySchedule(db, {
          entry: { ...p.updated, status: p.entry.status }, actor: ctx.actor, commanderDelegating: ctx.commanderDelegating, directOverride: true,
          person: ctx.people.find((x) => x.personId === p.entry.personId) ?? null, existingRecords: ctx.records,
          existingPunishments: ctx.punishments, existingSync: ctx.syncDocs.find((d) => d.syncId === scheduleSyncId(p.entry.id)) ?? null,
        });
      } else {
        await submitWeeklyLeaveReport(db, p.updated, ctx.actor.uid, false);
        await passInitialReview(db, p.updated, ctx.actor.uid);
      }
      ok++;
    } catch (e) { fails.push(`${p.entry.personDisplayName}：${(e as Error).message}`); }
  }
  return { ok, fails };
}
