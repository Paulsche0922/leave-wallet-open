import { usePersonSeniorityData } from '../../hooks/useCalendarAndCalculator'; import { useHonorGrants } from '../../services/honorGrantService';
import { useAdvanceOffsets } from '../../services/advanceOffsetService';
import { usePersonLedger } from '../../hooks/useLedger';
import type { RuleStatusMap } from '../../constants/leaveRulesHelp';
import type { Personnel, WeeklyScheduleEntry, YMD } from '../../types/models';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { summarizePunishments } from '../../utils/punishmentEngine';
import { currentYearTaipei } from '../../utils/taipeiTime';
import { computeDischarge } from '../../utils/separationAndDischargeEngine';
import { buildWalletYear } from '../../utils/walletEngine';
import ScheduleReportSheet from '../leave/ScheduleReportSheet';
import { Sheet } from '../ui';

export interface ProxyScheduleReportModalProps {
  entry: WeeklyScheduleEntry | null;
  targetPerson: Personnel | null;
  today: YMD;
  rules: RuleStatusMap;
  actorUid: string;
  isSelfOnly: boolean;
  onClose: () => void;
}

/**
 * 排週表假別補填視窗（支援本人補填，或由假參／管理者／連長代為補填）：
 * 動態載入該名人員之存摺期初、已用紀錄與退伍欠假鎖定狀態，供 ScheduleReportSheet 精準檢核。
 */
export default function ProxyScheduleReportModal({
  entry, targetPerson, today, rules, actorUid, isSelfOnly, onClose,
}: ProxyScheduleReportModalProps) {
  const ledger = usePersonLedger(entry ? entry.personId : null); const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const seniority = usePersonSeniorityData(entry ? entry.personId : null);
  if (!entry || !targetPerson) return null;

  if (ledger.loading || seniority.loading) {
    return (
      <Sheet open title="載入人員存摺額度中…" onClose={onClose}>
        <p className="text-xs text-stone-600">正在載入 {entry.personDisplayName} 之各假別可用額度…</p>
      </Sheet>
    );
  }

  const curYear = currentYearTaipei();
  const eff = resolveEffectiveProfile(targetPerson);
  const walletForYear = (y: number) => {
    const op = ledger.openings.find((o) => o.year === y) ?? null;
    return buildWalletYear({ honorGrants, advanceOffsets,
      personId: targetPerson.personId,
      year: y,
      history: ledger.history,
      records: ledger.records, schedules: ledger.schedules,
      opening: op ? resolveEffectiveOpening(op) : null,
      isIndigenous: eff.isIndigenous,
      rules,
      returnResetDate: targetPerson.returnResetDate ?? null,
      person: targetPerson,
      seniorityRecord: seniority.record,
    });
  };
  const curWallet = walletForYear(curYear);
  const pun = summarizePunishments(ledger.punishments, today);
  const rowOf = (t: string) => curWallet.rows.find((r) => r.leaveType === t);
  const discharge = computeDischarge({
    today,
    expectedDischargeDate: eff.expectedDischargeDate || null,
    comfortRemaining: rowOf('COMFORT')?.remaining ?? 0,
    compensatory: rowOf('COMPENSATORY')?.remaining ?? 0,
    honor: rowOf('HONOR')?.remaining ?? 0,
    advanceDebt: rowOf('ADVANCE')?.remaining ?? 0,
    unexecutedConfinementDays: pun.unexecutedConfinementDays,
    rules,
  });

  return (
    <ScheduleReportSheet
      key={`${entry.id}-${entry.revision}`}
      open
      onClose={onClose}
      entry={entry}
      person={targetPerson}
      wallet={walletForYear(entry.year)}
      walletForYear={walletForYear}
      lockAdvanceLeave={discharge.lockAdvanceLeave}
      actorUid={actorUid}
      isSelfOnly={isSelfOnly}
    />
  );
}
