import { useMemo, useState } from 'react';
import {
  AlertTriangle, Ban, ChevronLeft, ChevronRight, Clock, Flag, Palmtree,
  Plus, Shield, Trash2,
} from 'lucide-react';
import { db } from '../../config/firebase';
import { removeUnitTask, upsertUnitTask } from '../../services/unitCalendarService';
import type { LeaveRecord, LeaveRequest, Punishment, UnitTask, WeeklyScheduleEntry, YMD } from '../../types/models';
import { daysInMonth } from '../../utils/comfortLeaveEngine';
import { inferRecordLeaveDates } from '../../utils/dailyLeaveAllocator';
import { getLeaveBlockPalette, type LeaveVisualTag } from '../../utils/leaveColorTheme';
import type { DailyTierManning } from '../../utils/manningCalculator';
import { getNationalHoliday, getRegularHolidayInfo } from '../../utils/nationalHolidays';
import { addDaysYmd, isWeekendYmd } from '../../utils/taipeiTime';
import { dateInRange } from '../../utils/weeklyScheduleEngine';
import { Badge, Button, Card, Field, Input, Notice, Select, Sheet } from '../ui';
import { TaskTag } from './StatusTag';

export interface PickedDayVisual {
  tag: LeaveVisualTag;
  badgeText: string;
}

export interface UnitMonthCalendarProps {
  year: number;
  month: number;
  today: YMD;
  onChangeMonth: (year: number, month: number) => void;
  manningByDate: ReadonlyMap<YMD, DailyTierManning>;
  unitTasks: readonly UnitTask[];
  mySchedules: readonly WeeklyScheduleEntry[];
  myRequests: readonly LeaveRequest[];
  myRecords?: readonly LeaveRecord[];
  myPunishments: readonly Punishment[];
  pickStart: YMD | null;
  pickEnd: YMD | null;
  pickedVisualByDate?: ReadonlyMap<YMD, PickedDayVisual>;
  onPickDate: (ymd: YMD) => void;
  selectionHint: string;
  canManageTasks: boolean;
  showManningAlerts: boolean;
  actorUid: string;
}

const DOW_HEADERS = ['日', '一', '二', '三', '四', '五', '六'];
const TASK_CAT_LABELS: Record<UnitTask['category'], string> = {
  TRAINING: '戰備訓練',
  MAINTENANCE: '裝備保養',
  INSPECTION: '督導整備',
  DUTY: '專案勤務',
};

/**
 * 統一月行事曆入口［月表］：
 * - 框選範圍內只要包含週六、週日或國定假日，即自動標示為「例假」（計入放假總天數，不扣慰假／補假等額度）；未選到的週末不自動排假。
 * - 框選日期後以對應假別／例假色塊即時顯示於月曆格。
 * - 連長核定後，使用者於月曆清楚看到自己的放假日期（我休）。
 */
export default function UnitMonthCalendar({
  year, month, today, onChangeMonth, manningByDate, unitTasks, mySchedules, myRequests,
  myRecords = [], myPunishments, pickStart, pickEnd, pickedVisualByDate,
  onPickDate, selectionHint, canManageTasks, showManningAlerts, actorUid,
}: UnitMonthCalendarProps) {
  const [taskSheet, setTaskSheet] = useState(false);
  const [tTitle, setTTitle] = useState('');
  const [tCat, setTCat] = useState<UnitTask['category']>('MAINTENANCE');
  const [tStart, setTStart] = useState<YMD>(today);
  const [tEnd, setTEnd] = useState<YMD>(today);
  const [tNote, setTNote] = useState('');
  const [taskErr, setTaskErr] = useState<string | null>(null);

  const ymPrefix = `${year}-${String(month).padStart(2, '0')}`;
  const totalDays = daysInMonth(year, month);
  const firstYmd = `${ymPrefix}-01`;
  const lastYmd = `${ymPrefix}-${String(totalDays).padStart(2, '0')}`;

  const leadingBlanks = useMemo(() => {
    return new Date(Date.UTC(year, month - 1, 1, 4)).getUTCDay(); // 週日起始
  }, [year, month]);

  const monthTasks = useMemo(
    () => unitTasks
      .filter((t) => t.startDate <= lastYmd && t.endDate >= firstYmd)
      .sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [unitTasks, firstYmd, lastYmd],
  );

  const stepMonth = (delta: number) => {
    const d = new Date(Date.UTC(year, month - 1 + delta, 1, 4));
    onChangeMonth(d.getUTCFullYear(), d.getUTCMonth() + 1);
  };

  const myStatusOn = (ymd: YMD): { kind: 'LEAVE' | 'PENDING' | 'STAY' | 'RESTRICT' | 'FRAG' | null; hours?: number } => {
    for (const s of mySchedules) {
      if (s.status === 'REJECTED_BY_HR' || s.status === 'DRAFT') continue;
      if (s.mode === 'LEAVE' && dateInRange(ymd, s.leaveStartDate, s.leaveEndDate)) {
        return { kind: s.status === 'APPROVED' ? 'LEAVE' : 'PENDING' };
      }
      if (s.mode === 'STAYBEHIND') {
        const sb = s.staybehindDates?.length ? s.staybehindDates : [addDaysYmd(s.weekStart, 5), addDaysYmd(s.weekStart, 6)];
        if (sb.includes(ymd)) return { kind: 'STAY' };
      }
    }
    for (const rq of myRequests) {
      if (rq.status === 'REJECTED_BY_HR' || rq.status === 'CANCELLED') continue;
      if (dateInRange(ymd, rq.startDate, rq.endDate)) {
        // 零碎時數（只請幾小時、未滿 1 日）不算整天休假，另標「零碎 Xh」
        if (rq.status === 'APPROVED' && rq.fractionalHours > 0 && rq.days === 0) return { kind: 'FRAG', hours: rq.fractionalHours };
        return { kind: rq.status === 'APPROVED' ? 'LEAVE' : 'PENDING' };
      }
    }
    for (const rec of myRecords) {
      if (rec.status !== 'APPROVED' || rec.days <= 0) continue;
      const inf = inferRecordLeaveDates(rec);
      if (dateInRange(ymd, inf.startDate, inf.endDate)) return { kind: 'LEAVE' };
    }
    const restricted = myPunishments.some((p) => p.status === 'ACTIVE' && (
      (p.type === 'CONFINEMENT' && (p.days ?? 0) > p.executedDays && ymd >= p.startDate && ymd <= addDaysYmd(p.startDate, Math.max(0, (p.days ?? 1) - 1)))
      || (p.type === 'BAN_NIGHTOUT' && dateInRange(ymd, p.startDate, p.endDate))
    ));
    return restricted ? { kind: 'RESTRICT' } : { kind: null };
  };

  const saveTask = async () => {
    setTaskErr(null);
    try {
      await upsertUnitTask(db, { title: tTitle, category: tCat, startDate: tStart, endDate: tEnd, note: tNote }, actorUid);
      setTaskSheet(false);
      setTTitle('');
      setTNote('');
    } catch (e) {
      setTaskErr((e as Error).message);
    }
  };

  const rangeLo = pickStart && pickEnd ? (pickStart <= pickEnd ? pickStart : pickEnd) : pickStart;
  const rangeHi = pickStart && pickEnd ? (pickStart <= pickEnd ? pickEnd : pickStart) : pickStart;

  return (
    <div className="space-y-3" data-testid="unit-month-calendar">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" aria-label="上個月" className="!px-2.5" onClick={() => stepMonth(-1)}>
              <ChevronLeft size={18} />
            </Button>
            <span className="px-2 text-base font-black text-stone-900">{year} 年 {month} 月</span>
            <Button variant="secondary" aria-label="下個月" className="!px-2.5" onClick={() => stepMonth(1)}>
              <ChevronRight size={18} />
            </Button>
          </div>

          {canManageTasks && (
            <Button variant="secondary" className="!px-2.5 !py-1.5 !text-xs" onClick={() => { setTStart(firstYmd); setTEnd(firstYmd); setTaskSheet(true); }}>
              <Plus size={14} />公開任務
            </Button>
          )}
        </div>

        {monthTasks.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-xl bg-sky-50/70 p-2 text-xs ring-1 ring-sky-200" data-testid="month-public-tasks">
            <span className="inline-flex items-center gap-1 font-bold text-sky-900"><Flag size={13} />本月公開任務：</span>
            {monthTasks.map((t) => (
              <span key={t.id} className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 font-semibold text-sky-900 ring-1 ring-sky-200">
                [{TASK_CAT_LABELS[t.category]}] {t.title}（{t.startDate.slice(5)}～{t.endDate.slice(5)}）
                {canManageTasks && (
                  <button type="button" aria-label={`刪除任務 ${t.title}`} className="text-stone-400 hover:text-red-600"
                    onClick={() => removeUnitTask(db, t.id)}>
                    <Trash2 size={11} />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}

        <p className="mt-2 text-[11px] font-medium text-stone-600" data-testid="month-selection-hint">
          {selectionHint}
        </p>

        <div className="mt-2 grid grid-cols-7 gap-1 text-center text-xs font-bold text-stone-500">
          {DOW_HEADERS.map((d, idx) => (
            <div key={d} className={idx === 0 || idx === 6 ? 'text-red-600' : ''}>{d}</div>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1" data-testid="unit-month-grid">
          {Array.from({ length: leadingBlanks }, (_, i) => <div key={`b-${i}`} />)}
          {Array.from({ length: totalDays }, (_, idx) => {
            const day = idx + 1;
            const ymd = `${ymPrefix}-${String(day).padStart(2, '0')}`;
            const weekend = isWeekendYmd(ymd);
            const hol = getNationalHoliday(ymd);
            const isToday = ymd === today;
            const m = manningByDate.get(ymd);
            const hasTask = monthTasks.some((t) => dateInRange(ymd, t.startDate, t.endDate));
            const my = myStatusOn(ymd);
            const inPicked = Boolean(rangeLo && rangeHi && ymd >= rangeLo && ymd <= rangeHi);
            const hasAlert = Boolean(m && m.alerts.length > 0 && showManningAlerts);
            const regInfo = getRegularHolidayInfo(ymd);
            const pickedVis = inPicked
              ? (pickedVisualByDate?.get(ymd) ?? (regInfo
                ? { tag: 'REGULAR' as const, badgeText: regInfo.nationalHoliday ? `例假・${regInfo.nationalHoliday.shortName}` : '例假・週末' }
                : { tag: 'SELECTED' as const, badgeText: '已框選' }))
              : null;
            const palette = pickedVis ? getLeaveBlockPalette(pickedVis.tag) : null;

            return (
              <button
                key={ymd}
                type="button"
                data-testid={`month-cell-${ymd}`}
                aria-pressed={inPicked}
                onClick={() => onPickDate(ymd)}
                className={`flex min-h-[72px] flex-col justify-between rounded-xl p-1 text-left ring-1 ${
                  palette
                    ? palette.cellCls
                    : hol
                      ? 'bg-rose-50/60 hover:bg-rose-50 ring-rose-200'
                      : isToday
                        ? 'bg-white ring-2 ring-brand-600'
                        : 'bg-white hover:bg-stone-50 ring-stone-200'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-0.5">
                  <span className={`text-xs font-black ${weekend || hol ? 'text-red-700' : 'text-stone-900'}`}>{day}</span>
                  <span className="flex items-center gap-0.5">
                    {hol && (
                      <span className="truncate rounded bg-rose-600 px-1 text-[8px] font-bold text-white" title={`${hol.name}（例假）`}>
                        {hol.shortName}
                      </span>
                    )}
                    {hasTask && <Flag size={10} className="text-sky-700" aria-label="有公開任務" />}
                    {hasAlert && <AlertTriangle size={10} className="text-amber-600" aria-label="留守底線提示" />}
                  </span>
                </div>

                <div className="w-full space-y-0.5">
                  {pickedVis && palette && (
                    <span className={`block w-full truncate rounded px-0.5 text-center text-[9px] font-black ${palette.swatchCls}`}>
                      {pickedVis.badgeText}
                    </span>
                  )}
                  {my.kind === 'LEAVE' && (
                    <span className="flex items-center justify-center gap-0.5 rounded bg-emerald-600 px-0.5 text-[9px] font-bold text-white">
                      <Palmtree size={9} />我休
                    </span>
                  )}
                  {my.kind === 'PENDING' && (
                    <span className="flex items-center justify-center gap-0.5 rounded bg-amber-500 px-0.5 text-[9px] font-bold text-white">
                      <Clock size={9} />待審
                    </span>
                  )}
                  {my.kind === 'FRAG' && (
                    <span className="flex items-center justify-center gap-0.5 rounded bg-sky-600 px-0.5 text-[9px] font-bold text-white">
                      <Clock size={9} />零碎{my.hours}h
                    </span>
                  )}
                  {my.kind === 'STAY' && (
                    <span className="flex items-center justify-center gap-0.5 rounded bg-stone-700 px-0.5 text-[9px] font-bold text-white">
                      <Shield size={9} />我留
                    </span>
                  )}
                  {my.kind === 'RESTRICT' && (
                    <span className="flex items-center justify-center gap-0.5 rounded bg-red-600 px-0.5 text-[9px] font-bold text-white">
                      <Ban size={9} />管制
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-2 text-[11px] text-stone-600">
          <Badge tone="red">週六、週日與國定假日：框選時自動列為例假（免扣額度）</Badge>
          <TaskTag title="公開任務" />
          <span className="inline-flex items-center gap-0.5 font-bold text-emerald-800"><Palmtree size={11} />我休</span>
          <span className="inline-flex items-center gap-0.5 font-bold text-amber-700"><Clock size={11} />待審</span>
          <span className="inline-flex items-center gap-0.5 font-bold text-sky-700"><Clock size={11} />零碎：只請幾小時</span>
          <span className="inline-flex items-center gap-0.5 font-bold text-stone-700"><Shield size={11} />我留</span>
          <span className="inline-flex items-center gap-0.5 font-bold text-red-700"><Ban size={11} />管制</span>
        </div>
      </Card>

      <Sheet open={taskSheet} title="新增全連公開任務" onClose={() => setTaskSheet(false)}>
        <div className="space-y-3">
          <Notice tone="blue">公開任務將顯示於全連共用月表與週表；<b>嚴禁輸入真實國軍番號或機敏駐地座標</b>。</Notice>
          <Field label="任務名稱（公開顯示）">
            <Input aria-label="公開任務名稱" value={tTitle} onChange={(e) => setTTitle(e.target.value)} placeholder="例：裝備保養週、體能鑑測整備" />
          </Field>
          <Field label="任務類別">
            <Select aria-label="公開任務類別" value={tCat} onChange={(e) => setTCat(e.target.value as UnitTask['category'])}>
              {Object.entries(TASK_CAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Field label="起日"><Input aria-label="公開任務起日" type="date" value={tStart} onChange={(e) => setTStart(e.target.value)} /></Field>
            <Field label="迄日"><Input aria-label="公開任務迄日" type="date" value={tEnd} onChange={(e) => setTEnd(e.target.value)} /></Field>
          </div>
          <Field label="補充說明（選填）">
            <Input aria-label="公開任務說明" value={tNote} onChange={(e) => setTNote(e.target.value)} placeholder="例：全連按排組實施三級保養" />
          </Field>
          {taskErr && <Notice tone="red">{taskErr}</Notice>}
          <Button className="w-full" onClick={saveTask}>儲存公開任務</Button>
        </div>
      </Sheet>
    </div>
  );
}
