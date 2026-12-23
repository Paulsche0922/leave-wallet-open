import { useEffect, useMemo, useState } from 'react'; import { useHonorGrants } from '../../services/honorGrantService'; import { useAdvanceOffsets } from '../../services/advanceOffsetService';
import { CalendarSearch, FilePlus2, Moon } from 'lucide-react';
import { db } from '../../config/firebase';
import { RESIDENCE_LABELS } from '../../constants/leaveTypes';
import type { RuleStatusMap } from '../../constants/leaveRulesHelp';
import { usePersonSeniorityData } from '../../hooks/useCalendarAndCalculator';
import { go } from '../../hooks/useHashRoute';
import { personName, usePersonLedger } from '../../hooks/useLedger'; import { projectUnsettledFragmentDays as projFrag } from '../../utils/fragmentPoolEngine';
import { useOwnReturnRefill, usePersonFractionalSettlements, usePersonLeaveRequests } from '../../hooks/usePhase3Data';
import { useRitualNotices } from '../../hooks/useRitualNotices';
import { submitLeaveRequest, submitLeaveRequestsBatch } from '../../services/leaveRequestService';
import { officialBlockers } from '../../utils/officialPlace';
import type {
  LeaveType, OffsetDeductionLeaveType, Personnel, PublicCalendarEntry,
  PublicRosterEntry, YMD,
} from '../../types/models';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { buildLeavePreSubmitModel, buildPickedLeaveVisualMap } from '../../utils/leavePreviewBuilder';
import { assertWalletOk } from '../../services/walletVerifyService';
import { SAVINGS_FIRST } from '../../utils/savingsOrderEngine';
import { validateAndBuildLeaveRequest, type LeaveDurationMode } from '../../utils/leaveValidationEngine';
import { summarizePunishments } from '../../utils/punishmentEngine';
import {
  buildInitialSegmentsForRange, evaluateSegmentedLeavePlan, type LeaveSegmentDraft,
} from '../../utils/segmentedLeaveEngine';
import { computeDischarge } from '../../utils/separationAndDischargeEngine';
import { addDaysYmd, currentYearTaipei, daysBetween, isValidYmd, todayTaipei } from '../../utils/taipeiTime';
import { buildWalletYear } from '../../utils/walletEngine';
import { useFragmentBatch } from '../../hooks/useFragmentBatch';
import { submitFragmentBatch } from '../../services/fragmentLeaveService'; import { useAllDayConfirm } from './AllDayConfirm';
import { assertNoOverlapFromServer } from '../../services/leaveOverlapVerifyService';
import ReturnBalanceRefillCard from '../onboarding/ReturnBalanceRefillCard';
import { Badge, Card, Field, Notice, Select } from '../ui';
import LeaveModeFields from './LeaveModeFields';
import LeaveWizard from './LeaveWizard';
import { LeaveRecap, LeaveReasonStep } from './LeaveWizardSteps';
import LeavePreSubmitSummaryCard from './LeavePreSubmitSummaryCard';
import type { PickedDayVisual } from './UnitMonthCalendar'; import { expandDates } from '../../utils/weeklyScheduleEngine'; import { isRegularHolidayYmd } from '../../utils/nationalHolidays';

export interface CalendarLeaveApplicationPanelProps {
  selfPerson: Personnel; actorUid: string; canProxy: boolean; activePeople: readonly Personnel[];
  pickStart: YMD | null; pickEnd: YMD | null;
  onVisualMapChange?: (map: ReadonlyMap<YMD, PickedDayVisual>) => void;
  publicRoster: readonly PublicRosterEntry[]; publicCalendar: readonly PublicCalendarEntry[];
  rules: RuleStatusMap; onSubmitted?: (successText: string) => void;
  /** 被剔退的單「修改後重送」：帶入原假別、事由、代理人、時數 */
  prefill?: LeaveRequestPrefill | null;
  /** 請假方式由上方大方塊（整日／零碎時數／結訓假）決定 */
  mode: LeaveDurationMode; onModeChange: (m: LeaveDurationMode) => void;
}
export interface LeaveRequestPrefill { key: string; leaveType: LeaveType; reason: string; deputyId: string | null; hours: number; startHm: string }
export default function CalendarLeaveApplicationPanel({
  selfPerson, actorUid, canProxy, activePeople, pickStart, pickEnd,
  onVisualMapChange, publicRoster, publicCalendar, rules, onSubmitted, prefill = null, mode, onModeChange: setMode,
}: CalendarLeaveApplicationPanelProps) {
  const today = todayTaipei();
  const curYear = currentYearTaipei();
  // 一般使用者只能替自己請假；連長／管理者／假參多一個「請假人員」下拉，預設本人，選別人即為代填
  const [proxyPersonId, setProxyPersonId] = useState<string>(selfPerson.personId);
  const proxyMode: 'SELF' | 'PROXY' = canProxy && proxyPersonId !== selfPerson.personId ? 'PROXY' : 'SELF';

  const targetPerson = useMemo(() => {
    if (!canProxy || proxyMode === 'SELF') return selfPerson;
    return activePeople.find((p) => p.personId === proxyPersonId) ?? selfPerson;
  }, [canProxy, proxyMode, proxyPersonId, activePeople, selfPerson]);

  const ledger = usePersonLedger(targetPerson.personId); const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const seniority = usePersonSeniorityData(targetPerson.personId);
  const targetReqs = usePersonLeaveRequests(targetPerson.personId);
  const ownRefill = useOwnReturnRefill(
    targetPerson.personId === selfPerson.personId && selfPerson.mustRefillBalancesOnReturn ? selfPerson.personId : null,
  );
  const { notices: ritualNotices } = useRitualNotices({ actorUid });

  const hasPickedRange = Boolean(pickStart && pickEnd && isValidYmd(pickStart) && isValidYmd(pickEnd));
  const startDate = hasPickedRange ? (pickStart! <= pickEnd! ? pickStart! : pickEnd!) : '';
  const endDate = hasPickedRange ? (pickStart! <= pickEnd! ? pickEnd! : pickStart!) : '';
  const calendarSpanDays = hasPickedRange ? daysBetween(startDate, endDate) + 1 : 0;

  const [leaveType, setLeaveType] = useState<LeaveType>('COMFORT');
  const rangeKey = hasPickedRange ? `${startDate}__${endDate}` : '';
  const [segState, setSegState] = useState<{ key: string; list: LeaveSegmentDraft[] }>({ key: '', list: [] });
  const [requestedHours, setRequestedHours] = useState('2');
  const [startTimeHm, setStartTimeHm] = useState('08:00');
  const [deputyId, setDeputyId] = useState('');
  const [reason, setReason] = useState('');
  const [offsetEnabled, setOffsetEnabled] = useState(false);
  const [offsetType, setOffsetType] = useState<OffsetDeductionLeaveType>('COMPENSATORY');
  const [offsetReason, setOffsetReason] = useState('');
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  useEffect(() => {
    if (!prefill) return;
    setLeaveType(prefill.leaveType); setReason(prefill.reason); setDeputyId(prefill.deputyId ?? '');
    if (prefill.hours > 0) { setMode('HOURS'); setRequestedHours(String(prefill.hours)); setStartTimeHm(prefill.startHm); } else setMode(prefill.leaveType === 'TRAINING_END' ? 'TRAINING_END' : 'DAYS');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill?.key]);
  useEffect(() => { setMsg(null); setLeaveType((t) => (mode === 'TRAINING_END' ? 'TRAINING_END' : t === 'TRAINING_END' ? 'COMFORT' : t)); }, [mode]);
  const requestedDays = mode === 'TRAINING_END' // 結訓假：月曆圈幾天就是幾天，不能自己填
    ? String(calendarSpanDays || 0)
    : String(calendarSpanDays || 1);
  const segments = useMemo(
    () => (!hasPickedRange ? [] : segState.key === rangeKey
      ? segState.list
      // 新框選的日期一律從「空白（未選）」開始，讓使用者自己看著存摺點選假別；修改既有假單才帶入原假別
      : buildInitialSegmentsForRange(startDate, endDate, leaveType === 'TRAINING_END' ? 'COMFORT' : leaveType, false).map((x) => (prefill ? x : { ...x, unset: true }))),
    [hasPickedRange, segState, rangeKey, startDate, endDate, leaveType, prefill],
  );
  const setSegments = (list: LeaveSegmentDraft[]) => setSegState({ key: rangeKey, list });
  const unsetDates = useMemo(() => new Set(mode !== 'DAYS' ? [] : segments.filter((x) => x.unset)
    .flatMap((x) => expandDates(x.startDate, x.endDate)).filter((d) => !isRegularHolidayYmd(d))), [mode, segments]);

  const eff = resolveEffectiveProfile(targetPerson);
  const pun = useMemo(() => summarizePunishments(ledger.punishments, today), [ledger.punishments, today]);

  const fragSettle = usePersonFractionalSettlements(targetPerson.personId);
  const walletForYear = (y: number) => {
    const op = ledger.openings.find((o) => o.year === y);
    return buildWalletYear({ honorGrants, advanceOffsets,
      personId: targetPerson.personId, year: y, history: ledger.history, records: ledger.records, schedules: ledger.schedules,
      opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: eff.isIndigenous,
      rules, returnResetDate: targetPerson.returnResetDate ?? null,
      person: targetPerson, seniorityRecord: seniority.record, fragmentProjectedDays: projFrag({ personId: targetPerson.personId, year: y, uptoYearMonth: today.slice(0, 7), records: ledger.records, settlements: fragSettle }),
    });
  };
  const curWallet = walletForYear(curYear);
  const targetWallet = walletForYear(hasPickedRange ? Number(startDate.slice(0, 4)) : curYear);

  const rowCur = (t: string) => curWallet.rows.find((r) => r.leaveType === t);
  const discharge = computeDischarge({
    today, expectedDischargeDate: eff.expectedDischargeDate || null,
    comfortRemaining: rowCur('COMFORT')?.remaining ?? 0, compensatory: rowCur('COMPENSATORY')?.remaining ?? 0,
    honor: rowCur('HONOR')?.remaining ?? 0, advanceDebt: rowCur('ADVANCE')?.remaining ?? 0,
    unexecutedConfinementDays: pun.unexecutedConfinementDays, rules,
  });

  const deputies = publicRoster.filter((p) => p.employmentStatus === 'ACTIVE' && p.personId !== targetPerson.personId);
  const selectedDeputy = deputies.find((d) => d.personId === deputyId);

  const activeSegments: LeaveSegmentDraft[] = useMemo(() => {
    if (!hasPickedRange) return [];
    return segments;
  }, [hasPickedRange, segments]);

  const segmentedEval = useMemo(
    () => evaluateSegmentedLeavePlan({
      person: targetPerson, rangeStart: startDate, rangeEnd: endDate, segments: activeSegments,
      reason, dutyDeputyId: deputyId || null, dutyDeputyDisplayName: selectedDeputy?.personDisplayName ?? null,
      punishmentOffset: offsetEnabled ? { enabled: true, deductLeaveType: offsetType, reason: offsetReason } : null,
      ritualNotices, punishments: ledger.punishments, walletForYear,
      lockAdvanceLeave: discharge.lockAdvanceLeave, dischargeRoom: discharge, allSchedules: ledger.schedules,
      allRecords: ledger.records, allRequests: targetReqs.data, publicRoster, publicCalendar,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      targetPerson, startDate, endDate, activeSegments, reason, deputyId, selectedDeputy,
      offsetEnabled, offsetType, offsetReason, ritualNotices, ledger.punishments,
      ledger.openings, ledger.history, ledger.records, ledger.schedules, honorGrants, advanceOffsets,
      discharge.lockAdvanceLeave, discharge.advanceRoomDays, discharge.savingsRoomDays, targetReqs.data, publicRoster, publicCalendar,
    ],
  );

  const specialDraft = useMemo(
    () => (!hasPickedRange || mode !== 'TRAINING_END' ? null : validateAndBuildLeaveRequest({
      person: targetPerson, leaveType: mode === 'TRAINING_END' ? 'TRAINING_END' : leaveType,
      durationMode: mode,
      startDate, endDate,
      requestedDays: Number(requestedDays) || 0, requestedHours: Number(requestedHours) || 0,
      startTimeHm, trainingEndDate: isValidYmd(startDate) ? addDaysYmd(startDate, -1) : startDate, reason, dutyDeputyId: deputyId || null,
      punishmentOffset: offsetEnabled ? { enabled: true, deductLeaveType: offsetType, reason: offsetReason } : null,
      ritualSelection: null, ritualNotices, punishments: ledger.punishments, wallet: targetWallet,
      lockAdvanceLeave: discharge.lockAdvanceLeave, allSchedules: ledger.schedules,
      allRecords: ledger.records, allRequests: targetReqs.data, publicRoster, publicCalendar,
    })),
    [
      hasPickedRange, mode, targetPerson, leaveType, startDate, endDate,
      requestedDays, requestedHours, startTimeHm, reason, deputyId, offsetEnabled,
      offsetType, offsetReason, ritualNotices, ledger.punishments, targetWallet,
      discharge.lockAdvanceLeave, ledger.schedules, ledger.records, targetReqs.data, publicRoster, publicCalendar,
    ],
  );

  const { batch: fragmentBatch, plans: fragPlans, setDay: setFragDay, setFrom: setFragFrom } = useFragmentBatch(hasPickedRange && mode === 'HOURS', rangeKey, startDate, endDate, {
    person: targetPerson, requestedDays: 0, reason,
    dutyDeputyId: deputyId || null, punishmentOffset: null, ritualSelection: null, ritualNotices, punishments: ledger.punishments,
    wallet: targetWallet, lockAdvanceLeave: discharge.lockAdvanceLeave, allSchedules: ledger.schedules,
    allRecords: ledger.records, allRequests: targetReqs.data, publicRoster, publicCalendar,
  }, { leaveType, startTimeHm, hours: Number(requestedHours) || 0 });

  // 即時把使用者設定的假別／例假色塊回傳給上方月曆格同步著色
  useEffect(() => {
    if (!onVisualMapChange) return;
    onVisualMapChange(buildPickedLeaveVisualMap({
      hasPickedRange, mode, segmentedEval, startDate, endDate, activeHoursDate: startDate, leaveType, requestedHours, specialDraft, fragmentBatch, unsetDates,
    }));
  }, [onVisualMapChange, hasPickedRange, mode, segmentedEval, startDate, endDate, leaveType, requestedHours, specialDraft, fragmentBatch, unsetDates]);

  const previewModel = useMemo(
    () => buildLeavePreSubmitModel({
      hasPickedRange, mode, segmentedEval, specialDraft, activeHoursDate: startDate, requestedHours, startTimeHm, leaveType, walletForYear, fragmentBatch,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hasPickedRange, mode, segmentedEval, specialDraft, startDate, requestedHours, startTimeHm, leaveType, fragmentBatch],
  );

  const allDay = useAllDayConfirm({ needed: hasPickedRange && mode === 'DAYS' && startDate === endDate && segmentedEval.regularHolidayDays === 0, stateKey: `${rangeKey}|${targetPerson.personId}`, date: startDate, reason, onSwitchHours: () => setMode('HOURS') });
  if (targetPerson.personId === selfPerson.personId && selfPerson.mustRefillBalancesOnReturn) {
    return <ReturnBalanceRefillCard person={selfPerson} existingReq={ownRefill} actorUid={actorUid} />;
  }

  const showCancelOffsetBox = mode !== 'HOURS' && pun.remainingCancelEarlyLeaveCount > 0 && (
    mode === 'DAYS' ? segmentedEval.totalDays >= 1 : (Number(requestedDays) || 0) >= 1
  );

  const blockers = !hasPickedRange ? [] : mode === 'DAYS' ? (unsetDates.size > 0 ? [`還有 ${unsetDates.size} 天沒選假別：點上面大圖示一次全部設定，或點格子一天一天選`] : segmentedEval.errors) : mode === 'HOURS' ? (fragmentBatch?.errors ?? []) : (specialDraft?.errors ?? []);
  const needPlace = hasPickedRange && (mode === 'DAYS' ? segments.some((x) => !x.unset && x.leaveType === 'OFFICIAL') : mode === 'HOURS' ? Boolean(fragmentBatch?.days.some((x) => x.leaveType === 'OFFICIAL')) : mode !== 'TRAINING_END' && leaveType === 'OFFICIAL');
  const placeBlockers = officialBlockers(needPlace, reason);
  const canSubmitNow = Boolean(
    hasPickedRange && !allDay.pending && placeBlockers.length === 0 && (
      mode === 'DAYS'
        ? segmentedEval.ok && unsetDates.size === 0
        : mode === 'HOURS' ? fragmentBatch?.ok : specialDraft?.ok
    ),
  );

  const handleSubmit = async () => {
    setMsg(null); setBusy(true);
    let okText = '已送出';
    const ok = (text: string) => { okText = text; setMsg({ tone: 'green', text }); };
    try {
      if (mode === 'DAYS') {
        if (!segmentedEval.ok) return setMsg({ tone: 'red', text: segmentedEval.errors.join('；') });
        for (const yr of new Set(segmentedEval.requestDrafts.map((d) => d.year))) {
          await assertWalletOk(db, { person: targetPerson, year: yr, allocations: segmentedEval.requestDrafts.filter((d) => d.year === yr).flatMap((d) => [d, ...(d.punishmentOffset ? [{ leaveType: d.punishmentOffset.deductLeaveType, days: 0.5 }] : [])]) });
        }
        await assertNoOverlapFromServer(db, targetPerson.personId, segmentedEval.requestDrafts);
        await submitLeaveRequestsBatch(db, segmentedEval.requestDrafts, actorUid);
        setReason(''); setOffsetEnabled(false); setOffsetReason('');
        ok(segmentedEval.requiresBattalionApproval
            ? `已呈報假參初審（連續離營 ${segmentedEval.continuousAwayDays} 日 ≥ 7.0 日，將經假參建簽呈與連長「轉呈營長批示」兩段鎖審核）`
            : `已確認呈報假參初審（${personName(targetPerson)}・框選 ${segmentedEval.totalDays} 日，實扣 ${segmentedEval.deductedDays} 日${segmentedEval.regularHolidayDays > 0 ? `，含例假 ${segmentedEval.regularHolidayDays} 日免扣額度` : ''}）`);
      } else if (mode === 'HOURS' && fragmentBatch) {
        const text = await submitFragmentBatch(db, fragmentBatch, {
          person: targetPerson, displayName: personName(targetPerson), department: eff.department, rankTier: eff.rankTier,
          reason: reason.trim(), deputyId: deputyId || null, deputyName: selectedDeputy?.personDisplayName ?? null,
        }, actorUid);
        setReason(''); ok(text);
      } else if (specialDraft) {
        if (!specialDraft.ok) return setMsg({ tone: 'red', text: specialDraft.errors.join('；') });
        const lt = mode === 'TRAINING_END' ? 'TRAINING_END' : leaveType;
        await assertWalletOk(db, { person: targetPerson, year: Number(specialDraft.startDate.slice(0, 4)), allocations: [...(specialDraft.days > 0 ? [{ leaveType: lt, days: specialDraft.days }] : []), ...(specialDraft.punishmentOffset ? [{ leaveType: specialDraft.punishmentOffset.deductLeaveType, days: 0.5 }] : [])] });
        await assertNoOverlapFromServer(db, targetPerson.personId, [{ ...specialDraft, leaveType: lt }]);
        await submitLeaveRequest(db, {
          personId: targetPerson.personId, personDisplayName: personName(targetPerson), department: eff.department, rankTier: eff.rankTier,
          year: Number(specialDraft.startDate.slice(0, 4)), leaveType: lt, startDate: specialDraft.startDate, endDate: specialDraft.endDate,
          startAt: specialDraft.startAt, endAt: specialDraft.endAt, days: specialDraft.days, fractionalHours: specialDraft.fractionalHours,
          reason: reason.trim(), dutyDeputyId: deputyId || null, dutyDeputyDisplayName: selectedDeputy?.personDisplayName ?? null,
          cancelEarlyLeaveApplied: specialDraft.cancelEarlyLeaveApplied, confinementUnexecutedWarning: specialDraft.confinementUnexecutedWarning,
          punishmentOffset: specialDraft.punishmentOffset, trainingEndDate: specialDraft.trainingEndDate, eatenHolidayDays: specialDraft.eatenHolidayDays,
          ritualRelation: null, ritualTribe: null, ritualName: null, ritualNoticeYear: null,
          continuousAwayDays: specialDraft.continuousAwayDays, requiresBattalionApproval: specialDraft.requiresBattalionApproval,
        }, actorUid);
        setReason(''); setOffsetEnabled(false); setOffsetReason('');
        ok('已確認呈報假參初審（核准前不扣存摺、不推點名簿）');
      }
      onSubmitted?.(okText);
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={<span className="flex items-center gap-1.5"><FilePlus2 size={18} />{canProxy ? '請假申請／代填（先選月曆日期・再填假別）' : '主動請假申請（先選月曆日期・再填假別）'}</span>}
      right={<Badge tone="blue">{personName(targetPerson)}・{RESIDENCE_LABELS[eff.residenceZone]}</Badge>}
    >
      <div className="space-y-3" data-testid="leave-request-page">
        {discharge.warningText && <Notice tone="red" title="🚨 退伍還假警告（預假已自動鎖定）">{discharge.warningText}</Notice>}
        {prefill && <Notice tone="amber">正在修改被剔退的申請：已帶入原本的假別、日期與事由，改好送出後，舊的那筆會自動撤回。</Notice>}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

        {canProxy && (
          <div className="rounded-xl bg-stone-50 p-2.5 ring-1 ring-stone-200" data-testid="proxy-target-box">
            <Field label="請假人員" hint="預設本人；選其他人即為代填，仍照一般流程送審">
              <Select aria-label="代填目標人員" value={proxyPersonId} onChange={(e) => setProxyPersonId(e.target.value)}>
                <option value={selfPerson.personId}>（本人）{personName(selfPerson)}</option>
                {activePeople.filter((p) => p.personId !== selfPerson.personId).map((p) => <option key={p.personId} value={p.personId}>{personName(p)}・{(p.approvedProfile ?? p.submittedProfile).department}</option>)}
              </Select>
            </Field>
          </div>
        )}

        {!hasPickedRange ? (
          <div className="flex items-start gap-2.5 rounded-xl bg-brand-50 p-3.5 text-xs text-brand-950 ring-1 ring-brand-200" data-testid="prompt-pick-calendar-first">
            <CalendarSearch size={18} className="mt-0.5 shrink-0 text-brand-700" />
            <div>
              <div className="font-black">步驟 ①：請先在上方月曆框選請假日期</div>
              <p className="mt-0.5 text-stone-700">點 1 下選單日（如請零碎時數或單日假），再點另 1 日即可框選連續多日區間。框選後日期將以<b>色塊</b>顯示，點開對應日期或區段即可指定假別，免在表單重填日期。</p>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-50/80 px-3 py-2.5 text-xs ring-1 ring-brand-200" data-testid="calendar-leave-range-banner">
              <div className="font-black text-brand-950">
                月曆已框選：{startDate} ～ {endDate}（共 <b>{mode === 'DAYS' ? segmentedEval.totalDays : calendarSpanDays} 日</b>
                {mode === 'DAYS' && segmentedEval.regularHolidayDays > 0 && <span className="ml-1 text-rose-700">｜含例假 {segmentedEval.regularHolidayDays} 日免扣額度</span>}）
              </div>
              <button type="button" onClick={() => go('nightout')} className="inline-flex items-center gap-1 font-bold text-brand-700 underline"><Moon size={13} />今日外散／外宿</button>
            </div>
            <LeaveWizard
              resetKey={`${rangeKey}|${mode}|${targetPerson.personId}`} blockers={[...blockers, ...allDay.blockers, ...placeBlockers]} busy={busy} canSubmit={canSubmitNow} onSubmit={handleSubmit}
              submitLabel={proxyMode === 'PROXY' && canProxy ? `確認無誤，代填呈報假參（${personName(targetPerson)}）` : '確認無誤，呈報假參'}
              steps={[
                { key: 'type', label: '選假別', title: mode === 'HOURS' ? '選假別、幾點開始、請幾小時' : mode === 'TRAINING_END' ? '填結訓假天數' : '每一天要用哪種假？', content: (
                  <LeaveModeFields
                    mode={mode} startDate={startDate} endDate={endDate}
                    fragmentBatch={fragmentBatch} fragmentPlans={fragPlans} onFragmentDay={setFragDay} onFragmentFrom={setFragFrom} leaveType={leaveType} onChangeLeaveType={setLeaveType}
                    requestedDays={requestedDays} requestedHours={requestedHours} onChangeRequestedHours={setRequestedHours}
                    startTimeHm={startTimeHm} onChangeStartTimeHm={setStartTimeHm} segments={segments} onChangeSegments={setSegments}
                    effProfile={eff} walletForYear={walletForYear} lockAdvanceLeave={discharge.lockAdvanceLeave}
                    reason={reason} ritualNotices={ritualNotices} continuationFrom={segmentedEval.continuationFrom ?? null}
                  />
                ) },
                { key: 'reason', label: '填事由', title: '為什麼請假？（必填）', content: (
                  <LeaveReasonStep needPlace={needPlace} reason={reason} onReason={setReason} deputyId={deputyId} onDeputy={setDeputyId} deputies={deputies} />
                ) },
                { key: 'confirm', label: '確認送出', title: '看一下對不對，就可以送出', content: (
                  <>
                    {allDay.node}
                    <LeaveRecap reason={reason} deputyName={selectedDeputy?.personDisplayName ?? null} />
                    {previewModel && (
                      <LeavePreSubmitSummaryCard
                        preview={previewModel} showCancelOffsetBox={showCancelOffsetBox} remainingCancelCount={pun.remainingCancelEarlyLeaveCount}
                        offsetEnabled={offsetEnabled} onOffsetEnabledChange={setOffsetEnabled} offsetType={offsetType} onOffsetTypeChange={setOffsetType}
                        offsetReason={offsetReason} onOffsetReasonChange={setOffsetReason} lockAdvanceLeave={discharge.lockAdvanceLeave}
                        advanceGated={SAVINGS_FIRST.some((t) => (targetWallet.rows.find((r) => r.leaveType === t)?.remaining ?? 0) - (mode === 'DAYS' ? segmentedEval.requestDrafts : mode === 'HOURS' ? (fragmentBatch?.days ?? []).map((x) => ({ leaveType: x.leaveType, days: x.draft.days })) : specialDraft ? [{ leaveType, days: specialDraft.days }] : []).filter((d) => d.leaveType === t).reduce((a, d) => a + d.days, 0) > 0)}
                      />
                    )}
                  </>
                ) },
              ]}
            />
          </>
        )}
      </div>
    </Card>
  );
}

