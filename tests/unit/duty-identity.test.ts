import { describe, expect, it } from 'vitest';
import { activeDutyRole, can, effectiveRoles } from '../../src/utils/rbacGuard';
import { PERMANENT_DUTY_UNTIL_MS } from '../../src/services/adminService';

const duty = { dutyOfficerUids: ['u1', 'u2'], dutyOfficerPersonIds: ['p1', 'p2'], dutyNcoUids: ['u3', 'u4'], dutyNcoPersonIds: ['p3', 'p4'], validFromMs: 0, validUntilMs: PERMANENT_DUTY_UNTIL_MS };

describe('值星固定身分（可多人）', () => {
  it('多位值星官、多位值星班長都開值星看板', () => {
    expect(['u1', 'u2'].map((u) => activeDutyRole(u, duty))).toEqual(['duty_officer', 'duty_officer']);
    expect(['u3', 'u4'].map((u) => activeDutyRole(u, duty))).toEqual(['duty_nco', 'duty_nco']);
    expect(can(effectiveRoles({ uid: 'u4', role: 'member', disabled: false }, duty), 'VIEW_DUTY_BOARD')).toBe(true);
  });
  it('沒有值星身分就收回', () => {
    expect(activeDutyRole('u9', duty)).toBeNull();
    expect(can(effectiveRoles({ uid: 'u9', role: 'member', disabled: false }, duty), 'VIEW_DUTY_BOARD')).toBe(false);
  });
  it('固定身分到 2099 年都有效', () => {
    expect(activeDutyRole('u1', duty, Date.parse('2030-06-01T00:00:00+08:00'))).toBe('duty_officer');
  });
});
