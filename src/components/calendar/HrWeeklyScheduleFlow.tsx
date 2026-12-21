import { useEffect, useMemo, useState } from 'react'; import { useHonorGrants } from '../../services/honorGrantService';
import { useAdvanceOffsets } from '../../services/advanceOffsetService';
import { CalendarPlus, PenLine, Save, Search, Send } from 'lucide-react';
import { db } from '../../config/firebase';
import type { RuleStatusMap } from '../../constants/leaveRulesHelp';
import { personName, usePeopleGroups } from '../../hooks/useLedger';
import { deleteCalendarDraftEntries, submitCalendarDraftsToCommander } from '../../services/unitCalendarService';
import { saveWeeklySchedulesBatch } from '../../services/weeklyScheduleService';
import { deletePeopleGroup, savePeopleGroup } from '../../services/peopleGroupService';
import type {
  DutyRoster, HistoryEntry, LeaveRecord, LeaveRequest, ManningRulesConfig, OpeningBalance, Personnel,
  Punishment, WeeklyScheduleEntry, YMD,
} from '../../types/models';
import {
  planBatch, recentLeaveBatches, type BatchPersonContext, type PersonBatchChoice, type ScheduleBatchGroup,
} from '../../utils/batchProxyFillEngine';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { computeDailyManningRange, detectDutyConflicts } from '../../utils/manningCalculator';
import { summarizePunishments } from '../../utils/punishmentEngine';
import { computeDischarge } from '../../utils/separationAndDischargeEngine';
import { buildCalendarSlotEntry, computeSelectedRangeDays, previewPersonCalendarSlot } from '../../utils/unitCalendarEngine';
import { buildWalletYear } from '../../utils/walletEngine';
import { Badge, Button, Card, Input, Notice } from '../ui';
import BatchPersonChecklist, { SchedulerManningPreview } from './BatchPersonChecklist';
import BatchQuickListsBar from './BatchQuickListsBar';
import HrBatchDateStep from './HrBatchDateStep';
import HrBatchHalfDayStep, { type HalfAdj } from './HrBatchHalfDayStep';
import LeaveWizard from './LeaveWizard';
import HrBatchLeaveTypeStep from './HrBatchLeaveTypeStep';
import HrSavedScheduleBlocksCard, { groupDraftScheduleBlocks, nextAutoBlockLabel } from './HrSavedScheduleBlocksCard';

export interface HrWeeklyScheduleFlowProps {
  pickStart: YMD | null;
  pickEnd: YMD | null;
  onResetDates: () => void;
  activePeople: readonly Personnel[];
  allSchedules: readonly WeeklyScheduleEntry[];
  allRecords: readonly LeaveRecord[];
  allRequests: readonly LeaveRequest[];
  allPunishments: readonly Punishment[];
  allOpenings: readonly OpeningBalance[];
  allHistory: readonly HistoryEntry[];
  rules: RuleStatusMap;
  manningRules: ManningRulesConfig;
  duty: DutyRoster | null;
  actorUid: string;
  today: YMD;
}

type Tab = 'fill' | 'report';
const tabCls = (on: boolean) => `flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl px-2 text-xs font-black ring-1 ${on ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-stone-800 ring-stone-300'}`;

/**
 * 假參「批次代填」排假（三個入口：批次代填／待審／呈報）：
 * ① 月曆框選起訖 ➔ ② 搜尋／篩選或用上次名單、常用名單、複製上一批選人 ➔ ③ 同批套同假別、需要時逐人調整
 * ➔ 存成一批（草稿）➔ 繼續下一批 ➔ 到「呈報」勾選多批一次送連長。代填≠核定，核定與剔退仍由連長決定。
 */
export default function HrWeeklyScheduleFlow({
  pickStart, pickEnd, onResetDates, activePeople, allSchedules, allRecords, allRequests, allPunishments,
  allOpenings, allHistory, rules, manningRules, duty, actorUid, today,
}: HrWeeklyScheduleFlowProps) { const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const leaveDrafts = useMemo(() => allSchedules.filter((s) => s.status === 'DRAFT' && s.mode === 'LEAVE'), [allSchedules]);
  const savedBlocks = useMemo(() => groupDraftScheduleBlocks(leaveDrafts), [leaveDrafts]);
  const returnedCount = useMemo(() => leaveDrafts.filter((s) => s.rejectionReason).length, [leaveDrafts]);
  const recentBatches = useMemo(() => recentLeaveBatches(allSchedules), [allSchedules]);

  const groups = usePeopleGroups(true);
  const [tab, setTab] = useState<Tab>('fill');
  const [halfAdj, setHalfAdj] = useState<Map<string, HalfAdj>>(() => new Map());
  const [batchLabel, setBatchLabel] = useState<string>(() => nextAutoBlockLabel(savedBlocks));
  const [labelTouched, setLabelTouched] = useState(false);
  const [q, setQ] = useState('');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [defaultPick, setDefaultPick] = useState<PersonBatchChoice>({ choice: 'MEMBER_REPORT', reason: '' });
  const [overrides, setOverrides] = useState<Map<string, PersonBatchChoice>>(() => new Map());
  const [msg, setMsg] = useState<{ tone: 'green' | 'red' | 'amber'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [wizKey, setWizKey] = useState(0);

  useEffect(() => { if (!labelTouched) setBatchLabel(nextAutoBlockLabel(savedBlocks)); }, [savedBlocks, labelTouched]);
  useEffect(() => { setHalfAdj(new Map()); }, [pickStart, pickEnd]);

  const range = useMemo(
    () => (pickStart && pickEnd ? computeSelectedRangeDays(pickStart, pickEnd, false) : null),
    [pickStart, pickEnd],
  );
  /** 每人放假／收假是否多請半天（步驟 ③）；沒調整就用這批的區間 */
  const adjOf = (pid: string): HalfAdj => halfAdj.get(pid) ?? { head: false, tail: false };
  const rangeOf = (pid: string) => {
    const a = adjOf(pid);
    return range && (a.head || a.tail) ? computeSelectedRangeDays(range.startDate, range.endDate, a.tail, a.head) ?? range : range!;
  };
  const punsOf = (pid: string) => allPunishments.filter((p) => p.personId === pid);
  const slotArgs = (p: Personnel) => ({
    person: p, punishments: punsOf(p.personId), existingSchedules: allSchedules,
    existingRecords: allRecords, existingRequests: allRequests, mode: 'LEAVE' as const, today,
  });

  const previews = useMemo(() => {
    const m = new Map<string, ReturnType<typeof previewPersonCalendarSlot>>();
    if (!range) return m;
    for (const p of activePeople) m.set(p.personId, previewPersonCalendarSlot({ ...slotArgs(p), range: rangeOf(p.personId) }));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, halfAdj, activePeople, allSchedules, allRecords, allRequests, allPunishments, today]);

  const checkedList = useMemo(() => activePeople.filter((p) => checkedIds.has(p.personId)), [activePeople, checkedIds]);

  /** 每位勾選人員之存摺剩餘額度與退伍欠假鎖（供同批套假別檢查） */
  const ctxOf = (p: Personnel, year: number): BatchPersonContext => {
    const op = allOpenings.find((o) => o.personId === p.personId && o.year === year) ?? null;
    const eff = resolveEffectiveProfile(p);
    const w = buildWalletYear({ honorGrants, advanceOffsets,
      personId: p.personId, year, history: allHistory, records: allRecords, schedules: allSchedules,
      opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: eff.isIndigenous, rules,
      returnResetDate: p.returnResetDate ?? null, person: p,
    });
    const rem = (t: string) => w.rows.find((r) => r.leaveType === t)?.remaining ?? null;
    const dis = computeDischarge({
      today, expectedDischargeDate: eff.expectedDischargeDate || null, comfortRemaining: rem('COMFORT') ?? 0,
      compensatory: rem('COMPENSATORY') ?? 0, honor: rem('HONOR') ?? 0, advanceDebt: rem('ADVANCE') ?? 0,
      unexecutedConfinementDays: summarizePunishments(punsOf(p.personId), today).unexecutedConfinementDays, rules,
    });
    return { personId: p.personId, name: personName(p), remainingOf: rem, advanceLocked: dis.lockAdvanceLeave };
  };

  const batch = useMemo(() => {
    if (!range) return null;
    const year = Number(range.startDate.slice(0, 4));
    return planBatch({
      people: checkedList.map((p) => ctxOf(p, year)), defaultPick, overrides,
      nonRegularDays: range.nonRegularDays, nonRegularDaysOf: (pid) => rangeOf(pid).nonRegularDays, startDate: range.startDate, endDate: range.endDate, schedules: allSchedules,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, halfAdj, checkedList, defaultPick, overrides, allSchedules, allRecords, allOpenings, allHistory, allPunishments, rules, today]);

  const simulatedSlots = useMemo(() => {
    if (!range) return allSchedules;
    const added = checkedList
      .map((p) => buildCalendarSlotEntry({ ...slotArgs(p), range: rangeOf(p.personId), batchLabel, staybehindReason: '', submitStatus: 'DRAFT', actorUid }).entry)
      .filter((e): e is WeeklyScheduleEntry => !!e);
    return [...allSchedules, ...added];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, halfAdj, checkedList, allSchedules, allRecords, allRequests, allPunishments, batchLabel, actorUid, today]);

  const rangeManning = useMemo(() => (!range ? [] : computeDailyManningRange({
    rangeStart: range.startDate, rangeEnd: range.endDate,
    activeRoster: activePeople.map((p) => ({ personId: p.personId, rankTier: (p.approvedProfile ?? p.submittedProfile).rankTier, employmentStatus: p.employmentStatus })),
    slots: simulatedSlots, rules: manningRules,
  })), [range, activePeople, simulatedSlots, manningRules]);
  const dutyConflicts = useMemo(() => {
    const nameMap = new Map(activePeople.map((p) => [p.personId, personName(p)]));
    return detectDutyConflicts({ slots: simulatedSlots, duty, nameOf: (pid) => nameMap.get(pid) ?? pid });
  }, [simulatedSlots, duty, activePeople]);

  const shownPeople = useMemo(() => {
    const kw = q.trim();
    return activePeople.filter((p) => {
      const pr = p.approvedProfile ?? p.submittedProfile;
      return !kw || pr.name.includes(kw) || pr.rank.includes(kw) || p.phone.includes(kw);
    });
  }, [activePeople, q]);

  const blockedText = (pid: string) => {
    if (!activePeople.some((p) => p.personId === pid)) return '已不在現員名冊';
    if (!range) return null; // 尚未框選日期：先選人，框選後再逐人檢查
    const pv = previews.get(pid);
    return !pv ? '已不在現員名冊' : pv.blockedByConfinement || pv.blockedByOverlap ? (pv.blockedReason ?? '此區間不可排') : null;
  };
  const togglePerson = (pid: string) => {
    if (blockedText(pid)) return;
    setCheckedIds((prev) => { const n = new Set(prev); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  };
  /** 名單加入：可排者加入勾選；不能排者逐人列出原因，不默默略過 */
  const addPeople = (ids: readonly string[], source: string) => {
    const nameMap = new Map(activePeople.map((p) => [p.personId, personName(p)]));
    const ok: string[] = [];
    const skipped: string[] = [];
    for (const id of new Set(ids)) {
      const why = blockedText(id);
      if (why) skipped.push(`${nameMap.get(id) ?? id}（${why}）`);
      else ok.push(id);
    }
    setCheckedIds((prev) => new Set([...prev, ...ok]));
    setMsg({ tone: skipped.length ? 'amber' : 'green', text: `已從${source}加入 ${ok.length} 人${skipped.length ? `；${skipped.length} 人無法排入：${skipped.join('、')}` : ''}` });
  };
  const copyBatch = (g: ScheduleBatchGroup) => {
    setDefaultPick({ choice: g.dominantChoice, reason: g.entries[0]?.allocations?.[0]?.reason ?? '' });
    setOverrides(new Map());
    addPeople(g.entries.map((e) => e.personId), `上一批「${g.batchLabel}」（假別已帶入，日期依本次框選）`);
  };
  const setOverride = (pid: string, pick: PersonBatchChoice | null) => setOverrides((prev) => {
    const n = new Map(prev); if (pick) n.set(pid, pick); else n.delete(pid); return n;
  });

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };

  const saveBlock = async () => {
    if (!range || !batch) return setMsg({ tone: 'red', text: '請先在上方月曆框選這一批的起訖日期' });
    if (checkedList.length === 0) return setMsg({ tone: 'red', text: '請至少勾選 1 名人員' });
    if (batch.issues.length) return setMsg({ tone: 'red', text: `尚有 ${batch.issues.length} 項未修正，未存檔：${batch.issues.join('；')}` });
    const label = batchLabel.trim() || nextAutoBlockLabel(savedBlocks);
    const entries: WeeklyScheduleEntry[] = [];
    const errs: string[] = [];
    for (const p of checkedList) {
      const res = buildCalendarSlotEntry({ ...slotArgs(p), range: rangeOf(p.personId), batchLabel: label, staybehindReason: '', submitStatus: 'DRAFT', actorUid });
      if (res.error || !res.entry) { errs.push(res.error ?? `${personName(p)} 排表檢核失敗`); continue; }
      const alloc = batch.plans.get(p.personId)?.allocations ?? [];
      entries.push({ ...res.entry, allocations: alloc, ...(alloc.length ? { proxyFilledByUid: actorUid } : {}) });
    }
    if (errs.length) return setMsg({ tone: 'red', text: `未存檔，請先處理：${errs.join('；')}` });
    await run(async () => {
      const rep = await saveWeeklySchedulesBatch(db, entries, actorUid);
      setCheckedIds(new Set()); setOverrides(new Map()); setHalfAdj(new Map()); setLabelTouched(false); setWizKey((k) => k + 1); onResetDates();
      return `已存成「${label}」（${shortRangeText}｜${range.scheduledDays} 日｜${rep.successCount} 人${rep.failureCount ? `，${rep.failureCount} 人失敗` : ''}）。可繼續框選下一批，或到「呈報」一起送連長。`;
    });
  };

  const hrBlockers = [
    ...(!range ? ['請先在月曆框選這一批的日期'] : []),
    ...(range && !(range.nonRegularDays > 0) ? ['框選的日期全是例假（週末／國定假日本來就放），不用排休；請改框選含平日的日期'] : []),
    ...(checkedList.length === 0 ? ['請至少勾選 1 名人員'] : []),
    ...(range && batch ? batch.issues : []),
  ];

  const shortRangeText = range ? `${range.startDate.slice(5).replace('-', '/')}–${range.endDate.slice(5).replace('-', '/')}` : '';

  return (
    <Card
      title={<span className="flex items-center gap-1.5"><CalendarPlus size={18} />批次代填排假（選日期 ➔ 選人 ➔ 套假別 ➔ 存一批 ➔ 一起呈報）</span>}
      right={<Badge tone="blue">在職現員 {activePeople.length} 人</Badge>}
    >
      <div className="space-y-3.5" data-testid="hr-weekly-schedule-flow">
        <nav className="flex gap-1.5" aria-label="假參排假入口">
          <button type="button" data-testid="hr-tab-fill" className={tabCls(tab === 'fill')} onClick={() => setTab('fill')}><PenLine size={14} />批次代填</button>
          <button type="button" data-testid="hr-tab-report" className={tabCls(tab === 'report')} onClick={() => setTab('report')}><Send size={14} />呈報 {savedBlocks.length} 批{returnedCount ? <span className="rounded-full bg-red-600 px-1.5 text-[10px] text-white" data-testid="hr-returned-count">退回 {returnedCount}</span> : null}</button>
        </nav>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        {tab === 'fill' && msg?.tone === 'green' && savedBlocks.length > 0 && (
          <button type="button" data-testid="hr-go-report" onClick={() => setTab('report')}
            className="tap flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-amber-400 text-base font-black text-stone-950">
            <Send size={18} />排好了？去呈報連長（{savedBlocks.length} 批）
          </button>
        )}

        {tab === 'report' ? (
          <HrSavedScheduleBlocksCard
            blocks={savedBlocks} busy={busy}
            onRemoveBlock={(es) => run(async () => { await deleteCalendarDraftEntries(db, es); setLabelTouched(false); return `已移除草稿批次（共 ${es.length} 人）`; })}
            onSubmitToCommander={(es, n) => run(async () => {
              const rep = await submitCalendarDraftsToCommander(db, es, actorUid);
              setLabelTouched(false); setTab('fill');
              return `已將整份週表（共 ${n} 個區塊・${rep.successCount} 人次）一次呈報連長核定。連長核定前不會出現在正式行事曆，也不會扣假。`;
            })}
          />
        ) : (
          <>
            <LeaveWizard
              testId="hr-schedule-wizard" resetKey={`${range ? `${range.startDate}|${range.endDate}` : ''}|${wizKey}`} busy={busy} canSubmit={hrBlockers.length === 0}
              blockers={hrBlockers} blockerStep={(t) => (/框選|例假/.test(t) ? 0 : /勾選 1 名/.test(t) ? 1 : /提早半天/.test(t) ? 2 : 3)}
              steps={[
                { key: 'date', label: '日期', title: '確認日期與這一批的名稱', content: (
                  <HrBatchDateStep
                    range={range} shortRangeText={shortRangeText} batchLabel={batchLabel}
                    onBatchLabel={(v) => { setBatchLabel(v); setLabelTouched(true); }}
                    onReset={onResetDates}
                  />
                ) },
                { key: 'people', label: '選人', title: `這一批有誰？點名字勾選（已選 ${checkedList.length} 人）`, content: (
                  <div className="space-y-2.5" data-testid="hr-step-2-people">
                    <label className="relative block">
                      <Search size={15} className="pointer-events-none absolute left-3 top-3.5 text-stone-400" />
                      <Input aria-label="分梯搜尋人員" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋姓名／階級／手機" />
                    </label>
                    <BatchPersonChecklist shownPeople={shownPeople} previews={previews} checkedIds={checkedIds} mode="LEAVE" onTogglePerson={togglePerson} />
                    <BatchQuickListsBar
                      recentBatches={recentBatches} groups={groups.data} checkedIds={checkedIds} busy={busy}
                      onAddPeople={addPeople} onCopyBatch={copyBatch} onClearChecked={() => setCheckedIds(new Set())}
                      onSaveGroup={(name, id) => run(async () => { await savePeopleGroup(db, { id: id ?? undefined, name, personIds: [...checkedIds] }, actorUid); return `已${id ? '更新' : '存成'}群組「${name.trim()}」（${checkedIds.size} 人），手機與電腦都能用`; })}
                      onDeleteGroup={(g) => run(async () => { await deletePeopleGroup(db, g.id); return `已刪除群組「${g.name}」`; })}
                    />
                  </div>
                ) },
                { key: 'half', label: '放收假', title: '有沒有人要提早放或延後收？', content: range && checkedList.length > 0 ? (
                  <HrBatchHalfDayStep range={range} people={checkedList} nameOf={personName} adjOf={adjOf} punishmentsOf={punsOf} today={today}
                    onChange={(pid, patch) => setHalfAdj((m) => new Map(m).set(pid, { ...adjOf(pid), ...patch }))} onResetAll={() => setHalfAdj(new Map())} />
                ) : <Notice tone="amber">{range ? '還沒選人，請回上一步勾選人員。' : '請先在月曆框選這一批的日期。'}</Notice> },
                { key: 'type', label: '套假別', title: '選假別，確認後存成一批', content: range && checkedList.length > 0 && batch ? (
                  <>
                    <HrBatchLeaveTypeStep
                      range={range} checkedList={checkedList} nameOf={personName} defaultPick={defaultPick}
                      onDefaultPick={setDefaultPick} overrides={overrides} onOverride={setOverride}
                      plans={batch.plans} issues={batch.issues}
                    />
                    <SchedulerManningPreview rangeManning={rangeManning} dutyConflicts={dutyConflicts} checkedCount={checkedList.length} />
                  </>
                ) : <Notice tone="amber">{range ? '還沒選人，請回上一步勾選人員。' : '請先在月曆框選這一批的日期。'}</Notice> },
              ]}
              finalActions={(
                <Button data-testid="save-schedule-block-btn" className="flex-1 !whitespace-normal py-3 text-center text-base font-black leading-snug"
                  disabled={busy || hrBlockers.length > 0} onClick={saveBlock}>
                  <Save size={18} className="shrink-0" />
                  <span>存成「{batchLabel.trim() || nextAutoBlockLabel(savedBlocks)}」{range ? `（${shortRangeText}｜${checkedList.length} 人）` : ''}</span>
                </Button>
              )}
            />
          </>
        )}
      </div>
    </Card>
  );
}
