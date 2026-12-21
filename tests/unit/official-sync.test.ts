import { describe, expect, it } from 'vitest';
import { assertSyncDocSafe, decideSync, toOfficialNote } from '../../src/services/rollcallSyncContract';
import type { LeaveRecord } from '../../src/types/models';

const rec = (over: Partial<LeaveRecord> = {}): LeaveRecord => ({
  id: 'LR_x', personId: 'p1', year: 2027, leaveType: 'OFFICIAL', startAt: '2027-01-05T08:00:00+08:00',
  endAt: '2027-01-05T17:00:00+08:00', days: 1, status: 'APPROVED', revision: 1, ...over,
});
const now = '2027-01-04T10:00:00+08:00';

describe('公假同步點名簿：OFFICIAL＋去敏事由', () => {
  it('公假推 OFFICIAL 並附事由摘要；其他假別仍為 LEAVE 且不帶事由', () => {
    const d = decideSync(rec(), 'rc1', null, now, '赴營部 支援演習（聯絡 0912345678）').doc!;
    expect(d.rollcallStatus).toBe('OFFICIAL');
    expect(d.officialNote).toBe('赴營部 支援演習（聯絡 ）');
    expect(() => assertSyncDocSafe(d as unknown as Record<string, unknown>)).not.toThrow();
    expect(Object.keys(d)).toHaveLength(12);
    const l = decideSync(rec({ leaveType: 'SICK' }), 'rc1', null, now, '感冒').doc!;
    expect(l.rollcallStatus).toBe('LEAVE');
    expect('officialNote' in l).toBe(false);
    expect(Object.keys(l)).toHaveLength(11);
  });
  it('事由空白為 null、超過 40 字截斷；事由變更會推更正', () => {
    expect(toOfficialNote('   ')).toBeNull();
    expect(toOfficialNote('甲'.repeat(60))).toHaveLength(40);
    const first = decideSync(rec(), 'rc1', null, now, '赴營部').doc!;
    expect(decideSync(rec(), 'rc1', first, now, '赴營部').action).toBe('NONE');
    const amended = decideSync(rec({ revision: 2 }), 'rc1', first, now, '赴旅部').doc!;
    expect(amended.state).toBe('AMENDED');
    expect(amended.officialNote).toBe('赴旅部');
  });
});
