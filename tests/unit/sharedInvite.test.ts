import { describe, expect, it } from 'vitest';
import type { Activation } from '../../src/types/models';
import { activeSharedInvites, hoursUntil, remainingText, sharedInviteText } from '../../src/utils/sharedInvite';

const NOW = Date.parse('2027-01-04T10:00:00+08:00');
const a = (code: string, o: Partial<Activation> = {}): Activation => ({
  code, type: 'SHARED_REGISTER', personId: null, phone: null, grantRole: 'member', expiresAtMs: NOW + 3_600_000, usedBy: null, revoked: false, createdBy: 'u', ...o,
});

describe('全連共用邀請碼', () => {
  it('只列有效的共用碼：到期、註銷、單人碼都不算', () => {
    const r = activeSharedInvites([a('AAA'), a('OLD', { expiresAtMs: NOW }), a('REV', { revoked: true }), a('ONE', { type: 'SELF_REGISTER' })], NOW);
    expect(r.map((x) => x.code)).toEqual(['AAA']);
  });
  it('剩餘時間', () => {
    expect(remainingText(NOW + 76 * 3_600_000, NOW)).toBe('3 天 4 小時');
    expect(remainingText(NOW + 24 * 3_600_000, NOW)).toBe('1 天');
    expect(remainingText(NOW + 320 * 60_000, NOW)).toBe('5 小時 20 分');
    expect(remainingText(NOW + 30_000, NOW)).toBe('1 分鐘');
  });
  it('自選截止時間：以台灣時間計，1 小時～7 天', () => {
    expect(hoursUntil('2027-01-04T18:30', NOW)).toEqual({ hours: 8.5, error: null });
    expect(hoursUntil('2027-01-04T10:30', NOW).hours).toBeNull();
    expect(hoursUntil('2027-01-12T10:00', NOW).error).toContain('7 天');
    expect(hoursUntil('', NOW).hours).toBeNull();
  });
  it('複製文字含碼、期限、帶碼連結', () => {
    const t = sharedInviteText('https://x.test', a('ABCDEFGHJK23'));
    expect(t).toContain('https://x.test/#/activate/ABCDEFGHJK23');
    expect(t).toContain('自動失效');
  });
});
