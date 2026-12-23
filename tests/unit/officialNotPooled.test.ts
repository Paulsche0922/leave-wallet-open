import { describe, expect, it } from 'vitest';
import { buildFragmentPool, projectUnsettledFragmentDays } from '../../src/utils/fragmentPoolEngine';
import type { LeaveRecord } from '../../src/types/models';

const rec = (leaveType: string, hours: number) => ({
  personId: 'x', status: 'APPROVED', leaveType, fractionalHours: hours, startAt: '2027-01-05T08:00:00+08:00', year: 2027,
}) as unknown as LeaveRecord;

describe('公假不進零碎池', () => {
  const records = [rec('OFFICIAL', 2), rec('OFFICIAL', 2), rec('PERSONAL', 2), rec('PERSONAL', 2)];
  it('零碎池不列公假，但「已用」照算公假', () => {
    const lines = buildFragmentPool({ personId: 'x', yearMonth: '2027-01', records, requests: [], settlements: [] });
    expect(lines.map((l) => l.leaveType)).toEqual(['PERSONAL']);
    expect(projectUnsettledFragmentDays({ personId: 'x', year: 2027, uptoYearMonth: '2027-01', records, settlements: [] })).toEqual({ OFFICIAL: 0.5, PERSONAL: 0.5 });
  });
});
