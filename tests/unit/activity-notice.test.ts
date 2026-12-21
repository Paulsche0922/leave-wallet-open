import { describe, expect, it } from 'vitest';
import {
  buildActivityNoticeData, filterUnreadActivity, stripPhone, type ActivityNotice,
} from '../../src/services/activityNoticeService';

describe('activityNoticeService helpers', () => {
  it('遮蔽任何誤填之手機號碼', () => {
    expect(stripPhone('聯絡 0912345678 已異動')).toBe('聯絡 [已遮蔽] 已異動');
    const data = buildActivityNoticeData({
      personId: 'p-1', personDisplayName: '上兵 王小明 0912345678',
      category: 'PERSONNEL', title: '建檔 0987654321', detail: '備註 0911222333', actorUid: 'u-cmd',
    });
    expect(data.personDisplayName).not.toMatch(/09\d{8}/);
    expect(data.title).not.toMatch(/09\d{8}/);
    expect(data.detail).not.toMatch(/09\d{8}/);
  });

  it('只計算未讀且非本人觸發的異動通知', () => {
    const mk = (id: string, atMs: number, createdBy: string): ActivityNotice => ({
      id, personId: 'p-1', personDisplayName: '上兵 王小明', category: 'APPROVE',
      title: '排休已核定', detail: '', createdBy, updatedBy: createdBy, atMs,
    });
    const unread = filterUnreadActivity([
      mk('1', 50, 'cmd'),
      mk('2', 200, 'me'),
      mk('3', 300, 'hr'),
    ], 'me', 100);
    expect(unread.map((x) => x.id)).toEqual(['3']);
  });
});
