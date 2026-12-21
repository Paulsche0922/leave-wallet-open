import { useEffect, useMemo, useState } from 'react';
import { Shield, Save, Search, Send } from 'lucide-react';
import { db } from '../../config/firebase';
import { buildWalletYear } from '../../utils/walletEngine';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import LeaveWizard from './LeaveWizard';
import StaybehindSettlementSummary from './StaybehindSettlementSummary';
import { personName } from '../../hooks/useLedger';
import { submitCalendarDraftsToCommander } from '../../services/unitCalendarService';
import { saveWeeklySchedulesBatch } from '../../services/weeklyScheduleService';
import type {
  DutyRoster, HistoryEntry, OpeningBalance, LeaveRecord, LeaveRequest, ManningRulesConfig, Personnel,
  Punishment, WeeklyScheduleEntry, YMD,
} from '../../types/models';
import { computeDailyManningRange, detectDutyConflicts } from '../../utils/manningCalculator';
import {
  buildCalendarSlotEntry, computeSelectedRangeDays, previewPersonCalendarSlot,
} from '../../utils/unitCalendarEngine';
import { STAYBEHIND_PRESETS } from '../../utils/weeklyScheduleEngine';
import { consecutiveStayWarningFromDates } from '../../utils/swapCoverEngine';
import { Badge, Button, Card, Field, Input, Notice } from '../ui';
import BatchPersonChecklist, { SchedulerManningPreview } from './BatchPersonChecklist';
import { ScheduleStatusTag } from './StatusTag';

export interface CalendarStaybehindPanelProps {
  pickStart: YMD | null;
  pickEnd: YMD | null;
  onResetDates: () => void;
  /** 送連長成功後：收起卡片、回月曆顯示成功提示 */
  onSubmitted?: (successText: string) => void;
  activePeople: readonly Personnel[];
  allSchedules: readonly WeeklyScheduleEntry[];
  allRecords: readonly LeaveRecord[];
  allRequests: readonly LeaveRequest[];
  allPunishments: readonly Punishment[];
  manningRules: ManningRulesConfig;
  duty: DutyRoster | null;
  allOpenings: readonly OpeningBalance[];
  allHistory: readonly HistoryEntry[];
  actorUid: string;
  today: YMD;
}

/**
 * 統一月行事曆「排留守」面板：
 * - 直接使用月曆所選日期勾選留守人員；留守不扣假。
 * - 同一人同一時段撞到休假（排週表／請假申請／正式假單）或既有留守時清楚提示並阻擋重複排入。
 * - 保留原有核定流程，獨立建立 CAL_SB_* 留守紀錄，不與排表休假或請假混成同一筆。
 */
export default function CalendarStaybehindPanel({
  pickStart, pickEnd, onResetDates, onSubmitted, activePeople, allSchedules,
  allRecords, allRequests, allPunishments, manningRules, duty, allOpenings, allHistory, actorUid, today,
}: CalendarStaybehindPanelProps) {
  const [confirmed, setConfirmed] = useState(false);
  const [stayReason, setStayReason] = useState<string>('戰備留守');
  const [q, setQ] = useState('');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [msg, setMsg] = useState<{ tone: 'green' | 'red' | 'amber'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [wizKey, setWizKey] = useState(0);

  const range = useMemo(
    () => (pickStart ? computeSelectedRangeDays(pickStart, pickEnd ?? pickStart, false) : null),
    [pickStart, pickEnd],
  );

  useEffect(() => { setConfirmed(false); }, [range]);

  const punsOf = (pid: string) => allPunishments.filter((p) => p.personId === pid);

  /** 該員某年度「期初欠預假＋已用預假」（尚未扣留守抵銷）：用不含留守的存摺試算預假列 */
  const advanceGrossFor = (p: Personnel) => (y: number) => {
    const op = allOpenings.find((o) => o.personId === p.personId && o.year === y) ?? null;
    const w = buildWalletYear({
      personId: p.personId, year: y, history: allHistory, records: allRecords, schedules: [],
      opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: resolveEffectiveProfile(p).isIndigenous,
      returnResetDate: p.returnResetDate ?? null, person: p,
    });
    return w.rows.find((r) => r.leaveType === 'ADVANCE')?.remaining ?? 0;
  };

  const previews = useMemo(() => {
    if (!range) return new Map<string, ReturnType<typeof previewPersonCalendarSlot>>();
    const m = new Map<string, ReturnType<typeof previewPersonCalendarSlot>>();
    for (const p of activePeople) {
      m.set(p.personId, previewPersonCalendarSlot({
        person: p, punishments: punsOf(p.personId), existingSchedules: allSchedules,
        existingRecords: allRecords, existingRequests: allRequests, mode: 'STAYBEHIND', range, today,
        advanceGrossByYear: advanceGrossFor(p),
      }));
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, activePeople, allSchedules, allRecords, allRequests, allPunishments, allOpenings, allHistory, today]);

  const checkedList = useMemo(
    () => activePeople.filter((p) => checkedIds.has(p.personId)),
    [activePeople, checkedIds],
  );

  const stayDrafts = useMemo(
    () => allSchedules.filter((s) => s.status === 'DRAFT' && s.mode === 'STAYBEHIND'),
    [allSchedules],
  );

  const rangeManning = useMemo(() => {
    if (!range) return [];
    return computeDailyManningRange({
      rangeStart: range.startDate, rangeEnd: range.endDate,
      activeRoster: activePeople.map((p) => ({
        personId: p.personId, rankTier: (p.approvedProfile ?? p.submittedProfile).rankTier, employmentStatus: p.employmentStatus,
      })),
      slots: allSchedules, rules: manningRules,
    });
  }, [range, activePeople, allSchedules, manningRules]);

  const dutyConflicts = useMemo(() => {
    const nameMap = new Map(activePeople.map((p) => [p.personId, personName(p)]));
    return detectDutyConflicts({ slots: allSchedules, duty, nameOf: (pid) => nameMap.get(pid) ?? pid });
  }, [allSchedules, duty, activePeople]);


  /** 連續 2 週假日留守警告（已排／已核定的留守＋這次要排的日期） */
  const weekendWarnings = useMemo(() => checkedList.flatMap((p) => {
    const existing = allSchedules
      .filter((s) => s.personId === p.personId && s.mode === 'STAYBEHIND' && !s.voidedByCommander && s.status !== 'REJECTED_BY_HR')
      .flatMap((s) => s.staybehindDates ?? []);
    const w = consecutiveStayWarningFromDates(personName(p), existing, previews.get(p.personId)?.staybehind?.newDates ?? []);
    return w ? [w] : [];
  }), [checkedList, allSchedules, previews]);

  const shownPeople = useMemo(() => {
    const kw = q.trim();
    return activePeople.filter((p) => {
      const pr = p.approvedProfile ?? p.submittedProfile;
      return !kw || pr.name.includes(kw) || pr.rank.includes(kw) || p.phone.includes(kw);
    });
  }, [activePeople, q]);

  const togglePerson = (pid: string) => {
    const pv = previews.get(pid);
    if (!pv || pv.blockedByConfinement || pv.blockedByOverlap) return;
    setConfirmed(false);
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  };

  const commitStaybehind = async (submitStatus: 'DRAFT' | 'PENDING_COMMANDER') => {
    if (!range) return setMsg({ tone: 'red', text: '請先在上方月曆點選留守日期' });
    if (checkedIds.size === 0) return setMsg({ tone: 'red', text: '請至少勾選 1 名留守人員' });
    if (!confirmed) return setMsg({ tone: 'red', text: '請先確認每人留守日期、抵預假與新增補假日數' });
    setMsg(null);
    const entries: WeeklyScheduleEntry[] = [];
    const errs: string[] = [];
    for (const pid of checkedIds) {
      const p = activePeople.find((x) => x.personId === pid);
      if (!p) continue;
      const res = buildCalendarSlotEntry({
        person: p, punishments: punsOf(pid), existingSchedules: allSchedules,
        existingRecords: allRecords, existingRequests: allRequests,
        mode: 'STAYBEHIND', range, batchLabel: '排定留守', staybehindReason: stayReason,
        submitStatus, actorUid, today, advanceGrossByYear: advanceGrossFor(p),
      });
      if (res.error || !res.entry) errs.push(res.error ?? `${personName(p)} 留守檢核失敗`);
      else entries.push(res.entry);
    }
    if (errs.length) return setMsg({ tone: 'red', text: errs.join('；') });

    setBusy(true);
    try {
      const rep = await saveWeeklySchedulesBatch(db, entries, actorUid);
      const conflictCount = entries.reduce((n, e) => n + (e.staybehindConflicts?.length ?? 0), 0);
      setCheckedIds(new Set());
      setConfirmed(false);
      setWizKey((k) => k + 1);
      setMsg({
        tone: rep.failureCount ? 'amber' : 'green',
        text: submitStatus === 'PENDING_COMMANDER'
          ? `已送連長核定留守名單共 ${rep.successCount} 人（只排 ${range.startDate}～${range.endDate} 間的週末／國定假日，留守不扣假，核定後入帳補假${conflictCount ? `；另有排休與留守衝突 ${conflictCount} 筆，待連長逐筆決定` : ''}）`
          : `已暫存留守草稿 ${rep.successCount} 人（一般使用者看不到草稿）`,
      });
      if (submitStatus === 'PENDING_COMMANDER' && !rep.failureCount) onSubmitted?.(`已送連長核定留守 ${rep.successCount} 人`);
    } catch (e) {
      setMsg({ tone: 'red', text: `寫入失敗：${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };

  const stayBlockers = [
    ...(!stayReason.trim() ? ['請填留守原因'] : []),
    ...(checkedIds.size === 0 ? ['請至少勾選 1 名留守人員'] : []),
    ...(checkedIds.size > 0 && !confirmed ? ['請勾選「我已確認留守明細」'] : []),
  ];

  const submitAllStayDrafts = async () => {
    if (stayDrafts.length === 0) return;
    setBusy(true); setMsg(null);
    try {
      const rep = await submitCalendarDraftsToCommander(db, stayDrafts, actorUid);
      setMsg({ tone: 'green', text: `已將 ${rep.successCount} 筆留守草稿整批送連長核定` });
    } catch (e) {
      setMsg({ tone: 'red', text: `送審失敗：${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={<span className="flex items-center gap-1.5"><Shield size={18} />排留守（只排週末／國定假日・留守 1 日換補假 1 日）</span>}
      right={<Badge tone="stone">在職現員 {activePeople.length} 人</Badge>}
    >
      <div className="space-y-3" data-testid="calendar-staybehind-panel">
        {stayDrafts.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-stone-100 p-2.5 text-xs">
            <span className="font-bold text-stone-800">📝 尚有 {stayDrafts.length} 筆未送審留守草稿</span>
            <Button className="!px-3 !py-1.5 !text-xs" disabled={busy} onClick={submitAllStayDrafts}>
              <Send size={13} />留守草稿整批送連長核定（{stayDrafts.length} 筆）
            </Button>
          </div>
        )}

        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        {!range ? (
          <Notice tone="blue">請於上方月曆點選留守起日與迄日（點 1 下選單日，再點另 1 日圈選區間）。</Notice>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-stone-100 p-3 text-xs ring-1 ring-stone-300" data-testid="staybehind-range-summary">
            <span className="text-sm font-black text-stone-900">
              已選區間：{range.startDate} ～ {range.endDate}（共 {range.calendarDays} 日，其中週末／國定假日 <b>{range.regularHolidayDays} 日</b>改排留守，平日不改）
            </span>
            <button type="button" className="font-bold text-brand-700 underline" onClick={() => { onResetDates(); setCheckedIds(new Set()); setConfirmed(false); }}>
              重選日期
            </button>
          </div>
        )}

        {range && (
          <LeaveWizard
            testId="staybehind-wizard" resetKey={`${range.startDate}|${range.endDate}|${wizKey}`} busy={busy} canSubmit={stayBlockers.length === 0}
            blockers={stayBlockers} blockerStep={(t) => (/原因/.test(t) ? 0 : /勾選 1 名/.test(t) ? 1 : 2)}
            steps={[
              { key: 'reason', label: '留守原因', title: '這次為什麼留守？', content: (
                <div className="space-y-2">
                  <Field label="留守原因（必填）">
                    <Input aria-label="批次留守原因" value={stayReason} onChange={(e) => setStayReason(e.target.value)} placeholder="例：戰備留守、警衛班" />
                  </Field>
                  <div className="flex flex-wrap gap-1.5">
                    {STAYBEHIND_PRESETS.map((pr) => (
                      <button key={pr} type="button" onClick={() => setStayReason(pr)}
                        className={`tap min-h-11 rounded-full px-3.5 text-sm font-bold ring-1 ${stayReason === pr ? 'bg-stone-800 text-white ring-stone-800' : 'bg-white text-stone-700 ring-stone-300'}`}>
                        {pr}
                      </button>
                    ))}
                  </div>
                </div>
              ) },
              { key: 'people', label: '選人', title: `誰要留守？點名字勾選（已選 ${checkedIds.size} 人）`, content: (
                <>
                  <label className="relative block">
                    <Search size={15} className="pointer-events-none absolute left-3 top-3.5 text-stone-400" />
                    <Input aria-label="留守搜尋人員" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋姓名／階級／手機" />
                  </label>
                  <BatchPersonChecklist shownPeople={shownPeople} previews={previews} checkedIds={checkedIds} mode="STAYBEHIND" onTogglePerson={togglePerson} />
                  <SchedulerManningPreview rangeManning={rangeManning} dutyConflicts={dutyConflicts} checkedCount={checkedIds.size} />
                </>
              ) },
              { key: 'confirm', label: '確認送出', title: '確認留守明細，送連長核定', content: (
                <>
                  <div className="rounded-xl bg-white p-3 text-sm ring-1 ring-stone-200"><span className="font-black text-stone-500">留守原因：</span>{stayReason.trim() || <b className="text-red-600">還沒填</b>}</div>
                  <StaybehindSettlementSummary checkedList={checkedList} previews={previews} />
                  {checkedIds.size > 0 && (
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-black text-stone-900 ring-2 ring-amber-300">
                      <input type="checkbox" aria-label="確認留守入帳明細" className="h-5 w-5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                      <span>我已確認上述 {checkedIds.size} 人之留守日期、抵預假與新增補假日數</span>
                    </label>
                  )}
                  {weekendWarnings.length > 0 && <div data-testid="stay-weekend-warning"><Notice tone="amber">{weekendWarnings.join('；')}</Notice></div>}
                  {msg?.tone === 'red' && <Notice tone="red">{msg.text}</Notice>}
                </>
              ) },
            ]}
            finalActions={(
              <>
                <Button variant="secondary" className="shrink-0 !px-3" disabled={busy || stayBlockers.length > 0} onClick={() => commitStaybehind('DRAFT')} aria-label="暫存留守草稿">
                  <Save size={16} />暫存
                </Button>
                <Button className="flex-1 !whitespace-normal py-3 text-base leading-snug" disabled={busy || stayBlockers.length > 0} onClick={() => commitStaybehind('PENDING_COMMANDER')}>
                  <Send size={18} className="shrink-0" /><span>{busy ? '送出中…' : `送連長核定（${checkedIds.size} 人）`}</span>
                </Button>
              </>
            )}
          />
        )}

        {stayDrafts.length > 0 && (
          <div className="space-y-1 border-t border-stone-100 pt-2 text-xs">
            <div className="font-bold text-stone-700">現有留守草稿明細：</div>
            {stayDrafts.slice(0, 12).map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-stone-50 px-2.5 py-1.5">
                <span><b>{d.personDisplayName}</b>｜留守 {d.staybehindDays} 日（{d.staybehindReason}）</span>
                <ScheduleStatusTag status={d.status} />
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
