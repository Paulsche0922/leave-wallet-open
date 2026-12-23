import { describe, expect, it } from 'vitest';
import { detectPush } from '../../src/services/pushService';

describe('手機通知狀態', () => {
  const e = { key: 'K', ios: false, standalone: false, supported: true, permission: 'default', subscribed: false };
  it('依手機狀況顯示對的說明', () => {
    expect(detectPush({ ...e, key: '' })).toBe('none');
    expect(detectPush(e)).toBe('off');
    expect(detectPush({ ...e, permission: 'granted' })).toBe('off');
    expect(detectPush({ ...e, permission: 'granted', subscribed: true })).toBe('on');
    expect(detectPush({ ...e, permission: 'denied' })).toBe('denied');
    expect(detectPush({ ...e, supported: false })).toBe('browser');
    expect(detectPush({ ...e, ios: true, supported: false })).toBe('ios-install');
    expect(detectPush({ ...e, ios: true, standalone: true, supported: false })).toBe('ios-old');
    expect(detectPush({ ...e, ios: true, standalone: true })).toBe('off');
  });
});
