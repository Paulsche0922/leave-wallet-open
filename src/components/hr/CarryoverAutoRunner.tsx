import { useEffect, useRef, useState } from 'react';
import { db } from '../../config/firebase';
import type { RuleStatusMap } from '../../constants/leaveRulesHelp';
import { useCarryoverSuggestions } from '../../hooks/useCarryoverSuggestions';
import { useAllCarryovers, useAllLeaveRecords, useAllSchedules, usePersonnelList } from '../../hooks/useLedger';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import { useAllFractionalSettlements, useAllLeaveRequests } from '../../hooks/usePhase3Data';
import { oneClickCarryover } from '../../services/ledgerService';
import type { CarryoverProposal, Personnel } from '../../types/models';
import { carryoverId, openingId } from '../../utils/annualRolloverEngine';
import { autoCarryFromYear, hasUnsettledYear } from '../../utils/carryoverAuto';
import { projectUnsettledFragmentDays } from '../../utils/fragmentPoolEngine';
import { Notice } from '../ui';

interface Props { uid: string; rules: RuleStatusMap }

/** 每年 1 月起連長開著 App 時自動把去年底的補假／榮譽假／欠假帶到今年；已有提案或退回過的人不動 */
export default function CarryoverAutoRunner(props: Props) {
  const fromYear = autoCarryFromYear(useNetworkTaipeiClock().today);
  return fromYear === null ? null : <Gate {...props} fromYear={fromYear} />;
}

function Gate(props: Props & { fromYear: number }) {
  const people = usePersonnelList(true);
  const carry = useAllCarryovers(true);
  const [done, setDone] = useState(0);
  const has = new Set(carry.data.map((c) => c.id));
  const todo = !people.loading && !carry.loading && !carry.error
    && people.data.some((p) => p.employmentStatus === 'ACTIVE' && !has.has(carryoverId(p.personId, props.fromYear)));
  return (
    <>
      {done > 0 && <Notice tone="green" title={`已自動結轉 ${done} 人到 ${props.fromYear + 1} 年`}>去年底剩下的補假、榮譽假和欠假已帶過來，可到「人事 → 跨年結轉」查看。</Notice>}
      {todo && <Inner {...props} people={people.data} carryovers={carry.data} onDone={(n) => setDone((d) => d + n)} />}
    </>
  );
}

function Inner({ uid, rules, fromYear, people, carryovers, onDone }: Props & { fromYear: number; people: readonly Personnel[]; carryovers: readonly CarryoverProposal[]; onDone: (n: number) => void }) {
  const sug = useCarryoverSuggestions(people, carryovers, fromYear, rules);
  const schedules = useAllSchedules(true, false);
  const requests = useAllLeaveRequests(true);
  const records = useAllLeaveRecords(true);
  const settlements = useAllFractionalSettlements(true);
  const loading = sug.loading || schedules.loading || requests.loading || records.loading || settlements.loading;
  const failed = Boolean(schedules.error || requests.error || records.error || settlements.error);
  const tried = useRef(new Set<string>());
  const running = useRef(false);

  useEffect(() => {
    if (loading || failed || running.current) return;
    const openingOf = new Map(sug.openings.map((o) => [openingId(o.personId, o.year), o]));
    const ready = sug.items.filter((i) => {
      if (i.state !== 'READY' || tried.current.has(i.person.personId)) return false;
      const c = openingOf.get(openingId(i.person.personId, fromYear + 1))?.carryIn;
      if (c && c.compensatory + c.honor + c.advanceDebt > 0) return false; // 今年期初已經有人填過，不覆蓋
      const frag = projectUnsettledFragmentDays({
        personId: i.person.personId, year: fromYear, uptoYearMonth: `${fromYear}-12`, records: records.data, settlements: settlements.data,
      });
      return !hasUnsettledYear({
        personId: i.person.personId, year: fromYear, schedules: schedules.data, requests: requests.data,
        unsettledFragmentDays: Object.entries(frag).reduce((a: number, [t, n]) => a + (t === 'OFFICIAL' ? 0 : n ?? 0), 0),
      });
    });
    if (!ready.length) return;
    for (const i of ready) tried.current.add(i.person.personId);
    running.current = true;
    void oneClickCarryover(db, ready.map((i) => ({ personId: i.person.personId, fromYear, proposed: i.suggested, exists: false })),
      `系統依 ${fromYear} 年底存摺自動結轉`, uid, true, openingOf)
      .then((r) => onDone(r.confirmed?.successCount ?? 0))
      .catch((e) => console.warn('[carryoverAuto]', e))
      .finally(() => { running.current = false; });
  }, [loading, failed, sug.items, sug.openings, schedules.data, requests.data, records.data, settlements.data, fromYear, uid, onDone]);
  return null;
}
