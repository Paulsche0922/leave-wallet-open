import { useMemo } from 'react';
import type { RuleStatusMap } from '../constants/leaveRulesHelp';
import type { CarryoverProposal, LeaveType, OpeningBalance, Personnel } from '../types/models';
import type { HistoryProposal } from '../services/historyProposalService';
import { useHonorGrants } from '../services/honorGrantService';
import { useAdvanceOffsets } from '../services/advanceOffsetService';
import { carryoverId, openingId } from '../utils/annualRolloverEngine';
import { compareDepartment } from '../utils/departmentOrder';
import { resolveEffectiveOpening, resolveEffectiveProfile, type EffectiveOpening } from '../utils/effectiveProfileResolver';
import { currentRemaining, entryState, OPENING_ENTRY_BASIS, otherTypesFor, type EntryState, type RemainingInput } from '../utils/openingEntryEngine';
import { summaryId } from '../utils/historyLedgerEngine';
import { buildWalletYear, type WalletYear } from '../utils/walletEngine';
import { personName, useAllHistory, useAllLeaveRecords, useAllOpenings, useAllSchedules } from './useLedger';

export interface OpeningEntryRow {
  person: Personnel;
  name: string;
  department: string;
  opening: OpeningBalance | null;
  proposal: CarryoverProposal | null;
  state: EntryState;
  /** App 目前存摺剩餘（依已核定期初計算） */
  now: RemainingInput;
  build: (op: EffectiveOpening | null) => WalletYear;
  /** 其他假別：要列出的假別、App 目前已用、扣掉補登後的正式假單已用、目前年度合計補登、額度 */
  otherTypes: ReturnType<typeof otherTypesFor>;
  used: Partial<Record<LeaveType, number>>;
  formalUsed: Partial<Record<LeaveType, number>>;
  summaryDays: Partial<Record<LeaveType, number | null>>;
  quota: Partial<Record<LeaveType, number | null>>;
  /** 假參送來、待連長核定的期初補登單 */
  historyPending: HistoryProposal[];
}

/** 期初假數填報：全連在職人員（人數不限，依名冊動態）＋各自目前存摺剩餘與期初審核狀態 */
export function useOpeningEntryRows(people: readonly Personnel[], carryovers: readonly CarryoverProposal[], historyProposals: readonly HistoryProposal[], year: number, rules: RuleStatusMap) {
  const history = useAllHistory(true);
  const records = useAllLeaveRecords(true);
  const openings = useAllOpenings(true);
  const schedules = useAllSchedules(true, false);
  const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const loading = history.loading || records.loading || openings.loading || schedules.loading;

  const rows = useMemo<OpeningEntryRow[]>(() => {
    if (loading) return [];
    const opById = new Map(openings.data.map((o) => [openingId(o.personId, o.year), o]));
    const carryById = new Map(carryovers.map((c) => [c.id, c]));
    const histById = new Map(history.data.map((h) => [h.id, h.days]));
    return people
      .filter((p) => p.employmentStatus === 'ACTIVE')
      .map((p) => {
        const eff = resolveEffectiveProfile(p);
        const opening = opById.get(openingId(p.personId, year)) ?? null;
        const proposal = carryById.get(carryoverId(p.personId, year - 1)) ?? null;
        const build = (op: EffectiveOpening | null) => buildWalletYear({
          honorGrants, advanceOffsets, personId: p.personId, year, history: history.data, records: records.data, schedules: schedules.data,
          opening: op, isIndigenous: eff.isIndigenous, rules, returnResetDate: p.returnResetDate ?? null, person: p,
        });
        const effOpening = opening ? resolveEffectiveOpening(opening) : null;
        const nowWallet = build(effOpening);
        const formalWallet = buildWalletYear({
          honorGrants, advanceOffsets, personId: p.personId, year, history: [], records: records.data, schedules: schedules.data,
          opening: effOpening, isIndigenous: eff.isIndigenous, rules, returnResetDate: p.returnResetDate ?? null, person: p,
        });
        const otherTypes = otherTypesFor(eff);
        const pick = (w: WalletYear, f: 'usedDays' | 'opening') => Object.fromEntries(otherTypes.map((o) => [o.type, w.rows.find((r) => r.leaveType === o.type)?.[f] ?? (f === 'usedDays' ? 0 : null)]));
        const summaryDays = Object.fromEntries(otherTypes.map((o) => [o.type, histById.get(summaryId(p.personId, year, o.type)) ?? null]));
        const historyPending = historyProposals.filter((h) => h.status === 'PENDING' && h.personId === p.personId && h.year === year && h.note === OPENING_ENTRY_BASIS);
        return {
          person: p, name: personName(p), department: eff.department || '未分組', opening, proposal,
          state: entryState(year, opening, proposal, historyPending.length > 0), now: currentRemaining(() => nowWallet, effOpening), build,
          otherTypes, used: pick(nowWallet, 'usedDays'), formalUsed: pick(formalWallet, 'usedDays'), summaryDays, quota: pick(nowWallet, 'opening'), historyPending,
        };
      })
      .sort((a, b) => compareDepartment(a.department, b.department) || a.name.localeCompare(b.name, 'zh-Hant'));
  }, [people, carryovers, historyProposals, year, rules, loading, history.data, records.data, openings.data, schedules.data, honorGrants, advanceOffsets]);

  return { rows, loading };
}
