import { describe, expect, it } from 'vitest';
import { genderLeaveIssue, leaveAllowedForGender } from '../../src/utils/genderLeaveRules';

describe('性別限定假別', () => {
  it('產假、產檢假、生理假限女性；陪產假限男性；其他假別不限', () => {
    expect(genderLeaveIssue('MALE', 'MATERNITY')).toMatch(/產假限女性/);
    expect(genderLeaveIssue('MALE', 'PRENATAL')).toMatch(/產檢假限女性/);
    expect(genderLeaveIssue('MALE', 'MENSTRUAL')).toMatch(/生理假限女性/);
    expect(genderLeaveIssue('FEMALE', 'MATERNITY')).toBeNull();
    expect(genderLeaveIssue('FEMALE', 'PATERNITY')).toMatch(/限男性/);
    expect(genderLeaveIssue('MALE', 'PATERNITY')).toBeNull();
    expect(leaveAllowedForGender('MALE', 'COMFORT')).toBe(true);
    expect(leaveAllowedForGender(undefined, 'MATERNITY')).toBe(false);
  });
});
