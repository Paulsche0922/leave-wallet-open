import { describe, expect, it } from 'vitest';
import type { DutyRoster } from '../../src/types/models';
import { activeDutyRole, dutyForAccount } from '../../src/utils/rbacGuard';

const duty: DutyRoster = { dutyOfficerUids: [], dutyOfficerPersonIds: [], dutyNcoUids: ['old'], dutyNcoPersonIds: ['p-1'], validFromMs: 0, validUntilMs: Number.MAX_SAFE_INTEGER };

describe('重設密碼換帳號後的值星身分', () => {
  it('人員代號在名單上，新帳號仍是值星班長', () => {
    expect(activeDutyRole('new', dutyForAccount(duty, 'new', 'p-1'))).toBe('duty_nco');
  });
  it('別人不會因此變成值星', () => {
    expect(activeDutyRole('other', dutyForAccount(duty, 'other', 'p-2'))).toBeNull();
  });
});
