import type { LeaveType, RitualYearNotice, YMD } from '../../types/models';
import type { EffectiveProfile } from '../../utils/effectiveProfileResolver';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import type { LeaveDurationMode } from '../../utils/leaveValidationEngine';
import type { LeaveSegmentDraft } from '../../utils/segmentedLeaveEngine';
import { addDaysYmd, isValidYmd } from '../../utils/taipeiTime';
import type { WalletYear } from '../../utils/walletEngine';
import DayGridLeaveEditor from './DayGridLeaveEditor';
import FragmentHoursFields from './FragmentHoursFields';
import type { FragmentBatchEval, FragmentDayPlan } from '../../utils/fragmentBatchEngine';


export interface LeaveModeFieldsProps {
  mode: LeaveDurationMode;
  startDate: YMD;
  endDate: YMD;
  fragmentBatch: FragmentBatchEval | null;
  fragmentPlans: ReadonlyMap<YMD, FragmentDayPlan>;
  onFragmentDay: (d: YMD | readonly YMD[], patch: Partial<FragmentDayPlan>) => void;
  onFragmentFrom: (d: YMD, patch: Partial<FragmentDayPlan>) => void;
  leaveType: LeaveType;
  onChangeLeaveType: (lt: LeaveType) => void;
  requestedDays: string;
  requestedHours: string;
  onChangeRequestedHours: (v: string) => void;
  startTimeHm: string;
  onChangeStartTimeHm: (v: string) => void;
  segments: readonly LeaveSegmentDraft[];
  onChangeSegments: (next: LeaveSegmentDraft[]) => void;
  effProfile: EffectiveProfile;
  walletForYear: (y: number) => WalletYear;
  lockAdvanceLeave: boolean;
  reason: string;
  ritualNotices: readonly RitualYearNotice[];
  continuationFrom?: string | null;
}

/**
 * 使用者主動請假細項面板（先在上方月曆框選日期，再點開下方日期／區段色塊填寫假別細項，免在下方表單重填日期）：
 * - 整日假別用「一天一格」格子點選（DayGridLeaveEditor）；零碎時數／結訓假皆直接使用月曆框選日期。
 * - 框選範圍內之週六、週日與國定假日皆自動標示為紅字「例假」色塊且免扣假別額度（同日僅計 1 次）。
 */
export default function LeaveModeFields({
  mode, startDate, endDate, fragmentBatch, fragmentPlans, onFragmentDay, onFragmentFrom,
  leaveType, onChangeLeaveType, requestedDays,
  onChangeRequestedHours, onChangeStartTimeHm,
  segments, onChangeSegments, effProfile, walletForYear,
  lockAdvanceLeave, reason, ritualNotices, continuationFrom,
}: LeaveModeFieldsProps) {

  if (mode === 'TRAINING_END') {
    const trainingEnd = isValidYmd(startDate) ? addDaysYmd(startDate, -1) : startDate;
    const pal = getLeaveBlockPalette('TRAINING_END');
    return (
      <div className={`space-y-2.5 rounded-xl p-3 ring-1 ${pal.blockCls}`} data-testid="leave-fields-training">
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
          <span className={`rounded-md px-2 py-0.5 font-black ${pal.swatchCls}`}>結訓假・月曆圈幾天就是幾天</span>
          <span className="font-black">結訓生效日 {trainingEnd}（隔日 {startDate} 起連續休到 {endDate}）</span>
        </div>
        <div className="rounded-xl bg-white p-3 text-center ring-1 ring-stone-200" data-testid="training-days">
          <div className="text-xs font-bold text-stone-600">結訓假日數（照月曆圈選，不能自己改；撞週末或國定假日依規直接吃掉）</div>
          <div className="text-3xl font-black text-stone-900">{requestedDays} 日</div>
          <div className="text-[11px] font-semibold text-stone-500">天數不對？按上方「改日期」重新圈選。</div>
        </div>
      </div>
    );
  }

  if (mode === 'HOURS') {
    return (
      <FragmentHoursFields remOf={(t) => walletForYear(Number(startDate.slice(0, 4))).rows.find((r) => r.leaveType === t)?.remaining ?? null}
        startDate={startDate} endDate={endDate} batch={fragmentBatch} plans={fragmentPlans} onSetDay={onFragmentDay} onSetFrom={onFragmentFrom}
        onChangeDefaults={(x) => { if (x.leaveType) onChangeLeaveType(x.leaveType); if (x.startTimeHm) onChangeStartTimeHm(x.startTimeHm); if (x.hours) onChangeRequestedHours(String(x.hours)); }}
        lockAdvanceLeave={lockAdvanceLeave} gender={effProfile.gender} serviceType={effProfile.serviceType} />
    );
  }

  return (
    <DayGridLeaveEditor
      rangeStart={startDate} rangeEnd={endDate} segments={segments} onChangeSegments={onChangeSegments}
      defaultType={leaveType} onChangeDefaultType={onChangeLeaveType} effProfile={effProfile}
      lockAdvanceLeave={lockAdvanceLeave} reason={reason} ritualNotices={ritualNotices} walletForYear={walletForYear}
      continuationFrom={continuationFrom}
    />
  );
}
