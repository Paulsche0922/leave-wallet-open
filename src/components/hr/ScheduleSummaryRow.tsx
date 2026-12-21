import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { WeeklyScheduleEntry } from '../../types/models';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import { dowLabel, formatShortIso } from '../../utils/taipeiTime';
import { getNationalHoliday } from '../../utils/nationalHolidays';
import { Badge } from '../ui';
import { SCHEDULE_STATUS_META } from '../views/WeekView';

export default function ScheduleSummaryRow({ entry: e, author }: { entry: WeeklyScheduleEntry; author?: string }) {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="font-black text-stone-900">
          {e.personDisplayName}・{e.department}（{e.weekStart} 週{e.batchLabel ? `・${e.batchLabel}` : ''}）
        </span>
        <div className="flex flex-wrap gap-1">
          <Badge tone={SCHEDULE_STATUS_META[e.status].tone}>{SCHEDULE_STATUS_META[e.status].label}</Badge>
          {e.approvalMode === 'COMMANDER_DIRECT_OVERRIDE' && <Badge tone="violet">⚡越級直批</Badge>}
          {e.approvalMode === 'DELEGATE_MANAGER' && <Badge tone="blue">代理複審</Badge>}
          {e.proxyFilledByUid && <Badge tone="amber">假參代填</Badge>}
        </div>
      </div>
      <ScheduleCaseBody entry={e} />
      <div className="mt-0.5 text-xs font-bold text-stone-800" data-testid="scheduled-by">排表人：{author || '（舊排表未記錄）'}</div>
      {e.rejectionReason && <div className="mt-0.5 text-xs font-semibold text-red-600">退件理由：{e.rejectionReason}</div>}
    </div>
  );
}

/** 同一案共用的內容：留守方塊（留 N = 補 N）或放收假時間＋天數方塊；整批審核時同案只顯示一次 */
export function ScheduleCaseBody({ entry: e }: { entry: WeeklyScheduleEntry }) {
  return (
    <>
      {e.mode === 'STAYBEHIND' ? (
        <div className="space-y-1 text-xs text-stone-600">
          <StayTiles entry={e} />
          {(e.staybehindConflicts ?? []).map((c) => {
            const d = e.staybehindConflictDecisions?.[c.date];
            return (
              <div key={c.date} className="font-bold text-red-800">
                排休衝突 {c.date}（原 {c.label}）：{d === 'KEEP_LEAVE' ? '連長決定保留休假' : d === 'CONVERT_TO_STAY' ? '連長決定改為留守' : '待連長決定'}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-0.5 text-xs text-stone-700">
          <div className="text-sm font-black text-brand-800">
            {e.startAt ? formatShortIso(e.startAt) : e.leaveStartDate} 放 ～ {e.endAt ? formatShortIso(e.endAt) : e.leaveEndDate} 收
            {e.cancelEarlyLeaveApplied && !e.restoreEarlyLeave && <span className="ml-1 text-amber-700">（🟠08:00 取消提早假）</span>}
            {e.restoreEarlyLeave && <span className="ml-1 text-emerald-700">（✓扣 {LEAVE_TYPES[e.restoreEarlyLeave.leaveType].label} 0.5日恢復提早假）</span>}
          </div>
          <DayTiles entry={e} />
        </div>
      )}
    </>
  );
}

/** 同一案判斷：留守看日期／原因／禁足，排休看起訖時間與假別配置 */
export function scheduleCaseKey(e: WeeklyScheduleEntry): string {
  if (e.mode === 'STAYBEHIND') return ['S', (e.staybehindDates ?? []).join(','), e.staybehindDays, e.staybehindReason, e.confinementApplied].join('|');
  return ['L', e.startAt ?? e.leaveStartDate, e.endAt ?? e.leaveEndDate, e.scheduledDays, e.regularHolidayDays, e.cancelEarlyLeaveApplied,
    e.restoreEarlyLeave?.leaveType ?? '', e.allocations.map((a) => `${a.leaveType}:${a.days}:${a.reason ?? ''}`).join(',')].join('|');
}

/** 天數大方塊：共幾日｜例假幾日｜各核銷假別幾日（顏色＋文字，不用細讀括號） */
function DayTiles({ entry: e }: { entry: WeeklyScheduleEntry }) {
  const allocated = e.allocations.reduce((a, x) => a + x.days, 0);
  const unreported = Math.round((e.scheduledDays - e.regularHolidayDays - allocated) * 2) / 2;
  const tiles: { key: string; label: string; days: number; cls: string }[] = [];
  if (e.regularHolidayDays > 0) tiles.push({ key: 'reg', label: '例假', days: e.regularHolidayDays, cls: getLeaveBlockPalette('REGULAR').swatchCls });
  for (const a of e.allocations) {
    tiles.push({ key: `${a.leaveType}-${a.days}-${a.reason ?? ''}`, label: LEAVE_TYPES[a.leaveType].label, days: a.days, cls: getLeaveBlockPalette(a.leaveType).swatchCls });
  }
  if (unreported > 0) tiles.push({ key: 'todo', label: '待回報', days: unreported, cls: 'border-2 border-dashed border-stone-400 bg-stone-100 text-stone-800' });
  const notes = e.allocations.filter((a) => a.reason).map((a) => `${LEAVE_TYPES[a.leaveType].label}：${a.reason}`);
  return (
    <div className="pt-1" data-testid="schedule-day-tiles">
      <div className="flex flex-wrap items-stretch gap-1.5">
        <div className="flex min-w-[64px] flex-col items-center justify-center rounded-xl bg-stone-900 px-2.5 py-1.5 text-white">
          <span className="text-[11px] font-bold opacity-80">共</span>
          <span className="text-2xl font-black leading-none">{e.scheduledDays}<span className="ml-0.5 text-sm">日</span></span>
        </div>
        <span className="self-center text-lg font-black text-stone-400">=</span>
        {tiles.map((t, i) => (
          <div key={t.key} className="flex items-center gap-1.5">
            {i > 0 && <span className="text-lg font-black text-stone-400">+</span>}
            <div className={`flex min-w-[64px] flex-col items-center justify-center rounded-xl px-2.5 py-1.5 ${t.cls}`}>
              <span className="text-[11px] font-bold">{t.label}</span>
              <span className="text-2xl font-black leading-none">{t.days}<span className="ml-0.5 text-sm">日</span></span>
            </div>
          </div>
        ))}
      </div>
      {notes.length > 0 && <div className="mt-1 text-[11px] text-stone-500">{notes.join('；')}</div>}
    </div>
  );
}

const dayTile = (n: number, label: string, cls: string) => (
  <div className={`flex min-w-[64px] flex-col items-center justify-center rounded-xl px-2.5 py-1.5 ${cls}`}>
    <span className="text-[11px] font-bold">{label}</span>
    <span className="text-2xl font-black leading-none">{n}<span className="ml-0.5 text-sm">日</span></span>
  </div>
);

/** 留守大方塊：留 N 日 = 補假 N 日（禁足留守不補假），下方列出留守日期（紅字週末／節日）與原因 */
function StayTiles({ entry: e }: { entry: WeeklyScheduleEntry }) {
  const n = e.staybehindDays;
  return (
    <div className="pt-1" data-testid="schedule-stay-tiles">
      <div className="flex flex-wrap items-center gap-1.5">
        {dayTile(n, '留守', 'bg-stone-900 text-white')}
        <span className="text-lg font-black text-stone-400">=</span>
        {e.confinementApplied
          ? dayTile(0, '禁足不補假', 'bg-red-100 text-red-800 ring-1 ring-red-300')
          : dayTile(n, '換補假', getLeaveBlockPalette('COMPENSATORY').swatchCls)}
        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-sm font-black text-amber-900 ring-1 ring-amber-300">📌 {e.staybehindReason || '勤務留守'}</span>
      </div>
      {e.staybehindDates?.length ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {e.staybehindDates.map((d) => (
            <span key={d} className="rounded-lg bg-red-50 px-2 py-0.5 text-sm font-black text-red-700 ring-1 ring-red-200">
              {Number(d.slice(5, 7))}/{Number(d.slice(8))}（{getNationalHoliday(d)?.shortName ?? dowLabel(d)}）
            </span>
          ))}
        </div>
      ) : null}
      {!e.confinementApplied && n > 0 && <div className="mt-1 text-[11px] text-stone-500">有欠預假者，核定時補假會先抵預假</div>}
    </div>
  );
}
