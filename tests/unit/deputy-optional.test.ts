import { describe, expect, it } from 'vitest';
import { checkDeputyBidirectionalConflict } from '../../src/utils/overlapAndDeputyChecker';

const base = { personId: 'p1', startAt: '2027-01-08T16:00:00+08:00', endAt: '2027-01-11T07:30:00+08:00', allSchedules: [], allRequests: [], publicRoster: [], publicCalendar: [] };

describe('職務代理人選填', () => {
  it('不指定代理人可以送出', () => {
    expect(checkDeputyBidirectionalConflict({ ...base, dutyDeputyId: null })).toEqual([]);
  });
  it('不指定代理人時，仍擋下「自己正擔任他人代理人」的撞期', () => {
    const req = { id: 'r9', personId: 'p2', personDisplayName: '同袍乙', dutyDeputyId: 'p1', status: 'APPROVED', leaveType: 'COMFORT', startAt: '2027-01-09T08:00:00+08:00', endAt: '2027-01-10T07:30:00+08:00' };
    const errs = checkDeputyBidirectionalConflict({ ...base, dutyDeputyId: null, allRequests: [req as never] });
    expect(errs[0]).toMatch(/已擔任「同袍乙」之職務代理人/);
  });
  it('指定本人仍不行', () => {
    expect(checkDeputyBidirectionalConflict({ ...base, dutyDeputyId: 'p1' })).toEqual(['職務代理人不可指定本人']);
  });
});
