import { describe, expect, it } from 'vitest';
import { cleanInviteCode, inviteLink } from '../../src/utils/inviteLink';

describe('邀請連結：點開就是首次開通頁、邀請碼自動帶入', () => {
  it('連結帶開通碼，解析回來一模一樣', () => {
    const url = inviteLink('https://example.web.app', '8RF85GSRG42K');
    expect(url).toBe('https://example.web.app/#/activate/8RF85GSRG42K');
    const param = decodeURIComponent(new URL(url).hash.replace(/^#\/?/, '').split('/')[1]);
    expect(cleanInviteCode(param)).toBe('8RF85GSRG42K');
  });
  it('轉貼夾帶空白、標點、小寫也能用；沒帶碼就是空白', () => {
    expect(cleanInviteCode(' 8rf85-gsrg42k。')).toBe('8RF85GSRG42K');
    expect(cleanInviteCode(null)).toBe('');
  });
});
