import { describe, expect, it } from 'vitest';
import { maskResetCode, resetRecordStatus } from '../../src/services/passwordResetService';

describe('passwordResetService helpers', () => {
  const now = 1_700_000_000_000;

  it('正確判定重設碼狀態（已使用 > 已撤銷 > 已過期 > 有效中）', () => {
    expect(resetRecordStatus({ usedBy: 'u1', revoked: true, expiresAtMs: now - 1000 }, now)).toBe('USED');
    expect(resetRecordStatus({ usedBy: null, revoked: true, expiresAtMs: now - 1000 }, now)).toBe('REVOKED');
    expect(resetRecordStatus({ usedBy: null, revoked: false, expiresAtMs: now }, now)).toBe('EXPIRED');
    expect(resetRecordStatus({ usedBy: null, revoked: false, expiresAtMs: now - 1 }, now)).toBe('EXPIRED');
    expect(resetRecordStatus({ usedBy: null, revoked: false, expiresAtMs: now + 60_000 }, now)).toBe('ACTIVE');
  });

  it('遮蔽重設碼，避免清單外流完整 12 碼', () => {
    expect(maskResetCode('ABCDEFGHJKLM')).toBe('ABC••••••KLM');
    expect(maskResetCode('SHORT')).toBe('••••••');
  });
});
