import type { LeaveRequest, WeeklyScheduleEntry, YMD } from '../types/models';
import { addDaysYmd, isValidYmd } from './taipeiTime';
import { isRegularHolidayYmd } from './nationalHolidays';

export const REST_ONLY = '所選日期全是例假，無須請假。如已排留守，請洽假參或連長調整勤務。';

export function onlyRestDays(start: YMD, end: YMD): boolean {
  if (!isValidYmd(start) || !isValidYmd(end) || end < start) return false;
  for (let day = start; ; day = addDaysYmd(day, 1)) {
    if (!isRegularHolidayYmd(day)) return false;
    if (day === end) return true;
  }
}

type Dates = Pick<LeaveRequest, 'startDate' | 'endDate' | 'days' | 'fractionalHours'>;
/** 只有例假日＋放假／收假多請半天：扣 0.5 日（單邊）或 1 日（兩邊，至少 2 天例假）；不可填時數 */
function halfExtraOnRest(r: Dates): boolean {
  const span = Math.round((Date.parse(`${r.endDate}T12:00:00+08:00`) - Date.parse(`${r.startDate}T12:00:00+08:00`)) / 86_400_000) + 1;
  return !(r.fractionalHours > 0) && (r.days === 0.5 || (r.days === 1 && span >= 2));
}
export function leaveDateIssue(r: Dates): string | undefined {
  // 只有例假日但多請半天（週五 12:00 先放／週一中午收，扣 0.5 日）可以送
  if (onlyRestDays(r.startDate, r.endDate) && !halfExtraOnRest(r)) return REST_ONLY;
  if (!(r.days > 0 || r.fractionalHours > 0)) return '沒有可申請的日數或時數，請重新選擇日期。';
}

export function assertLeaveDates(r: Dates) {
  const issue = leaveDateIssue(r);
  if (issue) throw new Error(issue);
}

export const SCHEDULE_REST_ONLY = '排休日期全是例假（週末／國定假日本來就放），不用排休；不能核准，請退回假參或永久刪除。';
type ScheduleLike = Pick<WeeklyScheduleEntry, 'mode' | 'nonRegularDays' | 'restoreEarlyLeave' | 'status'>;
/** 假參排的休假區塊若只含例假（不扣任何假、也沒有扣 0.5 日恢復提早假），本來就預設放假，不必排、也不可核准 */
export function scheduleRestOnlyIssue(e: ScheduleLike): string | undefined {
  if (e.mode === 'LEAVE' && e.status !== 'APPROVED' && !(e.nonRegularDays > 0) && !e.restoreEarlyLeave) return SCHEDULE_REST_ONLY;
}
export function assertScheduleNotRestOnly(e: ScheduleLike & { personDisplayName?: string }) {
  const issue = scheduleRestOnlyIssue(e);
  if (issue) throw new Error(`${e.personDisplayName ? `${e.personDisplayName}：` : ''}${issue}`);
}
