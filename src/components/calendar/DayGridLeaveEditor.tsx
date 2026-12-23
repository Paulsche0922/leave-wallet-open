import { leaveAllowedForGender } from '../../utils/genderLeaveRules';
import { useMemo, useState } from 'react';
import { DAY_LEAVE_TYPE_KEYS, LEAVE_TYPES } from '../../constants/leaveTypes';
import { otherLeaveRemainText, SHARED_PERSONAL_TYPES } from '../../utils/savingsOrderEngine';
import type { LeaveType, RitualYearNotice, YMD } from '../../types/models';
import {
  cellsToSegments, countUnsetDays, segmentsToCells, summarizeCells, type DayCell, type HalfDayAdjust,
} from '../../utils/dayGridLeaveEngine';
import type { EffectiveProfile } from '../../utils/effectiveProfileResolver';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import { getRegularHolidayInfo, isRegularHolidayYmd, restDayTextCls } from '../../utils/nationalHolidays';
import type { LeaveSegmentDraft } from '../../utils/segmentedLeaveEngine';
import { dowLabel } from '../../utils/taipeiTime';
import HalfDayTimesCard from './HalfDayTimesCard';
import type { WalletYear } from '../../utils/walletEngine';
import { expandDates } from '../../utils/weeklyScheduleEngine';
import RitualLeavePicker from '../leave/RitualLeavePicker';
import EventLeavePicker from '../leave/EventLeavePicker';
import { isEventLeave } from '../../utils/eventLeaveEngine';
import LeaveTypeChips from '../leave/LeaveTypeChips';

const PICK_TYPES = DAY_LEAVE_TYPE_KEYS.filter((k) => k !== 'TRAINING_END');
const SAVINGS: LeaveType[] = ['COMFORT', 'COMPENSATORY', 'HONOR'];
const WEEK_HEAD = ['日', '一', '二', '三', '四', '五', '六'];

export interface DayGridLeaveEditorProps {
  rangeStart: YMD;
  rangeEnd: YMD;
  segments: readonly LeaveSegmentDraft[];
  onChangeSegments: (next: LeaveSegmentDraft[]) => void;
  defaultType: LeaveType;
  onChangeDefaultType: (t: LeaveType) => void;
  effProfile: EffectiveProfile;
  lockAdvanceLeave: boolean;
  reason: string;
  ritualNotices: readonly RitualYearNotice[];
  walletForYear: (year: number) => WalletYear;
  /** 續假：接在上一筆收假時間（ISO）後直接續休 */
  continuationFrom?: string | null;
}

/**
 * 請假假別「格子」編輯器：框選幾天就出現幾格（排成月曆週列），點一格再點假別即可改，
 * 週末與國定假日自動為紅色例假格（不扣額度）；可把某天拆成上午／下午不同假別，收假日可扣／加半日。
 */
export default function DayGridLeaveEditor({
  rangeStart, rangeEnd, segments, onChangeSegments, defaultType, onChangeDefaultType,
  effProfile, lockAdvanceLeave, reason, ritualNotices, walletForYear, continuationFrom,
}: DayGridLeaveEditorProps) {
  const fallback = defaultType === 'TRAINING_END' ? 'COMFORT' : defaultType;
  const { cells, adjust, head } = useMemo(
    () => segmentsToCells(rangeStart, rangeEnd, segments, null),
    [rangeStart, rangeEnd, segments, fallback],
  );
  const [picked, setPicked] = useState<YMD | null>(null);
  const [halfMode, setHalfMode] = useState(false);
  const pickedCell = cells.find((c) => c.date === picked && !c.regular) ?? null;
  const workCells = cells.filter((c) => !c.regular);
  const wallet = walletForYear(Number(rangeStart.slice(0, 4)));

  const remOf = (t: LeaveType) => wallet.rows.find((r) => r.leaveType === t)?.remaining ?? 0;
  const remainText = (t: LeaveType) => {
    if (t === 'ADVANCE') return `已欠 ${Math.max(0, remOf(t))} 日`;
    if (SAVINGS.includes(t)) return `剩 ${Math.max(0, remOf(t))} 日`;
    return otherLeaveRemainText(wallet.rows, t);
  };
  const sameYear = rangeStart.slice(0, 4) === rangeEnd.slice(0, 4);
  /** 額度不夠也能選：超過的日數自動改記預假；只有退伍欠假鎖定（預假不能用）時，沒額度的假別才反灰 */
  const disabledReason = (t: LeaveType) => {
    if (t === 'ADVANCE' && lockAdvanceLeave) return '退伍欠假鎖定';
    if (t === 'HONOR' && sameYear && remOf(t) < 0.5 && !wallet.rows.find((r) => r.leaveType === 'HONOR')?.usedDays) return '沒有榮譽假';
    if (!lockAdvanceLeave || !sameYear) return '';
    const shared = SHARED_PERSONAL_TYPES.includes(t) ? (wallet.rows.find((r) => r.leaveType === 'PERSONAL')?.remaining ?? null) : null;
    return (SAVINGS.includes(t) && remOf(t) < 0.5) || (shared !== null && shared < 0.5) ? '沒有額度' : '';
  };
  const pickTypes = PICK_TYPES.filter((t) => leaveAllowedForGender(effProfile.gender, t));
  const commit = (next: DayCell[], adj: HalfDayAdjust = adjust, hd: boolean = head) => onChangeSegments(cellsToSegments(next, adj, segments, fallback, hd));
  const setCell = (date: YMD, patch: Partial<DayCell>) => commit(cells.map((c) => (c.date === date ? { ...c, ...patch } : c)));
  const setAll = (t: LeaveType) => {
    onChangeDefaultType(t);
    commit(cells.map((c) => ({ ...c, am: t, pm: t })));
  };
  const fillFrom = (date: YMD, t: LeaveType) => commit(cells.map((c) => (c.date >= date ? { ...c, am: t, pm: t } : c)));

  const lead = cells.length ? new Date(`${cells[0].date}T12:00:00+08:00`).getUTCDay() : 0;
  const summary = summarizeCells(cells, adjust, head);
  const regCount = cells.length - workCells.length;
  const lastIsSplit = workCells.length > 0 && workCells[workCells.length - 1].am !== workCells[workCells.length - 1].pm;

  const typePicker = (value: LeaveType | null, onPick: (t: LeaveType) => void, label = '') => (
    <LeaveTypeChips value={value} onPick={onPick} types={pickTypes} remainText={remainText} label={label} noteFor={noteFor}
      disabledReason={(t) => (value === t ? '' : disabledReason(t))} />
  );
  /** 這次用掉多少、用完剩多少（原本「我可以用的假」那塊併進假別圖示） */
  const noteFor = (t: LeaveType) => {
    const n = summary.find((s) => s.leaveType === t)?.days ?? 0;
    if (!n) return null;
    if (t === 'ADVANCE') return { text: `這次再欠 ${n}`, bad: false };
    const r = wallet.rows.find((x) => x.leaveType === t)?.remaining;
    if (r === null || r === undefined) return { text: `這次 ${n} 日`, bad: false };
    const after = Math.round((Math.max(0, r) - n) * 2) / 2;
    return after < 0 ? { text: `不夠 ${-after} 日`, bad: true } : { text: `這次 ${n} → 剩 ${after}`, bad: false };
  };
  const unsetDays = countUnsetDays(cells);
  const allSame = workCells.length > 0 && workCells.every((c) => c.am === workCells[0].am && c.pm === workCells[0].am) ? workCells[0].am : null;

  return (
    <div className="space-y-3" data-testid="leave-fields-days">
      {workCells.length > 0 && (
        <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200" data-testid="day-grid-set-all">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
            <span className="text-sm font-black text-stone-900">① 要用哪種假？點一下，平日全部套用</span>
            {unsetDays > 0
              ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-black text-amber-900 ring-1 ring-amber-300">還有 {unsetDays} 天沒選</span>
              : <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-black text-emerald-800 ring-1 ring-emerald-300">✓ 每天都選好了</span>}
          </div>
          <p className="mb-1.5 text-xs font-bold text-stone-600">每顆下面＝我 {wallet.year} 年還可以用的假；選了會顯示「這次用幾日 → 剩幾日」</p>
          {typePicker(allSame, setAll, '全部設為')}
          <div className="mt-2 rounded-lg bg-brand-50 px-2 py-1.5 text-xs font-black text-brand-900">建議順序：慰假 → 補假 → 榮譽假，都用完才用事假或預假（預假＝先借部隊的假，之後要還）</div>
          <p className="mt-1.5 text-[11px] font-semibold text-stone-500">想混用不同假別，再到下面點格子一天一天改。</p>
        </div>
      )}

      <div data-testid="day-grid">
        <div className="mb-1 text-sm font-black text-stone-800">② 點格子改那一天（虛線＝還沒選；紅色＝週末／國定假日，自動算例假不扣）</div>
        <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-stone-500">
          {WEEK_HEAD.map((w, i) => <div key={w} className={i === 0 || i === 6 ? 'text-red-600' : ''}>{w}</div>)}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
          {cells.map((c) => {
            const reg = c.regular ? getRegularHolidayInfo(c.date) : null;
            const split = !c.regular && c.am !== c.pm;
            const blank = !c.regular && !c.am && !c.pm;
            const pal = getLeaveBlockPalette(c.regular ? 'REGULAR' : c.am ?? 'SELECTED');
            const pmPal = getLeaveBlockPalette(c.pm ?? 'SELECTED');
            const nm = (t: LeaveType | null) => (t ? LEAVE_TYPES[t].label : '未選');
            const sel = picked === c.date && !c.regular;
            return (
              <button key={c.date} type="button" disabled={c.regular}
                data-testid={c.regular ? `holiday-auto-regular-${c.date}` : `day-cell-${c.date}`}
                aria-label={`${c.date.slice(5).replace('-', '/')}（${dowLabel(c.date)}）${c.regular ? '例假' : split ? `上午${nm(c.am)}下午${nm(c.pm)}` : nm(c.am)}`}
                onClick={() => { setPicked(sel ? null : c.date); setHalfMode(split); }}
                className={`flex min-h-[56px] flex-col overflow-hidden rounded-lg ${blank ? 'border-2 border-dashed border-stone-400 bg-white' : 'ring-1'} ${sel ? 'ring-[3px] ring-stone-900' : ''} ${split ? 'bg-white ring-stone-300' : blank ? '' : pal.blockCls}`}>
                <span className={`pt-0.5 text-[13px] font-black leading-tight ${restDayTextCls(c.date)}`}>{Number(c.date.slice(8))}</span>
                {split ? (
                  <span className="flex flex-1 flex-col text-[9px] font-black leading-tight">
                    <span className={`flex-1 ${c.am ? pal.swatchCls : 'bg-stone-100 text-stone-500'}`}>上{c.am ? pal.shortTag.slice(0, 1) : '?'}</span>
                    <span className={`flex-1 ${c.pm ? pmPal.swatchCls : 'bg-stone-100 text-stone-500'}`}>下{c.pm ? pmPal.shortTag.slice(0, 1) : '?'}</span>
                  </span>
                ) : blank ? (
                  <span className="mx-0.5 mb-0.5 mt-auto rounded bg-stone-100 px-0.5 text-[10px] font-black leading-snug text-stone-500">未選</span>
                ) : (
                  <span className={`mx-0.5 mb-0.5 mt-auto rounded px-0.5 text-[9px] font-black leading-snug ${pal.swatchCls}`}>
                    {reg?.nationalHoliday ? reg.nationalHoliday.shortName.slice(0, 2) : pal.shortTag}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {pickedCell && (
        <div className="space-y-2 rounded-xl bg-white p-3 ring-2 ring-stone-900" data-testid="day-cell-sheet">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-black">{pickedCell.date.slice(5).replace('-', '/')}（週{dowLabel(pickedCell.date)}）要請什麼假？</span>
            <button type="button" className="min-h-[36px] rounded-lg bg-stone-100 px-2.5 text-xs font-bold ring-1 ring-stone-300"
              onClick={() => { if (halfMode) setCell(pickedCell.date, { pm: pickedCell.am }); setHalfMode(!halfMode); }}>
              {halfMode ? '改回整天同一種假' : '上午／下午分開選'}
            </button>
          </div>
          {halfMode ? (
            <>
              <div className="text-xs font-bold text-stone-600">上午</div>
              {typePicker(pickedCell.am, (t) => setCell(pickedCell.date, { am: t }), '上午')}
              <div className="text-xs font-bold text-stone-600">下午</div>
              {typePicker(pickedCell.pm, (t) => setCell(pickedCell.date, { pm: t }), '下午')}
            </>
          ) : (
            typePicker(pickedCell.am === pickedCell.pm ? pickedCell.am : null, (t) => setCell(pickedCell.date, { am: t, pm: t }), '這天')
          )}
          <div className="flex flex-wrap gap-1.5">
            {!halfMode && pickedCell.am && pickedCell.date !== workCells[workCells.length - 1]?.date && (
              <button type="button" className="min-h-[36px] rounded-lg bg-stone-100 px-2.5 text-xs font-bold ring-1 ring-stone-300"
                onClick={() => fillFrom(pickedCell.date, pickedCell.am!)}>
                這天之後都用「{LEAVE_TYPES[pickedCell.am].label}」
              </button>
            )}
            <button type="button" className="min-h-[36px] rounded-lg bg-brand-800 px-3 text-xs font-bold text-white" onClick={() => setPicked(null)}>完成</button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold" data-testid="day-grid-summary">
        <span className="text-stone-600">小計：</span>
        {summary.map((s) => (
          <span key={s.leaveType} className={`rounded-md px-2 py-0.5 ${getLeaveBlockPalette(s.leaveType).swatchCls}`}>{LEAVE_TYPES[s.leaveType].label} {s.days} 日</span>
        ))}
        {regCount > 0 && <span className={`rounded-md px-2 py-0.5 ${getLeaveBlockPalette('REGULAR').swatchCls}`}>例假 {regCount} 日免扣</span>}
      </div>

      {cells.length > 0 && (
        <HalfDayTimesCard firstDate={cells[0].date} lastDate={cells[cells.length - 1].date} head={head} adjust={adjust} effProfile={effProfile}
          onChange={(adj, hd) => commit(cells, adj, hd)} lastIsSplit={lastIsSplit} continuationFrom={continuationFrom ?? null}
          singleWorkDay={workCells.length === 1 && cells.length === 1}
          halfTypePicker={workCells.length === 0 && (head || adjust > 0)
            ? typePicker(segments[0]?.leaveType ?? fallback, (t) => { onChangeDefaultType(t); onChangeSegments(cellsToSegments(cells, adjust, segments, t, head)); })
            : null} />
      )}

      {segments.map((seg, idx) => (seg.leaveType !== 'INDIGENOUS' ? null : (
        <RitualLeavePicker key={seg.id} index={idx} effProfile={effProfile}
          allocation={{
            leaveType: 'INDIGENOUS', days: Math.max(0.5, seg.days - expandDates(seg.startDate, seg.endDate).filter((d) => isRegularHolidayYmd(d)).length), reason,
            ritualRelation: seg.ritualRelation ?? 'SELF', ritualTribe: seg.ritualTribe, ritualCeremonyId: seg.ritualCeremonyId,
          }}
          allocatedDates={expandDates(seg.startDate, seg.endDate).filter((d) => !isRegularHolidayYmd(d))}
          leaveStartDate={seg.startDate} leaveEndDate={seg.endDate} ritualNotices={ritualNotices} walletForYear={walletForYear}
          onChange={(patch) => onChangeSegments(segments.map((s) => (s.leaveType !== 'INDIGENOUS' ? s : {
            ...s,
            ...(patch.ritualRelation ? { ritualRelation: patch.ritualRelation } : {}),
            ...(patch.ritualTribe !== undefined ? { ritualTribe: patch.ritualTribe } : {}),
            ...(patch.ritualCeremonyId !== undefined ? { ritualCeremonyId: patch.ritualCeremonyId } : {}),
          })))}
        />
      )))}

      {[...new Set(segments.filter((s) => !s.unset && isEventLeave(s.leaveType)).map((s) => s.leaveType))].map((t) => {
        const first = segments.find((s) => s.leaveType === t)!;
        return (
          <EventLeavePicker key={t} leaveType={t} eventDate={first.eventDate} eventRelation={first.eventRelation} serviceType={effProfile.serviceType}
            onChange={(patch) => onChangeSegments(segments.map((s) => (s.leaveType !== t ? s : { ...s, ...patch })))} />
        );
      })}
    </div>
  );
}
