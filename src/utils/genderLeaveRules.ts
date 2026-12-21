import { LEAVE_TYPES } from '../constants/leaveTypes';
import type { Gender, LeaveType } from '../types/models';

/** 依性別才可請的假別：產假、產檢假、生理假限女性；陪產檢及陪產假限男性 */
export const GENDER_ONLY_LEAVE: Partial<Record<LeaveType, Gender>> = {
  MATERNITY: 'FEMALE',
  PRENATAL: 'FEMALE',
  MENSTRUAL: 'FEMALE',
  PATERNITY: 'MALE',
};

export function leaveAllowedForGender(gender: Gender | null | undefined, lt: LeaveType): boolean {
  const need = GENDER_ONLY_LEAVE[lt];
  return !need || gender === need;
}

export function genderLeaveIssue(gender: Gender | null | undefined, lt: LeaveType): string | null {
  if (leaveAllowedForGender(gender, lt)) return null;
  const need = GENDER_ONLY_LEAVE[lt] === 'FEMALE' ? '女性' : '男性';
  return `${LEAVE_TYPES[lt].label}限${need}申請，此人員名冊性別為${gender === 'FEMALE' ? '女' : gender === 'MALE' ? '男' : '未填'}`;
}
