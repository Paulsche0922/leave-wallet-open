import { useMemo } from 'react'; import { useHonorGrants } from '../services/honorGrantService'; import { compareDepartment } from '../utils/departmentOrder';
import { useAdvanceOffsets } from '../services/advanceOffsetService';
import type { RuleStatusMap } from '../constants/leaveRulesHelp';
import type { CarryIn, CarryoverProposal, Personnel } from '../types/models';
import { carryoverId } from '../utils/annualRolloverEngine';
import { carryTileState, suggestCarryIn, type CarryTileState } from '../utils/carryoverSuggest';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../utils/effectiveProfileResolver';
import { buildWalletYear } from '../utils/walletEngine';
import { personName, useAllHistory, useAllLeaveRecords, useAllOpenings, useAllSchedules } from './useLedger';

export interface CarrySuggestion {
  person: Personnel;
  name: string;
  department: string;
  suggested: CarryIn;
  existing: CarryoverProposal | undefined;
  state: CarryTileState;
}

/** 全連在職人員：依 fromYear 年底存摺試算要帶到下一年的補假／榮譽假／欠預假（人數不限，依名冊動態計算） */
export function useCarryoverSuggestions(people: readonly Personnel[], carryovers: readonly CarryoverProposal[], fromYear: number | null, rules: RuleStatusMap) {
  const history = useAllHistory(true);
  const records = useAllLeaveRecords(true);
  const openings = useAllOpenings(true); const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const schedules = useAllSchedules(true, false);
  const loading = history.loading || records.loading || openings.loading || schedules.loading;

  const items = useMemo<CarrySuggestion[]>(() => {
    if (fromYear === null || loading) return [];
    const byId = new Map(carryovers.map((c) => [c.id, c]));
    return people
      .filter((p) => p.employmentStatus === 'ACTIVE')
      .map((p) => {
        const eff = resolveEffectiveProfile(p);
        const op = openings.data.find((o) => o.personId === p.personId && o.year === fromYear) ?? null;
        const w = buildWalletYear({ honorGrants, advanceOffsets,
          personId: p.personId, year: fromYear, history: history.data, records: records.data, schedules: schedules.data,
          opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: eff.isIndigenous, rules,
          returnResetDate: p.returnResetDate ?? null, person: p,
        });
        const existing = byId.get(carryoverId(p.personId, fromYear));
        return { person: p, name: personName(p), department: eff.department || '未分組', suggested: suggestCarryIn(w), existing, state: carryTileState(existing) };
      })
      .sort((a, b) => compareDepartment(a.department, b.department) || a.name.localeCompare(b.name, 'zh-Hant'));
  }, [people, carryovers, fromYear, rules, loading, history.data, records.data, openings.data, schedules.data, honorGrants, advanceOffsets]);

  return { items, loading, openings: openings.data };
}
