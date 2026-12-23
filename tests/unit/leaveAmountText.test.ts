import { expect, it } from 'vitest';
import { leaveAmountText } from '../../src/utils/leaveAmountText';
import { projectUnsettledFragmentDays } from '../../src/utils/fragmentPoolEngine';
import type { LeaveRecord } from '../../src/types/models';

it('10 小時顯示 1 日＋2 小時', () => {
  expect(leaveAmountText(1, 2)).toBe('1 日＋2 小時');
  expect(leaveAmountText(0, 2)).toBe('零碎 2 小時');
  expect(leaveAmountText(1, 0)).toBe('1 日');
});

it('1 日＋2 小時的 2 小時會算進零碎池（和兩張 1 小時、1 小時一樣，滿 4 小時折 0.5 日）', () => {
  const rec = (id: string, days: number, h: number) => ({ id, personId: 'p', year: 2027, leaveType: 'COMFORT', status: 'APPROVED', startAt: '2027-01-14T07:30:00+08:00', endAt: '2027-01-14T17:30:00+08:00', days, fractionalHours: h }) as LeaveRecord;
  const out = projectUnsettledFragmentDays({ personId: 'p', year: 2027, uptoYearMonth: '2027-01', records: [rec('a', 1, 2), rec('b', 0, 2)], settlements: [] });
  expect(out.COMFORT).toBe(0.5);
});
