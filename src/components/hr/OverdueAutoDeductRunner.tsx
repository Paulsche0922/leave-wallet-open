import { useEffect, useRef, useState } from 'react';
import type { RuleStatusMap } from '../../constants/leaveRulesHelp';
import { useAllLeaveRecords, useAllPunishments, useAllSchedules, usePersonnelList, useRollcallSyncList } from '../../hooks/useLedger';
import { runOverdueAutoFill, useNowTick, useOverdueAutoFillPlans } from '../../hooks/useOverdueAutoFill';
import type { AccountRole, WeeklyScheduleEntry } from '../../types/models';
import { isAutoDeductDue } from '../../utils/autoLeaveFallbackEngine';
import { todayTaipei } from '../../utils/taipeiTime';

interface Props { uid: string; role: AccountRole; delegating: boolean; rules: RuleStatusMap }

/**
 * 連長（或代理複審之管理者）開著 App 時，背景自動處理：
 * 連長核定超過 24 小時仍未回報假別者 → 依「慰 ➔ 補 ➔ 榮 ➔ 預假」直接扣假並核定。
 * 先只讀週表，真的有逾期才載入其他資料。
 */
export default function OverdueAutoDeductRunner(props: Props) {
  const schedules = useAllSchedules(true, false);
  const nowMs = useNowTick();
  const today = todayTaipei();
  const any = schedules.data.some((s) => isAutoDeductDue(s, today, nowMs));
  if (!any) return null;
  return <Inner {...props} schedules={schedules.data} nowMs={nowMs} today={today} />;
}

function Inner({ uid, role, delegating, rules, schedules, nowMs, today }: Props & { schedules: readonly WeeklyScheduleEntry[]; nowMs: number; today: string }) {
  const people = usePersonnelList(true);
  const records = useAllLeaveRecords(true);
  const punishments = useAllPunishments(true);
  const syncDocs = useRollcallSyncList(true);
  const loadingBase = people.loading || records.loading || punishments.loading || syncDocs.loading;
  const { loading, plans } = useOverdueAutoFillPlans({
    today, rules, people: people.data, schedules, records: records.data, punishments: punishments.data,
  }, nowMs);
  const tried = useRef(new Set<string>());
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (loading || loadingBase || running) return;
    const ready = plans.filter((p) => p.updated && isAutoDeductDue(p.entry, today, nowMs) && !tried.current.has(p.entry.id));
    if (ready.length === 0) return;
    for (const p of ready) tried.current.add(p.entry.id);
    setRunning(true);
    void runOverdueAutoFill(ready, {
      actor: { uid, role }, commanderDelegating: delegating, people: people.data,
      records: records.data, punishments: punishments.data, syncDocs: syncDocs.data,
    }).finally(() => setRunning(false));
  }, [loading, loadingBase, running, plans, today, nowMs, uid, role, delegating, people.data, records.data, punishments.data, syncDocs.data]);

  return null;
}
