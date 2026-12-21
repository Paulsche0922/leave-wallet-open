import { AlertTriangle } from 'lucide-react';
import { RESIDENCE_LABELS } from '../../constants/leaveTypes';
import type { Personnel, WeeklyScheduleMode } from '../../types/models';
import type { DailyTierManning, DutyConflictAlert } from '../../utils/manningCalculator';
import { formatShortIso } from '../../utils/taipeiTime';
import type { PersonSlotPreview, RangeDayCalc } from '../../utils/unitCalendarEngine';
import { Badge, Empty } from '../ui';
import PersonTileGrid, { type PersonTile } from '../people/PersonTileGrid';
import { PunishmentTag } from './StatusTag';

export function HrStep4ConfirmBox({
  checkedList, previews, range, batchLabel, rangeManning, dutyConflicts, confirmedTimes, onToggleConfirm,
}: {
  checkedList: readonly Personnel[];
  previews: ReadonlyMap<string, PersonSlotPreview>;
  range: RangeDayCalc;
  batchLabel: string;
  rangeManning: readonly DailyTierManning[];
  dutyConflicts: readonly DutyConflictAlert[];
  confirmedTimes: boolean;
  onToggleConfirm: (v: boolean) => void;
}) {
  return (
    <div className="space-y-2 rounded-xl bg-emerald-50/80 p-3 text-xs ring-1 ring-emerald-300" data-testid="hr-step-4-confirm">
      <div className="flex flex-wrap items-center justify-between gap-1 font-black text-emerald-950">
        <span>確認已選人數（共 {checkedList.length} 人）及每人放假、收假時間</span>
        <Badge tone="green">{batchLabel || '第一梯'}・放 {range.scheduledDays} 日</Badge>
      </div>
      <ul className="max-h-48 divide-y divide-emerald-200/70 overflow-y-auto rounded-lg bg-white p-2 ring-1 ring-emerald-200">
        {checkedList.map((p) => {
          const pv = previews.get(p.personId);
          if (!pv) return null;
          return (
            <li key={p.personId} className="flex flex-wrap items-center justify-between gap-1 py-1.5">
              <span className="font-bold text-stone-900">
                {pv.personDisplayName}（{pv.department}・{RESIDENCE_LABELS[pv.residenceZone]}）
              </span>
              <span className="inline-flex items-center gap-1 font-black text-brand-800">
                {pv.startAt && pv.endAt ? `${formatShortIso(pv.startAt)} 放 ～ ${formatShortIso(pv.endAt)} 收` : ''}
                {pv.earlyLeaveCutTo0800 && <PunishmentTag type="CANCEL_EARLY_LEAVE" detail="08:00放" />}
              </span>
            </li>
          );
        })}
      </ul>
      <SchedulerManningPreview rangeManning={rangeManning} dutyConflicts={dutyConflicts} checkedCount={checkedList.length} />
      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-white px-3 py-2 font-bold text-emerald-950 ring-1 ring-emerald-300">
        <input
          type="checkbox"
          aria-label="確認人數與放收假時間"
          className="h-4 w-4 accent-emerald-700"
          checked={confirmedTimes}
          onChange={(e) => onToggleConfirm(e.target.checked)}
        />
        <span>我已確認上述 {checkedList.length} 人之放假與收假時間無誤</span>
      </label>
    </div>
  );
}

export function SchedulerManningPreview({
  rangeManning, dutyConflicts, checkedCount,
}: {
  rangeManning: readonly DailyTierManning[];
  dutyConflicts: readonly DutyConflictAlert[];
  checkedCount: number;
}) {
  if (rangeManning.length === 0) return null;
  return (
    <div className="space-y-1.5 rounded-xl bg-stone-50 p-2.5 text-xs ring-1 ring-stone-200" data-testid="scheduler-manning-preview">
      <div className="font-bold text-stone-800">每日官／士／兵在營留守即時試算（含本次勾選 {checkedCount} 人）</div>
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {rangeManning.map((m) => (
          <div key={m.date} className={`rounded-lg p-2 ring-1 ${m.alerts.length ? 'bg-amber-50 ring-amber-300' : 'bg-white ring-stone-200'}`}>
            <div className="flex items-center justify-between font-bold">
              <span>{m.date.slice(5)}</span>
              <span>在營 {m.inCampTotal}/{m.totalActive}（官{m.byTier.OFFICER.inCamp}・士{m.byTier.NCO.inCamp}・兵{m.byTier.ENLISTED.inCamp}）</span>
            </div>
            {m.alerts.map((al, i) => (
              <div key={i} className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-amber-800">
                <AlertTriangle size={12} />{al}
              </div>
            ))}
          </div>
        ))}
      </div>
      {dutyConflicts.map((c, idx) => (
        <div key={idx} className="flex items-center gap-1 font-bold text-red-700" data-testid="duty-conflict-alert">
          <AlertTriangle size={13} />{c.message}
        </div>
      ))}
    </div>
  );
}

export interface BatchPersonChecklistProps {
  shownPeople: readonly Personnel[];
  previews: ReadonlyMap<string, PersonSlotPreview>;
  checkedIds: ReadonlySet<string>;
  mode: WeeklyScheduleMode;
  onTogglePerson: (personId: string) => void;
}

/**
 * 依排組分區的「人員格子」選人：一人一格（階級＋姓名），點一下選取／取消，每組可一鍵全選，
 * 已排過或禁足者顯示灰格與原因；人數不設上限。
 */
export default function BatchPersonChecklist({
  shownPeople, previews, checkedIds, mode, onTogglePerson,
}: BatchPersonChecklistProps) {
  if (shownPeople.length === 0) return <Empty>無符合條件人員</Empty>;
  const tiles: PersonTile[] = shownPeople.map((p) => {
    const pr = p.approvedProfile ?? p.submittedProfile;
    const pv = previews.get(p.personId);
    const off = Boolean(pv && (pv.blockedByConfinement || pv.blockedByOverlap));
    const tag = pv?.blockedByConfinement ? '禁足' : pv?.blockedByOverlap ? '已排' : pv?.earlyLeaveCutTo0800 ? '08:00放'
      : mode === 'STAYBEHIND' && pv?.staybehind?.conflicts.length ? '⚠️有休假' : undefined;
    return { id: p.personId, dept: pr.department, rank: pr.rank, name: pr.name, tag, disabled: off, title: pv?.blockedReason ?? undefined };
  });
  const notes = shownPeople.flatMap((p) => {
    const pv = previews.get(p.personId);
    if (!pv) return [];
    const out: { key: string; testid: string; tone: string; text: string }[] = [];
    if (pv.blockedReason) out.push({ key: `b${p.personId}`, testid: `blocked-reason-${p.personId}`, tone: 'text-red-700', text: `${pv.personDisplayName}：${pv.blockedReason}` });
    if (!checkedIds.has(p.personId)) return out;
    if (mode === 'STAYBEHIND' && pv.staybehind && pv.staybehind.newDates.length > 0) {
      out.push({ key: `s${p.personId}`, testid: `stay-preview-${p.personId}`, tone: 'text-stone-800', text: `${pv.personDisplayName}：留守 ${pv.staybehind.newDates.map((d) => d.slice(5).replace('-', '/')).join('、')}（${pv.staybehind.newDates.length} 日）${pv.staybehindConfinement ? '・禁足留守不補假' : `・抵預假 ${pv.staybehind.totals.advanceOffsetDays} 日・新增補假 ${pv.staybehind.totals.compensatoryCreditDays} 日`}` });
    }
    if (mode === 'STAYBEHIND' && pv.staybehind && pv.staybehind.conflicts.length > 0) {
      out.push({ key: `c${p.personId}`, testid: `stay-conflict-${p.personId}`, tone: 'text-red-800', text: `⚠️ ${pv.personDisplayName} 排休與留守衝突：${pv.staybehind.conflicts.map((c) => `${c.date.slice(5).replace('-', '/')}（${c.label}）`).join('、')}・可照常送審，由連長逐筆決定` });
    }
    if (pv.otherMonthSlotsHint && !pv.blockedByOverlap) out.push({ key: `h${p.personId}`, testid: `hint-${p.personId}`, tone: 'text-amber-800', text: `提示（${pv.personDisplayName}）：${pv.otherMonthSlotsHint}` });
    return out;
  });

  return (
    <div className="space-y-3" data-testid="batch-person-checklist">
      <PersonTileGrid tiles={tiles} checkedIds={checkedIds} onToggle={onTogglePerson} testIdPrefix="batch-person-" />
      {notes.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-white p-2.5 text-xs font-bold ring-1 ring-stone-200">
          {notes.map((n) => <li key={n.key} data-testid={n.testid} className={n.tone}>{n.text}</li>)}
        </ul>
      )}
    </div>
  );
}
