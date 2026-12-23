import { describe, expect, it } from 'vitest';
import { BUILTIN_CONFIRMED_2026_NOTICE } from '../../src/constants/indigenousTribes';
import { emptyProfile, validateProfile } from '../../src/components/onboarding/ProfileForm';
import type { LeaveAllocation, RitualYearNotice } from '../../src/types/models';
import { ritualLeaveBlockedText, validateAndEnrichRitualAllocation } from '../../src/utils/indigenousRitualEngine';

const notice2027: RitualYearNotice = {
  ...BUILTIN_CONFIRMED_2026_NOTICE, applicableYear: 2027, title: '2027 測試公告',
  ceremonies: [{ id: '2027-siraya-1', tribe: '西拉雅族', name: '夜祭', startDate: '2027-10-11', endDate: '2027-10-15' }],
};
const check = (notices: RitualYearNotice[], ritualRelation: 'SELF' | 'SPOUSE' = 'SELF') => validateAndEnrichRitualAllocation({
  effProfile: { isIndigenous: true, indigenousTribe: '西拉雅族', spouseTribe: '阿美族' } as never,
  allocation: { leaveType: 'INDIGENOUS', days: 1, reason: '', ritualRelation } as LeaveAllocation,
  allocatedDates: ['2027-10-12'], leaveStartDate: '2027-10-12', leaveEndDate: '2027-10-12', storedNotices: notices,
});

describe('西拉雅族：基本資料可選，歲時祭儀假等公告', () => {
  it('基本資料可以填西拉雅族', () => {
    expect(validateProfile({ ...emptyProfile(), rank: '上兵', name: '測試', department: '一排', expectedDischargeDate: '2030-06-30', commissionDate: '2024-07-01', isIndigenous: true, indigenousTribe: '西拉雅族' })).toEqual([]);
  });
  it('還沒公告西拉雅族祭儀前不能請；假參登錄公告後自動開放；其他族不受影響', () => {
    expect(check([]).errors.join()).toContain('還沒開放');
    expect(check([], 'SPOUSE').errors.join()).toContain('還沒開放');
    expect(check([notice2027]).errors).toEqual([]);
    expect(ritualLeaveBlockedText('阿美族', [])).toBeNull();
  });
});
