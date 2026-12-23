import { afterEach, describe, expect, it } from 'vitest';
import { applyEarlyRelease, nextEarlyReleaseToCelebrate, setEarlyReleaseRegistry, upcomingEarlyReleases, type EarlyRelease } from '../../src/utils/earlyReleaseEngine';
import { decideSync } from '../../src/services/rollcallSyncContract';
import { mergeApprovedDutySlots } from '../../src/utils/dutyReportEngine';
import type { LeaveRecord } from '../../src/types/models';

const rel = (date: string, status: EarlyRelease['status'] = 'APPROVED'): EarlyRelease =>
  ({ date, departTime: '12:00', note: '春節連假', status, proposedBy: 'u', approvedBy: status === 'APPROVED' ? 'u' : null });

afterEach(() => setEarlyReleaseRegistry([]));

describe('全連提早放假（連長核定，不扣假）', () => {
  it('當天 16:00、15:00 放假改 12:00；更早放、別天、待核定都不變', () => {
    const list = [rel('2027-02-05'), rel('2027-02-12', 'PENDING')];
    expect(applyEarlyRelease('2027-02-05T16:00:00+08:00', list)).toBe('2027-02-05T12:00:00+08:00');
    expect(applyEarlyRelease('2027-02-05T15:00:00+08:00', list)).toBe('2027-02-05T12:00:00+08:00');
    expect(applyEarlyRelease('2027-02-05T08:00:00+08:00', list)).toBe('2027-02-05T08:00:00+08:00');
    expect(applyEarlyRelease('2027-02-05T12:00:00+08:00', list)).toBe('2027-02-05T12:00:00+08:00');
    expect(applyEarlyRelease('2027-02-06T16:00:00+08:00', list)).toBe('2027-02-06T16:00:00+08:00');
    expect(applyEarlyRelease('2027-02-12T16:00:00+08:00', list)).toBe('2027-02-12T16:00:00+08:00');
    expect(upcomingEarlyReleases(list, '2027-02-01').map((r) => r.date)).toEqual(['2027-02-05']);
  });
  it('慶祝公告：看過不再跳、改時間再跳一次；待核定、刪除、過期都不跳', () => {
    const a = rel('2027-02-05');
    const hit = nextEarlyReleaseToCelebrate([a, rel('2027-02-04', 'PENDING')], '2027-02-01', []);
    expect(hit?.key).toBe('2027-02-05|12:00');
    expect(nextEarlyReleaseToCelebrate([a], '2027-02-01', [hit!.key])).toBeNull();
    expect(nextEarlyReleaseToCelebrate([{ ...a, departTime: '10:00' }], '2027-02-01', [hit!.key])?.key).toBe('2027-02-05|10:00');
    expect(nextEarlyReleaseToCelebrate([a], '2027-02-05', [])).not.toBeNull();
    expect(nextEarlyReleaseToCelebrate([a], '2027-02-06', [])).toBeNull();
    expect(nextEarlyReleaseToCelebrate([], '2027-02-01', [])).toBeNull();
  });
  it('點名簿同步與值星看板套用提早放假；核定後既有同步單會更正並附說明', () => {
    const rec = { id: 'LR_1', personId: 'p1', year: 2027, leaveType: 'COMFORT', startAt: '2027-02-05T16:00:00+08:00', endAt: '2027-02-08T07:30:00+08:00', days: 2, status: 'APPROVED', revision: 1 } as LeaveRecord;
    const now = '2027-02-01T10:00:00+08:00';
    const before = decideSync(rec, 'rc1', null, now).doc!;
    expect(before.startAt).toBe('2027-02-05T16:00:00+08:00');
    setEarlyReleaseRegistry([rel('2027-02-05')]);
    const after = decideSync(rec, 'rc1', before, now).doc!;
    expect(after.startAt).toBe('2027-02-05T12:00:00+08:00');
    expect(after.state).toBe('AMENDED');
    expect(after.notice).toContain('全連提早 12:00 放假');
    const slots = mergeApprovedDutySlots([], [{ entryId: 'x', personId: 'p1', state: 'PUBLISHED', mode: 'LEAVE', weekStart: '2027-02-01', batchLabel: '', leaveStartDate: '2027-02-06', leaveEndDate: '2027-02-07', scheduledDays: 2, startAt: rec.startAt, endAt: rec.endAt } as never],
      [{ personId: 'p1', employmentStatus: 'ACTIVE', personDisplayName: '上兵 甲', department: '一班', rankTier: 'ENLISTED' } as never], [rel('2027-02-05')]);
    expect(slots[0].startAt).toBe('2027-02-05T12:00:00+08:00');
  });
});
