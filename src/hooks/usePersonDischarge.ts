import type { RuleStatusMap } from '../constants/leaveRulesHelp';
import { useAdvanceOffsets } from '../services/advanceOffsetService';
import { useHonorGrants } from '../services/honorGrantService';
import type { Personnel } from '../types/models';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../utils/effectiveProfileResolver';
import { projectUnsettledFragmentDays } from '../utils/fragmentPoolEngine';
import { summarizePunishments } from '../utils/punishmentEngine';
import { computeDischarge, type DischargeResult } from '../utils/separationAndDischargeEngine';
import { buildWalletYear } from '../utils/walletEngine';
import { usePersonSeniorityData } from './useCalendarAndCalculator';
import { usePersonFractionalSettlements, usePersonLedger } from './useLedger';
import { useNetworkTaipeiClock } from './useNetworkTaipeiClock';

/** 某人的退伍核算（與「我的存摺」同一套算法）；資料還在讀時回傳 null */
export function usePersonDischarge(person: Personnel, rules: RuleStatusMap): DischargeResult | null {
  const ledger = usePersonLedger(person.personId);
  const seniority = usePersonSeniorityData(person.personId);
  const settlements = usePersonFractionalSettlements(person.personId);
  const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const { today, currentYear } = useNetworkTaipeiClock();
  if (ledger.loading || seniority.loading) return null;
  const eff = resolveEffectiveProfile(person);
  const op = ledger.openings.find((o) => o.year === currentYear);
  const w = buildWalletYear({
    honorGrants, advanceOffsets, personId: person.personId, year: currentYear, history: ledger.history, records: ledger.records, schedules: ledger.schedules,
    opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: eff.isIndigenous, rules, returnResetDate: person.returnResetDate ?? null,
    person, seniorityRecord: seniority.record,
    fragmentProjectedDays: projectUnsettledFragmentDays({ personId: person.personId, year: currentYear, uptoYearMonth: today.slice(0, 7), records: ledger.records, settlements }),
  });
  const rem = (t: string) => w.rows.find((r) => r.leaveType === t)?.remaining ?? 0;
  return computeDischarge({
    today, expectedDischargeDate: eff.expectedDischargeDate || null, comfortRemaining: rem('COMFORT'), compensatory: rem('COMPENSATORY'),
    honor: rem('HONOR'), advanceDebt: rem('ADVANCE'),
    unexecutedConfinementDays: summarizePunishments(ledger.punishments, today).unexecutedConfinementDays, rules,
  });
}
