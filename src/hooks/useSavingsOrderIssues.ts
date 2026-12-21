import { useMemo } from 'react'; import { useHonorGrants } from '../services/honorGrantService';
import { useAdvanceOffsets } from '../services/advanceOffsetService';
import type { RuleStatusMap } from '../constants/leaveRulesHelp';
import type { LeaveRecord, LeaveRequest, LeaveType, Personnel, WeeklyScheduleEntry } from '../types/models';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../utils/effectiveProfileResolver';
import { pendingDemand, requestDemand, scheduleDemand } from '../utils/walletDemand';
import { walletIssue } from '../utils/savingsOrderEngine';
import { buildWalletYear } from '../utils/walletEngine';
import { useAllHistory, useAllOpenings } from './useLedger';
import { useAllAbsenceRecords } from './useCalendarAndCalculator';

interface CheckItem { key: string; personId: string; year: number; allocations: { leaveType: LeaveType; days: number }[] }

const PENDING_REQ = new Set(['PENDING_HR', 'PENDING_COMMANDER', 'AWAITING_BATTALION']);
/** 請假單在 Map 中的 key（與排表 id 區隔） */
export const requestIssueKey = (id: string) => `R:${id}`;

/**
 * 審核時把關「額度不可超用」與「先用完慰假、補假、榮譽假才能用預假或事假」：
 * 回傳 key（排表 id，或 requestIssueKey(請假單 id)）→ 問題說明；有問題的單不能通過初審或核准。
 * 請假單以同一人同年度所有待審請假單合計判斷（同一批分段送出的慰假段會先算進去）。
 */
export function useSavingsOrderIssues(opts: {
  enabled: boolean; check: readonly WeeklyScheduleEntry[]; people: readonly Personnel[];
  records: readonly LeaveRecord[]; schedules: readonly WeeklyScheduleEntry[]; rules: RuleStatusMap;
  requests?: readonly LeaveRequest[];
}): ReadonlyMap<string, string> {
  const { enabled, check, people, records, schedules, rules, requests } = opts;
  const items = useMemo<CheckItem[]>(() => {
    const pend = (requests ?? []).filter((r) => PENDING_REQ.has(r.status));
    const out: CheckItem[] = check
      .filter((s) => s.allocations.length > 0 || s.restoreEarlyLeave)
      .map((s) => ({
        key: s.id, personId: s.personId, year: s.year,
        allocations: [...scheduleDemand(s), ...pendingDemand(s.personId, s.year, schedules, pend, s.id)],
      }));
    for (const r of pend) {
      const own = requestDemand(r);
      if (!own.length) continue;
      out.push({ key: requestIssueKey(r.id), personId: r.personId, year: r.year, allocations: [...own, ...pendingDemand(r.personId, r.year, schedules, pend, undefined, [r.id])] });
    }
    return out;
  }, [check, requests, schedules]);
  const need = enabled && items.length > 0;
  const openings = useAllOpenings(need); const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const history = useAllHistory(need);
  const absence = useAllAbsenceRecords(need);
  return useMemo(() => {
    const out = new Map<string, string>();
    if (!need) return out;
    const personMap = new Map(people.map((p) => [p.personId, p]));
    for (const it of items) {
      const person = personMap.get(it.personId);
      if (!person) continue;
      if (openings.loading || history.loading || absence.loading) { out.set(it.key, '正在核對存摺餘額，請稍候…'); continue; }
      const op = openings.data.find((o) => o.personId === person.personId && o.year === it.year) ?? null;
      const w = buildWalletYear({ honorGrants, advanceOffsets,
        personId: person.personId, year: it.year, history: history.data, records, schedules,
        opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: resolveEffectiveProfile(person).isIndigenous, rules,
        returnResetDate: person.returnResetDate ?? null, person,
        seniorityRecord: absence.data.find((a) => a.personId === person.personId) ?? null,
      });
      const issue = walletIssue(it.allocations, (t) => w.rows.find((r) => r.leaveType === t)?.remaining ?? null);
      if (issue) out.set(it.key, issue);
    }
    return out;
  }, [need, items, people, records, schedules, rules, openings, history, absence, honorGrants, advanceOffsets]);
}
